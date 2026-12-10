import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

export const apparelBriefSchema = z.object({
  name: text(160),
  sku: z.string().trim().max(160),
  color: text(200),
  composition: text(1000),
  care: text(2000),
  size: text(200),
  measurements: z.object({
    length: text(80),
    chest: text(80),
    shoulder: text(80),
    sleeve: text(80),
  }),
  weightRecommendation: text(200),
  design: text(2000),
  fabric: text(2000),
});

export type ApparelBrief = z.infer<typeof apparelBriefSchema>;
