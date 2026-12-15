import assert from "node:assert/strict";
import { test } from "node:test";
import { runCreditOperation } from "./credits-admin.mjs";

const operation = {
  action: "grant",
  actor: "test",
  reason: "offline fixture",
  requestId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  amountMinor: 100,
};

function fixture() {
  const calls = [];
  const run = (changes = {}) =>
    runCreditOperation({
      input: operation,
      key: "test-only",
      url: "https://one.invalid",
      rpc: async (name, { p_input: input }) => {
        assert.equal(name, "credit_admin");
        calls.push(input);
        return {
          data: input.apply
            ? { applied: true }
            : { dryRun: true, proposed: structuredClone(input) },
        };
      },
      ...changes,
    });
  return { calls, run };
}

test("missing, malformed and unsolicited confirmation fail before the RPC", async () => {
  const { calls, run } = fixture();
  for (const confirm of [undefined, "", "wrong", "a".repeat(64)]) {
    await assert.rejects(run({ apply: true, confirm }), /confirm/i);
  }
  await assert.rejects(run({ confirm: "a".repeat(64) }), /apply/i);
  assert.equal(calls.length, 0);
});

test("the same reviewed input and project can be submitted and retried with the same request ID", async () => {
  const { calls, run } = fixture();
  const preview = await run();
  assert.equal(preview.mode, "preview");
  assert.equal(preview.target, "https://one.invalid");
  assert.ok(!JSON.stringify(preview).includes("test-only"));
  assert.deepEqual(calls, [{ ...operation, apply: false }]);
  for (let i = 0; i < 2; i++) {
    const result = await run({
      input: { ...operation },
      apply: true,
      confirm: preview.confirm,
    });
    assert.equal(result.mode, "apply");
    assert.equal(result.confirm, undefined);
    assert.deepEqual(calls.at(-1), { ...operation, apply: true });
  }
});

test("reject changes to any operation field, environment or credential before sending", async () => {
  const { calls, run } = fixture();
  const { confirm } = await run();
  for (const patch of [
    { amountMinor: 200 },
    { userId: operation.requestId },
    { action: "activate", enabled: false },
    { actor: "other" },
    { reason: "other" },
    { requestId: operation.userId },
    { result: { text: "changed" } },
  ]) {
    await assert.rejects(
      run({ input: { ...operation, ...patch }, apply: true, confirm }),
      /confirm/i,
    );
  }
  await assert.rejects(
    run({ url: "https://two.invalid", apply: true, confirm }),
    /confirm/i,
  );
  await assert.rejects(run({ key: "other", apply: true, confirm }), /confirm/i);
  assert.equal(calls.length, 1);
});

test("only a successful matching dry run issues confirmation", async () => {
  const { run } = fixture();
  for (const response of [
    { error: { message: "rejected" } },
    { data: null },
    { data: { dryRun: false } },
    {
      data: {
        dryRun: true,
        proposed: { ...operation, amountMinor: 200, apply: false },
      },
    },
  ]) {
    await assert.rejects(
      run({ rpc: async () => response }),
      /rejected|preview/i,
    );
  }
});

test("audit stays read-only and operation files cannot set the apply flag", async () => {
  const { calls, run } = fixture();
  const input = { ...operation, action: "audit" };
  const audit = await run({ input });
  assert.equal(audit.confirm, undefined);
  await assert.rejects(run({ input, apply: true }), /audit/i);
  await assert.rejects(run({ input: { ...operation, apply: true } }), /apply/i);
  await assert.rejects(
    run({ input: { ...operation, confirm: "private" } }),
    /confirm/i,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].apply, false);
});

test("invalid operation fields fail before contacting the project", async () => {
  const { calls, run } = fixture();
  for (const patch of [
    { requestId: "not-a-uuid" },
    { actor: "  " },
    { reason: "  " },
    { action: "grant", amountMinor: 0.5 },
    { action: "audit", userId: undefined },
    { action: "activate", enabled: "false" },
    { action: "price", version: "v2", prices: [] },
    {
      action: "reconcile",
      operationId: operation.userId,
      evidence: "confirmed result",
    },
    {
      action: "reconcile",
      operationId: operation.userId,
      outcome: "refunded",
      evidence: "   ",
    },
  ]) {
    await assert.rejects(
      run({ input: { ...operation, ...patch } }),
      /invalid/i,
    );
  }
  assert.equal(calls.length, 0);
});

test("preserve the full price and reconciliation proposals when confirming", async () => {
  const { run, calls } = fixture();
  const { actor, reason, requestId } = operation;
  for (const fields of [
    { action: "activate", enabled: false },
    {
      action: "price",
      version: "v2",
      prices: [{ label: "example", unitMinor: 25, provider: "test" }],
    },
    {
      action: "reconcile",
      operationId: operation.userId,
      outcome: "succeeded",
      evidence: "recorded provider reply",
      result: { content: "recovered" },
    },
  ]) {
    const input = { actor, reason, requestId, ...fields };
    const { confirm } = await run({ input });
    await run({ input, apply: true, confirm });
    assert.deepEqual(calls.at(-1), { ...input, apply: true });
  }
});
