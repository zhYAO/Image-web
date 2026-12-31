import { useEffect, useMemo, useRef, useState } from 'react';
import {
  commerceFrameSchema,
  garmentDefaultFrame,
  garmentAllowsDetail,
  garmentAllowsOriginal,
  type CommerceFrame,
  type CommerceGateway,
  type CommerceTask,
} from '@zimage/domain';
import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import type { Format, Output } from './delivery';

function readFrame(key: string, fallback: CommerceFrame): CommerceFrame {
  try {
    const value = sessionStorage.getItem(key);
    if (!value) return fallback;
    return commerceFrameSchema.parse(JSON.parse(value));
  } catch {
    return fallback;
  }
}
type Proof = NonNullable<Output['proof']>;
type Request = { key: string; slotId: string; generationId: string; frame: CommerceFrame };
const frameKey = (root: string, o: Output) => root + ':' + o.id + ':' + o.image?.generationId;

const proofKey = (key: string, format: Format, frame: CommerceFrame) => JSON.stringify([key, format, frame]);

/** A frame belongs to one selected asset. Keep bytes and URLs out of storage.
 * Changing a crop should replace only that preview. Keep one bounded queue
 * across fast edits, polling and StrictMode remounts. */
export function useProofs(
  owner: string,
  gateway: CommerceGateway,
  task: CommerceTask,
  outputs: Output[],
  format: Format,
  active = true,
) {
  const root = ['zimage:proof:1', encodeURIComponent(owner), task.id, task.revision].join(':');
  const [frames, update] = useState<Record<string, CommerceFrame>>({});
  const [proofs, save] = useState<Record<string, Proof>>({});
  const [attempt, retry] = useState(0);
  const current = useRef<Record<string, Proof>>({});
  const inFlight = useRef(new Set<string>());
  const queue = useRef<{ done: (key: string, value: Proof) => void } | undefined>(undefined);
  const priority = useRef<string | undefined>(undefined);
  const setFrame = (o: Output, value: CommerceFrame) => {
    const key = frameKey(root, o);
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* still applies in this view */
    }
    priority.current = o.id;
    update((values) => ({ ...values, [key]: value }));
  };
  const { items, signature } = useMemo(() => {
    const requests: Request[] = [];
    const items = outputs.map((o): Output => {
      if (!o.image || !(gateway instanceof HttpCommerceGateway)) return o;
      const key = frameKey(root, o);
      const fallback = garmentDefaultFrame(task.apparel, o.slot, task.brief.description);
      const currentFrame = frames[key] ?? readFrame(key, fallback);
      const invalid =
        (currentFrame.fit === 'detail' &&
          fallback.fit !== 'detail' &&
          !garmentAllowsDetail(task.apparel, o.slot, task.brief.description)) ||
        (currentFrame.fit === 'original' &&
          (task.scene !== 'apparel-catalog' || !garmentAllowsOriginal(task.apparel, o.slot)));
      const frame = invalid ? fallback : currentFrame;
      // Asset cards share the current choice without pulling a proof for every tile.
      if (!active) return { ...o, frame };
      const identifier = proofKey(key, format, frame);
      requests.push({ key: identifier, slotId: o.id, generationId: o.image.generationId, frame });
      return { ...o, frame, proof: proofs[identifier] ?? {} };
    });
    return { items, signature: JSON.stringify(requests) };
  }, [
    outputs,
    root,
    frames,
    proofs,
    format,
    gateway,
    active,
    task.scene,
    task.apparel,
    task.brief.description,
  ]);
  useEffect(() => {
    if (!active || !(gateway instanceof HttpCommerceGateway)) return;
    const batch: Request[] = JSON.parse(signature);
    const cache = current.current,
      running = inFlight.current;
    const wanted = new Set(batch.map((b) => b.key));
    for (const key of Object.keys(cache)) if (!wanted.has(key)) delete cache[key];
    const selectedSlot = priority.current;
    batch.sort((a, b) => Number(b.slotId === selectedSlot) - Number(a.slotId === selectedSlot));
    let started = false;
    const load = async ({ slotId, generationId, frame }: Request): Promise<Proof> => {
      try {
        const blob = await gateway.downloadFile(task.id, {
          requestId: crypto.randomUUID(),
          revision: task.revision,
          mode: 'proof',
          format,
          selections: [{ slotId, generationId }],
          frames: { [slotId]: frame },
        });
        if (!blob.size || blob.type !== (format === 'png' ? 'image/png' : 'image/jpeg'))
          throw Error('invalid_proof');
        return { blob, inspection: gateway.inspectionFor(blob) };
      } catch {
        return { error: '成品预览暂不可用' };
      }
    };
    const pump = () => {
      if (!started) return;
      for (const item of batch) {
        if (running.size >= 2) break;
        if (cache[item.key] || running.has(item.key)) continue;
        running.add(item.key);
        void load(item).then((value) => {
          running.delete(item.key);
          queue.current?.done(item.key, value);
        });
      }
    };
    queue.current = {
      done(key, value) {
        if (wanted.has(key)) {
          cache[key] = value;
          save({ ...cache });
        }
        pump();
      },
    };
    const timeout = setTimeout(() => {
      started = true;
      save({ ...cache });
      pump();
    }, 120);
    return () => {
      queue.current = undefined;
      clearTimeout(timeout);
    };
  }, [gateway, task.id, task.revision, format, signature, attempt, active]);
  const retryProof = (item: Output) => {
    if (!item.frame || !item.image) return;
    const key = proofKey(frameKey(root, item), format, item.frame);
    if (!current.current[key]?.error) return;
    delete current.current[key];
    priority.current = item.id;
    retry((i) => i + 1);
  };
  return { items, setFrame, retryProof };
}
