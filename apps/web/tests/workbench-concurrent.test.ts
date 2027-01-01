import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneFamilies, type CommerceGateway } from '@zimage/domain';
import { allocateScenes, splitProducts } from '@/features/commerce/workbench/groups';
import { retouchAssets } from '@/server/commerce/retouch';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useSampleReports } from '@/features/commerce/workbench/useSampleReports';
import { useDraft } from '@/features/commerce/workbench/useDraft';
import { createTestGateway } from './workspace-test-fixtures';
import { buildPlan, proposeDraftScenes } from '@/features/commerce/workbench/plans';
import { coordinateDraft } from '@/features/commerce/workbench/concurrent';
import { formSchema, fromTask } from '@/features/commerce/workbench/draft';
import { completed, draft, id } from './workbench-fixtures';

function product() {
  const d = draft();
  d.sessionId = id();
  d.photos[0]!.report = {
    historyAvailable: true,
    recent: [],
    positionScenes: [[], [], [], [], []],
    profile: {
      version: 1,
      fingerprint: 'e'.repeat(32),
      structure: 'a'.repeat(16),
      tone: 'warm',
      palette: ['ba3a43'],
      angle: 'even',
      clarity: 'usable',
      ground: 'mixed',
      light: 'mid',
      contrast: 'high',
    },
  };
  return d;
}
function tabs() {
  const held = new Set<string>();
  const manager = {
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
    request: vi.fn(async (name: string, options: LockOptions, run: () => Promise<unknown>) => {
      if (options.signal?.aborted) throw Error('closed');
      held.add(name);
      try {
        return await run();
      } finally {
        held.delete(name);
      }
    }),
  };
  vi.stubGlobal('navigator', { locks: manager });
  return { held, manager };
}
const lease = (account: string, d: ReturnType<typeof product>, signal: AbortSignal) =>
  coordinateDraft(account, d.id, signal, (others) => proposeDraftScenes(d, d.photos[0]!, others));
