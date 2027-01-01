import { useEffect, useRef, useMemo, useReducer, type RefObject } from 'react';
import { coordinateDraft } from './concurrent';
import {
  freshDirection,
  usesDraftScenes,
  proposeDraftScenes,
  cameraScope,
  proposeDraftCamera,
} from './plans';
import { sampleReportSchema, type CommerceGateway } from '@zimage/domain';
import { primaries } from './groups';
import { usesPhoto, type Change, type Form, type Photo } from './draft';

const identity = (photo: Photo) => JSON.stringify([photo.key, photo.id, photo.role, photo.region]);
const planningSubject = (form: Form) => {
  const roots = primaries(form);
  if (!roots.length && form.tool === 'clone')
    return form.photos.find((p) => p.role === 'style' && usesPhoto(form, p));
  return roots.length === 1 && roots[0]?.purpose !== 'apparel' ? roots[0] : undefined;
};
function missingHistory(form: Form) {
  if (form.manual || form.tool === 'apparel-catalog') return [];
  const roots = primaries(form);
  const subjects = roots.length ? roots : [planningSubject(form)];
  return subjects.flatMap((p) =>
    p && p.id && p.purpose !== 'apparel' && p.report?.historyAvailable === false ? [identity(p)] : [],
  );
}

type Offer = { controller: AbortController; token?: string };

function reviewedChoice(form: Form, root: Photo, channel: ReturnType<typeof cameraScope>) {
  try {
    if (!channel) return proposeDraftScenes(form, root, root.otherDraftScenes ?? []);
    const cameras = root.otherDraftCameras;
    const peers = cameras?.scope === channel ? cameras.variants.map((n) => [n]) : [];
    return proposeDraftCamera(form, root, peers);
  } catch {
    // An incomplete edit must not prevent the form from showing its own error.
    return;
  }
}

const canRefresh = (form: Form) => freshDirection(form) && !form.alternatives;

