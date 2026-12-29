import { useEffect, useRef, useReducer, type RefObject } from 'react';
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
  const active = useRef(new Set<string>());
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
  const alive = useRef(false);
  const reservation = useRef<AbortController | null>(null);
  const draftId = form.id;
  const primary = !locked ? planningSubject(form) : undefined;
  const scope = cameraScope(form);
  const subjectKey =
    primary && (usesDraftScenes(form, primary) || scope) && !form.alternatives
      ? JSON.stringify([
          identity(primary),
          scope,
          form.set.mode,
          form.set.count,
          form.set.edits[form.set.mode],
          primary.facts,
          form.description,
        ])
      : undefined;
  useEffect(() => () => reservation.current?.abort(), [subjectKey, sessionId]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      reservation.current?.abort();
    };
  }, [owner, draftId]);
  useEffect(() => {
    if (!sessionId || !gateway.observeSample || locked) return;
    const work: (Parameters<NonNullable<CommerceGateway['observeSample']>>[0] & { key: string })[] =
      JSON.parse(queue);
    const write = (key: string, patch: Partial<Photo>) => {
      active.current.delete(key);
      if (!alive.current) return;
      advance();
      change((d) =>
        d.manual || d.id !== draftId || d.sessionId !== sessionId
          ? d
          : { ...d, photos: d.photos.map((p) => (identity(p) === key ? { ...p, ...patch } : p)) },
      );
    };
    for (const { id, key, role, region } of work) {
      if (active.current.size >= 2) break;
      if (active.current.has(key)) continue;
      active.current.add(key);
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
              !alive.current ||
              latest.sessionId !== sessionId ||
              latest.id !== draftId ||
              identity(photo) !== key ||
              latest.alternatives ||
              channel !== cameraScope(latest)
            )
              return;
            if (channel || usesDraftScenes(latest, photo)) return photo;
          };
          if (subject()) {
            reservation.current?.abort();
            const lease = new AbortController();
            reservation.current = lease;
            const propose = channel ? proposeDraftCamera : proposeDraftScenes;
            const peers = await coordinateDraft(
              owner,
              draftId,
              lease.signal,
              (others) => {
                const photo = subject();
                if (photo) return propose(current.current, { ...photo, report }, others);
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
  }, [gateway, locked, queue, sessionId, change, settled, owner, current, draftId]);
  const missing = missingHistory(form);
  return {
    pending: outstanding.length > 0,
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
