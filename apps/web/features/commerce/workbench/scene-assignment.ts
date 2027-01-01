import { sceneFamilies, sequenceOf, type SceneFit } from '@zimage/domain';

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
) {
  const used = new Set(planned.flat());
  const old = new Set(earlier.flat());
  const preferred = sequenceOf(choices[0]!, avoid, count, series);
  const rank = Array.from(new Set([...choices, ...sceneFamilies.keys()]));
  // Keep the exact-scene conflict and recency rules first. A different
  // setting number alone can still put both products on outdoor stone.
  const held = new Set(planned.map((row) => sceneFamilies[row[0]!]));
  const recent = [positions, earlier, others].map((rows) => sceneFamilies[rows[0]?.[0] ?? -1]);
  const penalty = (n: number, i: number) => {
    // One conflict at a higher priority costs more than five at the
    // next. Composition affinity breaks ties, never overrides a lock.
    const conflict = [
      planned.some((row) => row[i] === n),
      positions[i]?.includes(n),
      earlier[i]?.includes(n),
      used.has(n),
      others[i]?.includes(n),
    ].reduce<number>((cost, hit) => cost * 6 + (hit ? 1 : 0), 0);
    const affinity = (i === 0 ? 16 : 1) * rank.indexOf(n) + (preferred[i] === n ? 0 : 2);
    const age = recency(positions[i], n) + recency(earlier[i], n) + recency(others[i], n);
    const crossPosition = (avoid.includes(n) ? 6 : 0) + (old.has(n) ? 1 : 0);
    // Within equally fresh families, prefer a cover that fits the
    // observed sample over a fallback promoted by another tab's framing.
    const family = sceneFamilies[n];
    const cover =
      series && i === 0
        ? (held.has(family) ? 1024 : 0) +
          (recent.includes(family) ? 320 : 0) +
          (fit && !fit.preferred.includes(n) ? 256 : 0)
        : 0;
    return conflict * conflictWeight + age * recencyWeight + crossPosition * layoutWeight + affinity + cover;
  };
  const size = 1 << count;
  const best = Array<Option | undefined>(size);
  best[0] = { cost: 0, picks: [] };
  for (const family of families) {
    if (fit?.avoidTrack && sceneFamilies[family[0]!] === 'stadium') continue;
    const active = Array<Option | undefined>(size);
    for (const n of family) {
      const costs = Array.from({ length: count }, (_, i) => penalty(n, i));
      // Descend to avoid allocating n twice in a single update.
      for (let mask = size - 2; mask >= 0; mask--) {
        const previous = best[mask],
          same = active[mask];
        if (!previous && !same) continue;
        const repeat = !!same && (!previous || same.cost + 512 < previous.cost);
        const prefix = repeat ? same! : previous!;
        for (let i = 0; i < count; i++) {
          if (mask & (1 << i) || (i === 0 && !choices.includes(n))) continue;
          const next = mask | (1 << i);
          const cost = prefix.cost + costs[i]! + (repeat ? 512 : 0);
          if (cost >= (active[next]?.cost ?? Infinity)) continue;
          const picks = prefix.picks.slice();
          picks[i] = n;
          active[next] = { cost, picks };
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
