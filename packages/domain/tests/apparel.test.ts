import { describe, expect, it } from "vitest";
import { apparelBriefSchema } from "../src";

export const apparelBrief = {
  name: "亚麻衬衫",
  sku: "A1",
  color: "米白",
  composition: "100 亚麻",
  care: "冷水手洗",
  size: "M",
  measurements: { length: "65", chest: "100", shoulder: "40", sleeve: "58" },
  weightRecommendation: "45-55kg",
  design: "自然舒适的日常衬衫。",
  fabric: "轻盈透气的亚麻面料。",
};

describe("apparel brief contract", () => {
  it("accepts a complete form brief and trims text fields", () => {
    const parsed = apparelBriefSchema.parse({
      ...apparelBrief,
      name: "  亚麻衬衫  ",
      sku: "  ",
    });
    expect(parsed.name).toBe("亚麻衬衫");
    expect(parsed.sku).toBe("");
    expect(parsed.measurements.chest).toBe("100");
  });

  it("rejects empty required fields or overflowing text", () => {
    expect(apparelBriefSchema.safeParse({ ...apparelBrief, name: "   " }).success).toBe(false);
    expect(
      apparelBriefSchema.safeParse({
        ...apparelBrief,
        measurements: { ...apparelBrief.measurements, chest: "" },
      }).success,
    ).toBe(false);
    expect(
      apparelBriefSchema.safeParse({
        ...apparelBrief,
        name: "字".repeat(161),
      }).success,
    ).toBe(false);
  });
});
