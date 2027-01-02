import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveGeometry } from "@/server/native/commerce-canvas";

const { query, transaction } = vi.hoisted(() => {
  const query = vi.fn();
  return {
    query,
    transaction: vi.fn(async (_role, run) => run({ query })),
  };
});
vi.mock("@/server/native/database", () => ({
  service: { service: true },
  transaction,
}));

const claim = {
  action: "process",
  provider: "openai",
  model: "gpt-image-2.6-flare",
  generationId: "generation",
  userId: "owner",
  batchId: "batch",
  sessionId: "session",
  params: {
    aspectRatio: "3:4" as const,
    resolution: "1K" as const,
    referenceIds: ["original", "proof"],
  },
};
const original = {
  apparel: {
    presentation: { version: 20 },
    modules: [{ kind: "ai", id: "outfit", slotId: "slot" }],
  },
  slot: {
    id: "slot",
    provider: "openai",
    model: claim.model,
    textMode: "none",
    exactText: "",
    ...claim.params,
  },
};
const signal = new AbortController().signal;
const records = (...rows: unknown[]) =>
  query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows });
afterEach(() => {
  query.mockReset();
  transaction.mockClear();
});

describe("native paid canvas selection", () => {
  it.each([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33])(
    "keeps the paid portrait canvas for v%i",
    async (version) => {
      records({
        ...original,
        apparel: { ...original.apparel, presentation: { version } },
      });
      expect(await resolveGeometry(claim, signal)).toBe("1056x1408");
    },
  );
  it.each(["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"])(
    "binds %s to the purchased slot, owner and session",
    async (model) => {
      records({ ...original, slot: { ...original.slot, model } });
      expect(await resolveGeometry({ ...claim, model }, signal)).toBe(
        "1056x1408",
      );
      const [sql, bindings] = query.mock.calls[1]!;
      expect(sql).toContain("v.revision=r.revision");
      expect(sql).toContain("i.slot_id");
      expect(sql).toContain("apparel-catalog");
      expect(bindings).toEqual(["generation", "batch", "owner", "session"]);
    },
  );
  it.each([
    { action: "recover" },
    { action: "recover_rejection" },
    { provider: "other" },
    { model: "other" },
    { params: { ...claim.params, resolution: "2K" as const } },
    { params: { ...claim.params, aspectRatio: "9:16" as const } },
    { params: { ...claim.params, targetWidth: 900 } },
    { params: { ...claim.params, targetHeight: 1200 } },
    { params: { ...claim.params, referenceIds: [] } },
  ])("does not query outside eligible orders %o", async (patch) => {
    expect(
      await resolveGeometry({ ...claim, ...patch }, signal),
    ).toBeUndefined();
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each([
    { presentation: { version: 19 } },
    { presentation: { version: 34 } },
    { logoReferenceId: "brand" },
    { modules: [{ kind: "ai", slotId: "other" }] },
    { modules: [{ kind: "copy", slotId: "slot" }] },
  ])("excludes other plans and modules %o", async (patch) => {
    records({ ...original, apparel: { ...original.apparel, ...patch } });
    expect(await resolveGeometry(claim, signal)).toBeUndefined();
  });
  it.each([
    { aspectRatio: "1:1" },
    { resolution: "2K" },
    { provider: "other" },
    { model: "other" },
    { referenceIds: ["proof", "original"] },
    { referenceIds: ["proof"] },
    { targetWidth: 1200 },
    { targetHeight: 1200 },
    { textMode: "generated" },
    { exactText: "title" },
    { category: "listing" },
    { outputSpec: {} },
    { module: "poster" },
    { layout: {} },
  ])(
    "preserves the old geometry for incompatible paid slots %o",
    async (patch) => {
      records({ ...original, slot: { ...original.slot, ...patch } });
      expect(await resolveGeometry(claim, signal)).toBeUndefined();
    },
  );
  it("rejects ambiguity and keeps cancellation and lookup failure distinct from absence", async () => {
    records();
    expect(await resolveGeometry(claim, signal)).toBeUndefined();
    records(original, original);
    expect(await resolveGeometry(claim, signal)).toBeUndefined();
    query.mockRejectedValueOnce(new Error("offline"));
    await expect(resolveGeometry(claim, signal)).rejects.toThrow("offline");
    await expect(resolveGeometry(claim, AbortSignal.abort())).rejects.toThrow();
    expect(transaction).toHaveBeenCalledTimes(3);
  });
});