export function useSampleReports(
  form: Form,
  change: Change,
  gateway: CommerceGateway,
  locked: boolean,
  owner: string,
  current: RefObject<Form>,
) {
  const [settled, advance] = useReducer((n) => n + 1, 0);
  const applicable = !!gateway.observeSample && form.tool !== 'apparel-catalog' && !form.manual;
  const outstanding = applicable
    ? form.photos.filter((p) => usesPhoto(form, p) && p.id && !p.error && !p.report && p.role !== 'logo')
    : [];
  const failed = outstanding.some((p) => p.observationFailed);
  const queue = JSON.stringify(
    outstanding
      .filter((p) => !p.observationFailed)
      .map((p) => ({ key: identity(p), id: p.id, role: p.role, region: p.region })),
  );
  const sessionId = form.sessionId;
  const draftId = form.id;
  const editor = useMemo(
    () => ({ owner, draftId, sessionId, active: new Set<string>() }),
    [owner, draftId, sessionId],
  );
  const live = useRef<{ editor: typeof editor; subject?: string; offer?: Offer } | null>(null);
  const primary = applicable && !locked && !form.alternatives ? planningSubject(form) : undefined;
  const scope = cameraScope(form);
  const subjectKey = primary && (usesDraftScenes(form, primary) || scope) ? identity(primary) : undefined;
  useEffect(() => {
    const page: NonNullable<typeof live.current> = { editor, subject: subjectKey };
    live.current = page;
    return () => {
      live.current = null;
      page.offer?.controller.abort();
    };
  }, [editor, scope, subjectKey]);

  // An observed draft can change length or gain a late supporting photo.
  // Publish its actual choice to later editors, without replacing the peers
  // used to compute the reviewed plan or triggering another observation.
  const pending = outstanding.length > 0;
  useEffect(() => {
    const page = live.current;
    if (!page || !sessionId || !owner || !subjectKey || !primary) return;
    // A different upload can settle while the first observation is still
    // acquiring its lock. Let that acquisition finish before reconciling.
    if (!primary.report && page.editor.active.has(subjectKey)) return;
    const scenes = !pending && primary.report ? reviewedChoice(form, primary, scope) : undefined;
    if (!scenes?.length) {
      page.offer?.controller.abort();
      page.offer = undefined;
      return;
    }
    const token = scenes.join(',');
    if (page.offer?.token === token) return;
    page.offer?.controller.abort();
    const controller = new AbortController();
    page.offer = { controller, token };
    void coordinateDraft(owner, draftId, controller.signal, () => scenes, scope);
  }, [form, primary, subjectKey, scope, pending, owner, sessionId, draftId]);

  useEffect(() => {
    if (!sessionId || !gateway.observeSample || locked) return;
    const { active } = editor;
    const work: (Parameters<NonNullable<CommerceGateway['observeSample']>>[0] & { key: string })[] =
      JSON.parse(queue);
    const write = (key: string, patch: Partial<Photo>) => {
      active.delete(key);
      if (live.current?.editor !== editor) return;
      advance();
      change((d) =>
        d.manual || d.id !== draftId || d.sessionId !== sessionId
          ? d
          : { ...d, photos: d.photos.map((p) => (identity(p) === key ? { ...p, ...patch } : p)) },
      );
    };
    for (const { id, key, role, region } of work) {
      if (active.size >= 2) break;
      if (active.has(key)) continue;
      active.add(key);
      void gateway
        .observeSample({ id, sessionId, role, region })
        .then(async (value) => {
          const report = sampleReportSchema.parse(value);
          let otherDraftScenes: Photo['otherDraftScenes'];
          let otherDraftCameras: Photo['otherDraftCameras'];
          const channel = cameraScope(current.current);
          const subject = () => {
            const latest = current.current;
            const photo = planningSubject(latest);
            if (
              !photo ||
              live.current?.editor !== editor ||
              live.current.subject !== key ||
              latest.sessionId !== sessionId ||
              latest.id !== draftId ||
              identity(photo) !== key ||
              latest.alternatives ||
              channel !== cameraScope(latest)
            )
              return;
            if (channel || usesDraftScenes(latest, photo)) return photo;
          };
          const page = live.current;
          if (page && subject()) {
            page.offer?.controller.abort();
            const lease = new AbortController();
            const offer: Offer = { controller: lease };
            page.offer = offer;
            const propose = channel ? proposeDraftCamera : proposeDraftScenes;
            const peers = await coordinateDraft(
              owner,
              draftId,
              lease.signal,
              (others) => {
                const photo = subject();
                if (!photo) return;
                const scenes = propose(current.current, { ...photo, report }, others);
                offer.token = scenes?.join(',');
                return scenes;
              },
              channel,
            );
            if (peers && subject() && !lease.signal.aborted) {
              if (channel) otherDraftCameras = { scope: channel, variants: peers.map((p) => p[0]!) };
              else otherDraftScenes = peers;
            }
          }
          write(key, { report, otherDraftScenes, otherDraftCameras, observationFailed: false });
        })
        .catch(() => write(key, { observationFailed: true }));
    }
  }, [gateway, locked, queue, sessionId, change, settled, owner, current, draftId, editor]);
  const missing = missingHistory(form);
  return {
    pending,
    failed,
    incomplete: missing.length,
    // Do not silently re-plan on a timer or rewrite a manual, split or
    // purchased direction. Only re-read the affected, still active originals.
    refreshHistory:
      missing.length && applicable && sessionId && !locked && canRefresh(form) && !outstanding.length
        ? () =>
            change((d) => {
              if (d.id !== draftId || d.sessionId !== sessionId || !canRefresh(d)) return d;
              const wanted = missingHistory(d).filter((k) => missing.includes(k));
              return {
                ...d,
                photos: d.photos.map((p) =>
                  wanted.includes(identity(p)) ? { ...p, report: undefined, observationFailed: false } : p,
                ),
              };
            })
        : undefined,
    retry: () =>
      change((d) => ({
        ...d,
        manual: false,
        photos: d.photos.map((p) => ({ ...p, observationFailed: false })),
      })),
    manual: () => change((d) => ({ ...d, manual: true })),
  };
}