const environments = (d: ReturnType<typeof product>) => buildPlan(d).slots.map((s) => s.shoot!.environment);
afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('concurrent first-time product plans', () => {
  it('uses different studio families on simultaneous covers when the historical constraints allow it', () => {
    const held = [[9, 14, 4]];
    const next = allocateScenes([3, 7, 5], 3, held.flat(), [], held, [], [], true);
    expect(next.variant).toBe(5);
    expect(next.sequence.some((n) => held[0]!.includes(n))).toBe(false);
    expect(allocateScenes([3, 7, 5], 3, held.flat(), [[5]], held, [], [], true).variant).not.toBe(5);
    expect(allocateScenes([3], 3, held.flat(), [], held, [], [], true).variant).toBe(3);
    expect(allocateScenes([9, 3, 6], 3, [], [[9]], [], [], [], true).variant).toBe(6);
  });
  it.each([undefined, 'reference', 'first'] as const)(
    'uses the whole sample for fresh %s sets without changing how the order is billed',
    (mode) => {
      const form = product();
      form.retouchMode = mode;
      const room = () => {
        const plan = buildPlan(form);
        expect(plan.retouch?.mode).toBe(mode);
        const goal = plan.retouch?.goal ?? plan;
        expect(goal.editor?.direction?.styling).toBe(
          mode === 'first' ? 12 : mode === 'reference' ? 5 : undefined,
        );
        return goal.slots[0]!.shoot!.environment;
      };
      const rooms = new Set<number>();
      for (let i = 0; i < 16; i++) {
        form.photos[0]!.report!.profile.structure = i.toString(16) + 'a'.repeat(15);
        rooms.add(room());
      }
      expect(rooms.size).toBeGreaterThan(1);
      form.variant = 8;
      expect(room()).toBe(8);
    },
  );
  it.each([undefined, 'reference', 'first'] as const)(
    'rotates compatible covers without assigning unrelated sports venues to concurrent %s drafts',
    (mode) => {
      for (const facts of ['玻璃花瓶', '腕表', '帆布单肩包', '运动鞋']) {
        const plans: number[][] = [];
        for (let k = 0; k < 6; k++) {
          const d = product();
          d.set.mode = 'listing';
          d.description = facts;
          d.retouchMode = mode;
          const root = d.photos[0]!;
          root.facts = facts;
          const peers = plans.slice().reverse();
          const advertised = proposeDraftScenes(d, root, peers);
          if (peers.length) root.otherDraftScenes = peers;
          const plan = buildPlan(d);
          const goal = plan.retouch?.goal ?? plan;
          const shots = goal.slots.map((s) => s.shoot!.environment);
          expect(shots).toEqual(advertised);
          expect(new Set(shots).size).toBe(5);
          if (facts !== '运动鞋')
            expect(
              shots.map((n) => sceneFamilies[n]),
              facts,
            ).not.toContain('stadium');
          expect(plan.retouch?.mode).toBe(mode);
          plans.push(shots);
        }
        for (let i = 0; i < 5; i++) expect(new Set(plans.map((row) => row[i])).size).toBe(6);
        const families = plans.map((row) => sceneFamilies[row[0]!]);
        if (facts === '帆布单肩包') expect(new Set(families).size).toBeGreaterThanOrEqual(4);
        if (facts === '运动鞋') expect(families).toContain('stadium');
      }
    },
  );
  it.each([undefined, 'reference', 'first'] as const)(
    'keeps a fixed white cover and chooses relevant remaining scenes in the %s path',
    (mode) => {
      const form = product();
      form.creativeMain = false;
      form.set.mode = 'listing';
      form.retouchMode = mode;
      form.description = '玻璃花瓶';
      const root = form.photos[0]!;
      expect(proposeDraftScenes(form, root, [])).toBeUndefined();
      for (const digit of ['0', '3', '7', 'a']) {
        root.report!.profile.structure = digit + 'a'.repeat(15);
        const plan = buildPlan(form);
        const goal = plan.retouch?.goal ?? plan;
        expect(goal.slots[0]!.shoot?.source).toBe('white');
        expect(goal.slots.slice(1).map((s) => sceneFamilies[s.shoot!.environment])).not.toContain('stadium');
      }
    },
  );
  it.each([true, false])(
    'reserves relevant scenes for six split products with creativeMain=%s',
    (creativeMain) => {
      for (const facts of ['玻璃花瓶', '运动鞋']) {
        const form = product();
        form.creativeMain = creativeMain;
        form.set.mode = 'listing';
        form.description = '';
        form.photos = Array.from({ length: 6 }, () => ({ ...product().photos[0]!, facts }));
        const children = splitProducts({ ...form, retouchMode: 'first' });
        expect(children).toHaveLength(6);
        const reversed = splitProducts({ ...form, photos: form.photos.slice().reverse() }).reverse();
        const rows = children.map((child, i) => {
          expect(child.arrangement).toEqual(reversed[i]!.arrangement);
          const goal = buildPlan(child).retouch!.goal;
          expect(goal.slots[0]!.shoot?.source).toBe(creativeMain ? 'sample' : 'white');
          const row = goal.slots.map((s) => s.shoot!.environment);
          expect(row).toEqual(child.arrangement);
          expect(new Set(row).size).toBe(5);
          return row;
        });
        for (let slot = 0; slot < 5; slot++) expect(new Set(rows.map((r) => r[slot])).size).toBe(6);
        // A white first slot may reserve an eligible location without displaying it.
        const reservations = rows.flat().map((n) => sceneFamilies[n]);
        expect(reservations.includes('stadium')).toBe(facts === '运动鞋');
      }
    },
  );
  it('uses studio twelve on new first frames and can reopen a paid trial close-up without re-planning it', () => {
    const form = product();
    form.description = '';
    form.photos[0]!.report!.profile.geometry = { axis: 'vertical', busy: false };
    expect(buildPlan(form).editor?.direction?.styling).toBeUndefined();
    form.retouchMode = 'first';
    const plain = completed(form);
    expect(plain.retouch?.goal.editor?.direction?.perspective).toBe(2);
    expect(plain.retouch?.guideSlotIds).not.toContain(plain.retouch!.goal.slots[2]!.id);
    form.photos[0]!.report!.profile.upperArc = true;
    const task = completed(form);
    expect(task.retouch?.goal.editor?.direction?.styling).toBe(18);
    expect(buildPlan({ ...form, retouchMode: 'reference' }).retouch?.goal.editor?.direction?.styling).toBe(5);
    expect(task.slots[0]?.shoot?.styling?.version).toBe(12);
    expect(task.retouch?.goal.editor?.direction?.perspective).toBe(3);
    expect(task.slots[0]?.shoot?.perspective).toBe(3);
    const restored = fromTask(task, 'adjust');
    expect(buildPlan(formSchema.parse(restored)).slots).toEqual(task.slots);
    // Restore the actual saved edition, including the short-lived trial.
    for (const version of [3, 4, 5, 6, 7, 8, 9, 10, 11] as const) {
      restored.previousPlan!.retouch!.goal.editor!.direction!.styling = version;
      const old = completed(restored);
      const adjusted = formSchema.parse(fromTask(old, 'adjust'));
      const reopened = buildPlan(adjusted);
      expect(reopened.retouch?.goal.editor?.direction?.styling).toBe(version);
      expect(reopened.slots[0]?.shoot?.styling?.version).toBe(
        version === 6 ? 5 : version === 8 ? 7 : version,
      );
      expect(reopened.slots).toEqual(old.slots);
      expect(reopened.retouch?.goal.slots).toEqual(old.retouch?.goal.slots);
      if (version >= 6) {
        expect(old.retouch?.goal.slots.some((s) => s.shoot?.styling?.version === version)).toBe(true);
        const direct = buildPlan({ ...adjusted, retouchMode: undefined });
        expect(direct.editor?.direction?.styling).toBe(version === 6 ? 6 : 5);
        const separate = buildPlan({ ...adjusted, retouchMode: 'reference' });
        expect(separate.retouch?.goal.editor?.direction?.styling).toBe(5);
        expect(separate.retouch?.goal.slots.some((s) => (s.shoot?.styling?.version ?? 0) >= 6)).toBe(false);
      }
    }
  });
  it('never promotes a saved direct order to a different experimental camera when starting a proof', () => {
    const form = product();
    const old = fromTask(completed(form), 'adjust');
    old.retouchMode = 'first';
    expect(buildPlan(old).retouch?.goal.editor?.direction?.styling).toBe(5);
    for (const v of [3, 4, 5, 7] as const) {
      old.previousPlan!.editor!.direction!.styling = v;
      expect(buildPlan(old).retouch?.goal.editor?.direction?.styling).toBe(v);
    }
  });
  it.each(['compact', 'listing'] as const)(
    'preserves reservations for separate same-batch products in %s',
    (mode) => {
      const a = product(),
        b = product();
      a.description = '';
      a.set.mode = mode;
      a.photos.push(b.photos[0]!);
      for (const x of a.photos) x.report!.profile.geometry = { axis: 'vertical', busy: false };
      const baseline = splitProducts({ ...a, retouchMode: 'reference' });
      const updated = splitProducts({ ...a, retouchMode: 'first' });
      for (const [i, child] of updated.entries()) {
        const before = buildPlan(baseline[i]!).retouch!.goal;
        const plan = buildPlan(child);
        const goal = plan.retouch!.goal;
        const study = mode === 'listing' ? 3 : 1;
        expect(child.family).toBe(a.id);
        expect(child.arrangement).toEqual(baseline[i]!.arrangement);
        expect(child.reservedScenes).toEqual(baseline[i]!.reservedScenes);
        expect(goal.slots.map((s) => s.shoot!.environment)).toEqual(
          before.slots.map((s) => s.shoot!.environment),
        );
        expect(goal.slots[study]!.shoot?.styling?.version).toBe(18);
        expect(plan.retouch?.guideSlotIds).not.toContain(goal.slots[study]!.id);
        const rows = goal.brief.productReferenceIds.map((id) => ({ id, source_generation_id: null }));
        expect(() => retouchAssets(goal, rows)).toThrow();
        expect(() => retouchAssets(plan, rows)).not.toThrow();
      }
    },
  );
  it('keeps different first drafts apart before any purchase without inventing history', async () => {
    const { held } = tabs();
    const scope = new AbortController(),
      owner = id(),
      a = product(),
      b = product(),
      c = product();
    const before = environments(a);
    expect(environments(b)).toEqual(before);
    try {
      expect(await lease(owner, a, scope.signal)).toBeUndefined();
      b.photos[0]!.otherDraftScenes = await lease(owner, b, scope.signal);
      expect(b.photos[0]!.otherDraftScenes).toEqual([before]);
      c.photos[0]!.otherDraftScenes = await lease(owner, c, scope.signal);
      const after = environments(c);
      for (const [i, n] of before.entries()) expect(new Set([n, environments(b)[i], after[i]]).size).toBe(3);
      expect(environments(formSchema.parse(c))).toEqual(after);
      expect(c.photos[0]!.report).toEqual(a.photos[0]!.report);
      expect(JSON.stringify(buildPlan(c))).not.toContain('otherDraftScenes');
      expect(environments(fromTask(completed(c), 'adjust'))).toEqual(after);
      expect(await lease(id(), product(), scope.signal)).toBeUndefined();
      for (const name of held) {
        expect(name).not.toContain(a.photos[0]!.report!.profile.fingerprint);
        expect(name).not.toContain(a.description);
        expect(name).not.toContain(a.photos[0]!.id!);
      }
    } finally {
      scope.abort();
    }
    await Promise.resolve();
    expect(held.size).toBe(0);
  });
  it('excludes self, expired offers, another account and malformed hints', async () => {
    vi.useFakeTimers();
    const { held } = tabs(),
      scope = new AbortController(),
      owner = id(),
      a = product();
    try {
      await lease(owner, a, scope.signal);
      expect(await lease(owner, a, scope.signal)).toBeUndefined();
      const invalid = [...held][0]!.replace(/[^:]+$/, 'xyz');
      held.add(invalid);
      expect(await lease(owner, product(), scope.signal)).toEqual([environments(a)]);
      vi.setSystemTime(Date.now() + 300001);
      expect(await lease(owner, product(), scope.signal)).toBeUndefined();
    } finally {
      scope.abort();
    }
  });
  it('degrades to the account history when locking is unsupported, denied, slow, or the draft closes', async () => {
    vi.useFakeTimers();
    const source = new AbortController(),
      owner = id(),
      a = product();
    vi.stubGlobal('navigator', {});
    expect(await lease(owner, a, source.signal)).toBeUndefined();
    const { manager } = tabs();
    manager.request.mockRejectedValueOnce(Error('denied'));
    expect(await lease(owner, a, source.signal)).toBeUndefined();
    manager.request.mockImplementationOnce(() => new Promise(() => {}));
    const slow = lease(owner, a, source.signal);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await slow).toBeUndefined();
    source.abort();
    expect(await lease(owner, a, source.signal)).toBeUndefined();
  });
  it('keeps the rest of the draft when a single shot is edited after allocation', () => {
    const d = product();
    d.photos[0]!.otherDraftScenes = [environments(d)];
    const before = environments(d);
    const second = buildPlan(d).slots[1]!.id;
    const adjusted = { ...d, alternatives: { [second]: (before[1]! + 1) % 16 } };
    const unaffected = (f: typeof d) => environments(f).filter((_, i) => i !== 1);
    expect(unaffected(adjusted)).toEqual(unaffected(d));
    d.set.edits.listing = ['', '右方亮边'];
    expect(environments(d)).toEqual(before);
  });
  it('uses a fresh observation once, drops the proposal on edit and never calls a paid endpoint', async () => {
    const { held } = tabs(),
      owner = id(),
      a = product(),
      b = product(),
      control = new AbortController();
    const report = a.photos[0]!.report;
    delete b.photos[0]!.report;
    const gateway: CommerceGateway = createTestGateway().commerce;
    gateway.observeSample = vi.fn().mockResolvedValue(report);
    const create = vi.spyOn(gateway, 'create');
    const submit = vi.spyOn(gateway, 'submit');
    await lease(owner, a, control.signal);
    const hook = renderHook(() => {
      const state = useDraft(owner, b);
      const observation = useSampleReports(state.form, state.change, gateway, false, owner, state.current);
      return { ...state, observation };
    });
    try {
      await waitFor(() => expect(hook.result.current.observation.pending).toBe(false));
      expect(hook.result.current.form.photos[0]!.otherDraftScenes).toEqual([environments(a)]);
      expect(held.size).toBe(2);
      act(() => hook.result.current.change((d) => ({ ...d, variant: 6 })));
      await waitFor(() => expect(held.size).toBe(1));
      expect(gateway.observeSample).toHaveBeenCalledOnce();
      expect(create).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    } finally {
      hook.unmount();
      control.abort();
    }
  });
  it('leaves receipts, manual shots, fixed backgrounds, apparel, group allocations and explicit choices alone', () => {
    const d = product(),
      p = d.photos[0]!;
    const existing = fromTask(completed(d), 'adjust');
    for (const f of [
      existing,
      { ...d, manual: true },
      { ...d, creativeMain: false },
      { ...d, taskId: id() },
      { ...d, variant: 3 },
      { ...d, family: id() },
      { ...d, photos: [p, ...product().photos] },
      {
        ...d,
        set: { ...d.set, edits: { ...d.set.edits, listing: ['放在桌角'] } },
      },
      {
        ...d,
        set: {
          ...d.set,
          mode: 'custom' as const,
          source: 'background' as const,
        },
      },
      { ...d, tool: 'apparel-catalog' as const },
      { ...d, tool: 'clone' as const },
    ])
      expect(proposeDraftScenes(f, f.photos[0]!, [[1, 2, 3]])).toBeUndefined();
    const prior = environments(d);
    p.otherDraftScenes = [prior];
    expect(environments(d)).not.toEqual(prior);
    expect(environments({ ...d, variant: prior[0] })[0]).toBe(prior[0]);
    expect(formSchema.safeParse({ ...d, photos: [{ ...p, otherDraftScenes: [[1, 2, 16]] }] }).success).toBe(
      false,
    );
  });
});

