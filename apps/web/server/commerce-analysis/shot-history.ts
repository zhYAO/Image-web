import { z } from 'zod';
import { shotDesignSchema, studioRoom, studyArea } from '@zimage/domain';

// The native adapter matches this projection exactly. Like PostgREST, it
// returns the JSON ->> fields as text and the revision column as an integer.
// Never fetch retouch.goal or prompts just to recognize an adopted cover.
export const shotHistoryFields =
  'task_id,revision,retouch_mode:plan->retouch->>mode,retouch_stage:plan->retouch->>stage,proof_slot:plan->retouch->>sampleId,proof_task:plan->retouch->>taskId,proof_revision:plan->retouch->>revision,proof_generation:plan->retouch->>generationId,variant:plan->editor->direction->>variant,shots:plan->slots,commerce_tasks!inner(user_id,sessions!inner(status)),commerce_runs!inner(commerce_run_items!inner(slot_id,generation_id,generations!generation_id!inner(status)))';

const historicalShot = z.object({
  id: z.string(),
  module: z.string().optional(),
  shoot: z.object({
    source: z.enum(['sample', 'suggested', 'background', 'custom', 'style']),
    environment: z.number().int().min(0).max(15),
  }),
});
// A partial legacy record may still prove its environment. Do not
// tighten the old projection to recover a newer detail composition.
const automaticStudio = z.object({
  id: z.uuid(),
  instruction: z.string().trim().max(0),
  module: z.never().optional(),
  shoot: shotDesignSchema,
});
const coverShot = historicalShot.extend({
  retouch: z.object({ kind: z.literal('sample'), neutral: z.literal(false) }),
});
const firstOrder = z.object({
  task_id: z.uuid(),
  variant: z.union([z.number().int().min(0).max(15), z.string().regex(/^(?:[0-9]|1[0-5])$/)]),
  revision: z.number().int().positive(),
  retouch_mode: z.literal('first'),
  retouch_stage: z.enum(['preview', 'accepted']),
  proof_slot: z.uuid(),
  proof_task: z.uuid().nullish(),
  proof_revision: z.string().nullish(),
  proof_generation: z.uuid().nullish(),
});

type Generation = { status: string };
type Delivery = {
  variant: unknown;
  shots: unknown;
  commerce_runs?: {
    commerce_run_items: { slot_id: string; generation_id: string; generations: Generation | Generation[] }[];
  }[];
};
const free = ({ shoot }: z.infer<typeof historicalShot>) =>
  shoot.source === 'sample' || shoot.source === 'suggested';

export function deliveredSets(rows: Delivery[], includeStudies = false, includeRooms = false) {
  const history = rows.flatMap((row) => {
    if (!Array.isArray(row.shots)) return [];
    const receipts = (row.commerce_runs ?? [])
      .flatMap((run) => run.commerce_run_items)
      .filter(({ generations }) => {
        // The native FK returns an object. The untyped SDK also allows
        // a list. A receipt must identify one successful generation.
        return Array.isArray(generations)
          ? generations.length === 1 && generations[0]?.status === 'succeeded'
          : generations?.status === 'succeeded';
      });
    const selected = new Set(receipts.map((item) => item.slot_id));
    const delivered = row.shots.flatMap((shot, index) => {
      const parsed = historicalShot.safeParse(shot);
      if (!parsed.success || !selected.has(parsed.data.id)) return [];
      const design =
        (includeStudies || includeRooms) && parsed.data.shoot.source === 'sample'
          ? automaticStudio.safeParse(shot).data?.shoot
          : undefined;
      const study = includeStudies ? studyArea(design) : undefined;
      const room = includeRooms ? studioRoom(design) : undefined;
      return [{ ...parsed.data, index, ...(study && { study }), ...(room !== undefined && { room }) }];
    });
    if (!delivered.length) return [];
    const order = firstOrder.safeParse(row).data;
    const cover = order && coverShot.safeParse(row.shots[0]).data;
    const proof =
      order && cover && order.proof_slot === cover.id && free(cover) && delivered.some(free)
        ? { order, cover }
        : undefined;
    return [{ variant: row.variant, delivered, proof, receipts, count: row.shots.length }];
  });

  // Revisions may be interleaved, tied on time or cut off by either bounded
  // history window. Use the exact successful slot + generation, never the
  // variant alone. An edit to another slot can retain an older paid proof.
  const consumed = new Set<(typeof history)[number]>();
  for (const entry of history) {
    if (entry.proof?.order.retouch_stage !== 'accepted') continue;
    const { order, cover } = entry.proof;
    if (
      !order.proof_generation ||
      order.proof_task !== order.task_id ||
      order.proof_revision !== String(order.revision - 1) ||
      entry.delivered.some((shot) => shot.id === cover.id)
    )
      continue;
    const preview = history.find(
      (prior) =>
        !consumed.has(prior) &&
        prior.proof?.order.retouch_stage === 'preview' &&
        prior.proof.order.task_id === order.task_id &&
        prior.proof.order.revision < order.revision &&
        prior.count === 1 &&
        prior.variant === entry.variant &&
        prior.proof.cover.id === cover.id &&
        prior.proof.cover.module === cover.module &&
        prior.proof.cover.shoot.source === cover.shoot.source &&
        prior.proof.cover.shoot.environment === cover.shoot.environment &&
        prior.receipts.some(
          (item) => item.slot_id === cover.id && item.generation_id === order.proof_generation,
        ),
    );
    if (!preview) continue;
    entry.delivered.unshift(preview.delivered[0]!);
    consumed.add(preview);
  }
  return history.flatMap((entry) =>
    consumed.has(entry) ? [] : [{ variant: entry.variant, delivered: entry.delivered }],
  );
}
