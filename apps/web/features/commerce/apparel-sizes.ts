import { apparelBriefSchema, type ApparelBrief } from "@zimage/domain";
import { z } from "zod";

export const sizeFields = [
  ["size", "尺码"],
  ["length", "衣长"],
  ["chest", "胸围"],
  ["shoulder", "肩宽"],
  ["sleeve", "袖长"],
  ["weightRecommendation", "体重推荐"],
] as const;

export const sizeLimits = {
  ...apparelBriefSchema.shape.measurements.shape,
  size: apparelBriefSchema.shape.size,
  weightRecommendation: apparelBriefSchema.shape.weightRecommendation,
};

export const sizeRowSchema = z.object({
  id: z.string(),
  size: z.string(),
  length: z.string(),
  chest: z.string(),
  shoulder: z.string(),
  sleeve: z.string(),
  weightRecommendation: z.string(),
  extra: z.array(z.object({ id: z.string(), name: z.string(), value: z.string() })),
});
export type SizeRow = z.infer<typeof sizeRowSchema>;

export function newSizeRow(): SizeRow {
  return { id: crypto.randomUUID(), size: "", length: "", chest: "", shoulder: "", sleeve: "", weightRecommendation: "", extra: [] };
}

// Old fixed-layout tasks and v1 drafts have one flat set of measurements.
export function sizesFromBrief(brief: ApparelBrief): SizeRow[] {
  const row = { ...newSizeRow(), ...brief.measurements, size: brief.size, weightRecommendation: brief.weightRecommendation };
  return sizeFields.some(([key]) => row[key].trim()) ? [row] : [];
}

export function sizeFacts(rows: SizeRow[]) {
  return rows.flatMap((row, index) => {
    const cells = sizeFields.flatMap(([key, label]) => {
      const value = row[key].trim();
      if (!value) return [];
      if (!sizeLimits[key].safeParse(value).success) throw new Error(`第 ${index + 1} 行${label}最多填写 ${sizeLimits[key].maxLength} 字。`);
      return [label + "：" + JSON.stringify(value)];
    });
    for (const item of row.extra) {
      const name = item.name.trim(), value = item.value.trim();
      if (!value) continue;
      if (!name) throw new Error(`请填写第 ${index + 1} 行自定义尺寸的名称。`);
      cells.push(JSON.stringify(name) + "：" + JSON.stringify(value));
    }
    return cells.length ? ["尺码信息 · " + cells.join("，")] : [];
  });
}
