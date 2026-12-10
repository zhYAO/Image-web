import { describe, it, expect } from "vitest";
import {
  TRIAL_CREDIT_CATALOG,
  creditCatalogSchema,
  quoteCredits,
  formatCredits,
  imageCreditItem,
  creditConfirmationSchema,
} from "../src/credits";
describe("credit pricing", () => {
  it("validates the OpenAI-only trial credit catalog", () => {
    const parsed = creditCatalogSchema.parse(TRIAL_CREDIT_CATALOG);
    expect(parsed.version).toBe("2026-12-10.1");
    expect(parsed.prices.map((p) => `${p.operation}:${p.provider}:${p.model}:${p.resolution}`)).toEqual([
      "image:openai:gpt-image-2.6-flare:1K",
      "image:openai:gpt-image-2.6-sunburst:1K",
      "chat:gpt-6.1-sol:gpt-6.1-sol:",
      "optimize:gpt-6.1-sol:gpt-6.1-sol:",
    ]);
  });
  it.each(TRIAL_CREDIT_CATALOG.prices)(
    "quotes $operation $model $resolution in integer units",
    (price) => {
      const { operation, provider, model, resolution, unitMinor } = price;
      const item = { operation, provider, model, resolution };
      const quote = quoteCredits(TRIAL_CREDIT_CATALOG, [{ ...item, count: 3 }]);
      expect(quote.totalMinor).toBe(unitMinor * 3);
      expect(quote.items[0]?.unitMinor).toBe(unitMinor);
    },
  );
  it("quotes mixed selections", () => {
    expect(
      quoteCredits(TRIAL_CREDIT_CATALOG, [
        imageCreditItem({ resolution: "1K", count: 2 }),
        { operation: "chat", provider: "gpt-6.1-sol", model: "gpt-6.1-sol", resolution: "", count: 1 },
      ]).totalMinor,
    ).toBe(313);
  });
  it("does not silently quote unsupported selections as free", () => {
    expect(() =>
      quoteCredits(TRIAL_CREDIT_CATALOG, [
        imageCreditItem({ provider: "openai", resolution: "2K", count: 1 }),
      ]),
    ).toThrow();
    expect(() =>
      quoteCredits({ ...TRIAL_CREDIT_CATALOG, enabled: false }, []),
    ).toThrow();
  });
  it("formats consistently and rejects fractional confirmations", () => {
    expect(formatCredits(2)).toBe("0.02");
    expect(formatCredits(1000)).toBe("10.00");
    expect(
      creditConfirmationSchema.safeParse({ version: "x", totalMinor: 0.5 })
        .success,
    ).toBe(false);
  });
});
