import { describe, it, expect, vi } from "vitest";
import {
  initialMockCredits,
  reserveMockCredits,
  settleMockCredits,
  checkMockQuote,
} from "./fixtures/mock-credit-ledger";
import { creditFailure, readCredits } from "@/server/credits/credit-service";
import { imageCreditItem, TRIAL_CREDIT_CATALOG } from "@zimage/domain";
import { createCommerceService } from "@/server/commerce/commerce-service";
describe("credit accounting boundaries", () => {
  it("settles partial image failure once and conserves the gift", () => {
    const state = initialMockCredits();
    const item = imageCreditItem({
      provider: "openai",
      model: "gpt-image-2.6-flare",
      resolution: "1K",
      count: 1,
    });
    reserveMockCredits(state, "first", "first", item);
    reserveMockCredits(state, "second", "second", item);
    reserveMockCredits(state, "first", "first", item);
    expect(state.wallet).toEqual({
      availableMinor: 800,
      frozenMinor: 200,
      spentMinor: 0,
    });
    settleMockCredits(state, "first", true);
    settleMockCredits(state, "second", false);
    settleMockCredits(state, "second", false);
    expect(state.wallet).toEqual({
      availableMinor: 900,
      frozenMinor: 0,
      spentMinor: 100,
    });
    expect(state.ledger.filter((l) => l.kind === "release")).toHaveLength(1);
  });
  it("rejects altered idempotency content and prices", () => {
    const s = initialMockCredits();
    const item = imageCreditItem({
      provider: "openai",
      model: "gpt-image-2.6-flare",
      resolution: "1K",
      count: 1,
    });
    reserveMockCredits(s, "r", "a", item);
    expect(() => reserveMockCredits(s, "r", "b", item)).toThrow();
    expect(() =>
      checkMockQuote([item], { version: TRIAL_CREDIT_CATALOG.version, totalMinor: 1 }),
    ).toThrow();
  });
  it("keeps credits, image quota, stale price and unknown errors distinct", () => {
    expect(creditFailure({ message: "insufficient_credits" }).code).toBe(
      "insufficient_credits",
    );
    for (const [message, hint] of [
      ['retouch_quota_daily', '08:00'],
      ['retouch_quota_session', '64 张'],
    ] as const) {
      expect(creditFailure({ message })).toMatchObject({
        status: 429, code: 'quota_exceeded', retryable: false, message: expect.stringContaining(hint),
      });
    }
    expect(creditFailure({ message: "quota_exceeded" }).code).toBe(
      "quota_exceeded",
    );
    expect(creditFailure({ message: "credit_price_changed" }).code).toBe(
      "price_changed",
    );
    expect(creditFailure({ message: "credit_result_pending" }).code).toBe(
      "billing_pending",
    );
  });
  it("keeps service errors actionable when there is no model picker", () => {
    expect(creditFailure({ message: "image_model_upgrade_required" })).toMatchObject({
      code: "bad_request", status: 400, retryable: false,
      message: "不支持当前生图配置，请刷新页面后重新确认生成设置。",
    });
    expect(creditFailure({ message: "provider_unavailable" })).toMatchObject({
      code: "provider_error", status: 503, retryable: false,
      message: "创作服务暂不可用，请稍后重试。",
    });
    expect(creditFailure({ message: "invalid_params" }).message).toBe("请检查生成参数和选中的图片。");
  });
  it("passes authenticated identity to the only billing RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { availableMinor: 1000, frozenMinor: 0, spentMinor: 0 },
      error: null,
    });
    await readCredits({ rpc }, "owner");
    expect(rpc).toHaveBeenCalledWith("credit_dispatch", {
      p_user_id: "owner",
      p_action: "wallet",
      p_input: {},
    });
  });
  it("reports missing poster migration before writing a valid content plan", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    const user = crypto.randomUUID();
    await expect(
      createCommerceService({ rpc }).dispatch(
        user,
        "create",
        undefined,
        {
          requestId: crypto.randomUUID(),
          sessionId: crypto.randomUUID(),
          plan: {
            scene: "xhs-poster",
            templateId: "xhs-editorial",
            brief: {
              contentMode: "content",
              name: "标题",
              facts: "正文",
              sellingPoints: "",
              platform: "xiaohongshu",
              placement: "封面",
              productReferenceIds: [],
              styleReferenceIds: [],
            },
            slots: [
              {
                id: crypto.randomUUID(),
                role: "封面",
                instruction: "",
                exactText: "标题",
                referenceIds: [],
                provider: "openai",
                model: "gpt-image-2.6-flare",
                aspectRatio: "3:4",
                resolution: "1K",
              },
            ],
          },
        },
        crypto.randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "service_not_ready", status: 503 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("mock billing transactions", () => {
  it("serializes a paid chat behind a commerce rollback", async () => {
    const { MockWorkspaceGateway } =
      await import("./fixtures/mock-workspace-gateway");
    const values = new Map<string, string>();
    const gateway = new MockWorkspaceGateway({
      delay: async () => {},
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
      },
    });
    const session = await gateway.createSession("billing test");
    let release!: () => void, entered!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const transaction = gateway
      .runCommerceTransaction(async () => {
        entered();
        await blocked;
        throw Error("rollback");
      })
      .catch(() => undefined);
    await started;
    const stream = gateway
      .streamChat({
        imageToolEnabled: false,
        requestId: crypto.randomUUID(),
        sessionId: session.id,
        message: "hello",
        chatModel: "gpt-6.1-sol",
        billing: { version: TRIAL_CREDIT_CATALOG.version, totalMinor: 162 },
      })
      [Symbol.asyncIterator]();
    const first = stream.next();
    release();
    await transaction;
    await first;
    while (!(await stream.next()).done) {}
    expect(await gateway.getCreditWallet()).toEqual({
      availableMinor: 838,
      frozenMinor: 0,
      spentMinor: 162,
    });
  });
  it("never charges a chat against a missing session", async () => {
    const { MockWorkspaceGateway } =
      await import("./fixtures/mock-workspace-gateway");
    const gateway = new MockWorkspaceGateway({
      delay: async () => {},
      storage: { getItem: () => null, setItem: () => {} },
    });
    const stream = gateway
      .streamChat({
        imageToolEnabled: false,
        requestId: crypto.randomUUID(),
        sessionId: crypto.randomUUID(),
        message: "hello",
        billing: { version: TRIAL_CREDIT_CATALOG.version, totalMinor: 162 },
      })
      [Symbol.asyncIterator]();
    await expect(stream.next()).rejects.toThrow();
    expect((await gateway.getCreditWallet()).availableMinor).toBe(1000);
  });
});
