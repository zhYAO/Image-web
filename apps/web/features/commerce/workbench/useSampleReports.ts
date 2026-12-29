import { useEffect, useRef, useReducer, type RefObject } from 'react';
import { coordinateDraft } from './concurrent';
import { usesDraftScenes, proposeDraftScenes } from './plans';
import { sampleReportSchema, type CommerceGateway } from '@zimage/domain';
import { primaries } from './groups';
import { usesPhoto, type Change, type Form, type Photo } from './draft';

const identity = (photo: Photo) => JSON.stringify([photo.key, photo.id, photo.role, photo.region]);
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
  const roots = primaries(form);
  const primary = roots.length === 1 && !locked ? roots[0] : undefined;
  const subjectKey =
    primary && usesDraftScenes(form, primary) && !form.alternatives
      ? JSON.stringify([
          identity(primary),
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
          const subject = () => {
            const latest = current.current;
            return alive.current &&
              latest.sessionId === sessionId &&
              latest.id === draftId &&
              primaries(latest).length === 1
              ? latest.photos.find((p) => identity(p) === key && usesDraftScenes(latest, p))
              : undefined;
          };
          if (subject()) {
            reservation.current?.abort();
            const lease = new AbortController();
            reservation.current = lease;
            otherDraftScenes = await coordinateDraft(owner, draftId, lease.signal, (others) => {
              const photo = subject();
              if (photo) return proposeDraftScenes(current.current, { ...photo, report }, others);
            });
          }
          write(key, { report, otherDraftScenes, observationFailed: false });
        })
        .catch(() => write(key, { observationFailed: true }));
    }
  }, [gateway, locked, queue, sessionId, change, settled, owner, current, draftId]);
  return {
    pending: outstanding.length > 0,
    failed,
    retry: () =>
      change((d) => ({
        ...d,
        manual: false,
        photos: d.photos.map((p) => ({ ...p, observationFailed: false })),
      })),
    manual: () => change((d) => ({ ...d, manual: true })),
  };
}
