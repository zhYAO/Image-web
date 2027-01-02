import { sceneFamilies, sequenceOf, studioPosition, type SceneFit } from '@zimage/domain';

// All lists run from newest to oldest. Across five slots the secondary
// costs are below 3*16*5 for recency and 4*512+16*15+4*15+10+1600 for style.
const layoutWeight = 4096;
const recencyWeight = 36 * layoutWeight;
const conflictWeight = 256 * recencyWeight;
function recency(row: number[] | undefined, scene: number) {
  const rank = row?.indexOf(scene) ?? -1;
  return rank < 0 ? 0 : 16 - rank;
}

type Option = { cost: number; picks: number[] };
const families = [...new Set(sceneFamilies)].map((name) =>
  sceneFamilies.flatMap((group, n) => (group === name ? [n] : [])),
);

// Fill up to five positions with distinct environments. Process each
// environment once, keeping the cheapest way to fill each subset. During
// a family, distinguish its first use from a repeat. At most 32 subsets,
// 16 settings and five choices per subset, including a full history.
export function matchScenes(
  choices: number[],
  count: number,
  avoid: number[],
  positions: number[][],
  planned: number[][],
  earlier: number[][],
  others: number[][],
  series = false,
  fit?: SceneFit,
  rooms?: number[],
  reserved?: number[],
) {
  const used = new Set(planned.flat());
  const old = new Set(earlier.flat());
  const preferred = sequenceOf(choices[0]!, avoid, count, series);
  const rank = Array.from(new Set([...choices, ...sceneFamilies.keys()]));
  // Keep the exact-scene conflict and recency rules first. A different
  // setting number alone can still put both products on outdoor stone.
  const held = new Set(planned.map((row) => sceneFamilies[row[0]!]));
  const recent = [positions, earlier, others].map((rows) => sceneFamilies[rows[0]?.[0] ?? -1]);
  const night = series && count === 3 && fit?.night;
  const previousFamilies = night ? rooms?.slice(0, 2).map((n) => sceneFamilies[n]) : undefined;
  const rotate = series && (!!rooms?.length || planned.length > 0 || night);
  const physical = Array.from({ length: count }, (_, i) => studioPosition(i, count));
  const otherRooms = new Set(planned.flatMap((row) => row.filter((_, i) => studioPosition(i, row.length))));
  // With ten base-six digits the aggregate is still below 6^10 * conflictWeight
  // (2.29e15). Each digit counts at most five slots. Charge a repeated family
  // only when adding a visible set, in digit 6^5 for night, 6^2 otherwise.
  const repeatCost = night ? 6 ** 5 * conflictWeight : rotate ? 36 * conflictWeight : 512;
  const penalty = (n: number, i: number) => {
    const family = sceneFamilies[n];
    const sameBatch = planned.some((row) => row[i] === n);
    const samePosition = positions[i]?.includes(n);
    const prior = earlier[i]?.includes(n);
    // A second product can collide with the first before either has history.
    // For a new series, even a different camera should avoid the last room.
    // Older neighboring products still affect age, after the sample's own fit.
    // Dark sets have two real locations. First protect different places
    // across the batch and within the pair. Only then rotate through both
    // previous families before consulting the longer position history.
    // Keep the existing digit order for all other sets.
    const priorities = night
      ? [
          sameBatch,
          samePosition,
          physical[i] && rooms?.includes(n),
          physical[i] && otherRooms.has(n),
          false, // repeatCost
          physical[i] && family && previousFamilies?.includes(family),
          i === 0 && held.has(family),
          prior,
          used.has(n),
          i === 0 && !!fit.preferred.length && !fit.preferred.includes(n),
        ]
      : rotate
        ? [
            sameBatch,
            samePosition,
            physical[i] && rooms?.includes(n),
            prior,
            i === 0 && family === sceneFamilies[rooms?.[0] ?? -1],
            physical[i] && otherRooms.has(n),
            i === 0 && held.has(family),
            false, // per-family cost, known only when extending a partial assignment
            used.has(n),
            i === 0 && !!fit?.preferred.length && !fit.preferred.includes(n),
          ]
        : [sameBatch, samePosition, prior, used.has(n), others[i]?.includes(n)];
    const conflict = priorities.reduce<number>((cost, hit) => cost * 6 + (hit ? 1 : 0), 0);
    // Digit 6³ is charged only on the cover (held family, 0 or 1). When
    // every choice reuses some room, keep the last unused one for the cover
    // before breaking ties by family. The digit stays below the radix.
    const reusedCover = rotate && i === 0 && otherRooms.has(n) ? 2 * 6 ** 3 : 0;
    const affinity = (i === 0 ? 16 : 1) * rank.indexOf(n) + (preferred[i] === n ? 0 : 2);
    const age = recency(positions[i], n) + recency(earlier[i], n) + recency(others[i], n);
    const crossPosition = (avoid.includes(n) ? 6 : 0) + (old.has(n) ? 1 : 0);
    // Within equally fresh families, prefer a cover that fits the
    // observed sample over a fallback promoted by another tab's framing.
    const cover =
      series && i === 0
        ? (held.has(family) ? 1024 : 0) +
          (recent.includes(family) ? 320 : 0) +
          (fit && !fit.preferred.includes(n) ? 256 : 0)
        : 0;
    return (
      (conflict + reusedCover) * conflictWeight +
      age * recencyWeight +
      crossPosition * layoutWeight +
      affinity +
      cover
    );
  };
  const size = 1 << count;
  const best = Array<Option | undefined>(size);
  best[0] = { cost: 0, picks: [] };
  for (const family of families) {
    const unsuitable = fit?.avoidTrack && sceneFamilies[family[0]!] === 'stadium';
    if (unsuitable && !reserved?.length) continue;
    const active = Array<Option | undefined>(size);
    for (const n of family) {
      const costs = Array.from({ length: count }, (_, i) => penalty(n, i));
      // Descend to avoid allocating n twice in a single update.
      for (let mask = size - 2; mask >= 0; mask--) {
        const previous = best[mask],
          same = active[mask];
        if (!previous && !same) continue;
        for (let i = 0; i < count; i++) {
          if (mask & (1 << i)) continue;
          if (
            reserved?.[i] !== undefined ? n !== reserved[i] : unsuitable || (i === 0 && !choices.includes(n))
          )
            continue;
          const next = mask | (1 << i);
          const place = (target: typeof best, prefix?: Option, extra = 0) => {
            if (!prefix) return;
            const cost = prefix.cost + costs[i]! + extra;
            if (cost >= (target[next]?.cost ?? Infinity)) return;
            const picks = prefix.picks.slice();
            picks[i] = n;
            target[next] = { cost, picks };
          };
          if (rotate && !physical[i]) {
            // A study or a graphic still needs a unique number, but doesn't
            // consume this physical family. Keep both possible states.
            place(best, previous);
            place(active, same);
          } else {
            place(active, previous);
            place(active, same, repeatCost);
          }
        }
      }
    }
    for (let mask = 1; mask < size; mask++)
      if ((active[mask]?.cost ?? Infinity) < (best[mask]?.cost ?? Infinity)) best[mask] = active[mask];
  }
  const result = best[size - 1]!;
  const sequence = result.picks;
  return {
    variant: sequence[0]!,
    sequence,
    conflicts: Math.floor(result.cost / layoutWeight),
    order: avoid,
    arrangement: sequence,
  };
}