it('varies only the camera for simultaneous locked locations, isolating scopes, manual choices and the paid plan', async () => {
  const { held } = tabs();
  const owner = id();
  const report = product().photos[0]!.report;
  const gateway: CommerceGateway = createTestGateway().commerce;
  gateway.observeSample = vi.fn().mockResolvedValue(report);
  const purchase = vi.spyOn(gateway, 'submit');
  const initial = product();
  Object.assign(initial.set, {
    mode: 'custom',
    count: 4,
    source: 'custom',
    prompt: '安静的海边，保留原始光线',
  });
  delete initial.photos[0]!.report;
  const mount = (account = owner) => {
    const thisDraft = { ...initial, id: id() };
    return renderHook(() => {
      const state = useDraft(account, thisDraft);
      const observation = useSampleReports(state.form, state.change, gateway, false, account, state.current);
      return { ...state, observation };
    });
  };
  const first = mount();
  await waitFor(() => expect(first.result.current.observation.pending).toBe(false));
  const second = mount();
  const third = mount(id());
  try {
    await waitFor(() =>
      expect(second.result.current.observation.pending || third.result.current.observation.pending).toBe(
        false,
      ),
    );
    const a = buildPlan(first.result.current.form),
      b = buildPlan(second.result.current.form);
    expect(b.brief.visualStrategy).toBe(a.brief.visualStrategy);
    expect(
      b.slots.every(
        (s, i) => s.shoot?.source === 'custom' && s.shoot.composition !== a.slots[i]!.shoot!.composition,
      ),
    ).toBe(true);
    expect(buildPlan(third.result.current.form).editor!.direction!.variant).toEqual(
      a.editor!.direction!.variant,
    );
    expect(second.result.current.form.photos[0]!.otherDraftScenes).toBeUndefined();
    expect(held.size).toBe(3);
    expect(JSON.stringify([...held])).not.toContain('海边');
    const manual = { ...second.result.current.form, variant: a.editor!.direction!.variant };
    expect(buildPlan(manual).editor!.direction!.variant).toEqual(a.editor!.direction!.variant);
    expect(buildPlan(fromTask(completed(second.result.current.form), 'adjust')).slots).toEqual(b.slots);
    expect(purchase).not.toHaveBeenCalled();
  } finally {
    first.unmount();
    second.unmount();
    third.unmount();
  }
});
