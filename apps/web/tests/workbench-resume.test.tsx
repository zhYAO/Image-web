import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IMAGE_PROVIDER_CAPABILITIES, packageOrderViewSchema } from '@zimage/domain';
import { defaultPackageClient } from '@/gateways/commerce-package-gateway';
import { NewDraft } from '@/features/commerce/workbench/NewDraft';
import { initialDraft } from '@/features/commerce/workbench/draft';
import { persistForm, readRecovery, savedDrafts, lockedDraft } from '@/features/commerce/workbench/storage';
import { workspaceRoute, sessionHref } from '@/features/workspace/workspace-route';
import { createTestGateway } from './workspace-test-fixtures';

const id = () => crypto.randomUUID();
const owner = id();
const original = () => {
  const ref = id();
  return packageOrderViewSchema.parse({
    id: id(),
    sessionId: id(),
    revision: 4,
    status: 'active',
    settled: false,
    quote: {
      imageModel: 'gpt-image-2.6-flare',
      minimumMinor: 50,
      totalMinor: 200,
      settlementMode: 'fixed_images',
      outputCount: 2,
      selection: { modules: ['品牌首屏', '核心卖点'], advanced: false, referenceCount: 1 },
      imagePrices: [],
      rule: '报价已锁定',
    },
    references: [{ id: ref, role: 'product' }],
    referenceSignature: 'original',
    analysis: {
      observations: [{ sourceId: ref, text: '白色杯身', kind: 'visible' }],
      styleSummary: '',
      missing: [],
      conflicts: [],
    },
    stages: [
      { key: 'analysis', kind: 'analysis', status: 'succeeded', amountMinor: 0 },
      { key: 'planning', kind: 'planning', status: 'pending', amountMinor: 0 },
    ],
    settlement: { captureMinor: 0, releaseMinor: 0, pendingMinor: 200 },
  });
};
beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(defaultPackageClient, 'available').mockResolvedValue(true);
});
afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});
const props = () => ({
  owner,
  tool: 'detail' as const,
  capabilities: IMAGE_PROVIDER_CAPABILITIES,
  gateway: createTestGateway().commerce,
  ensureSession: vi.fn(),
  navigate: vi.fn(),
  onNew: vi.fn(),
});

describe('T19 T21 order recovery', () => {
  it('opens an owned order in a separate locked draft without a fresh quote, charge, analysis or task', async () => {
    const order = original();
    const data = props();
    const old = initialDraft('detail', {
      provider: 'openai',
      model: 'gpt-image-2.6-flare',
      resolution: '1K',
      aspectRatio: '1:1',
    });
    old.description = '另一份未提交的商品资料';
    persistForm(owner, old);
    const read = vi.spyOn(defaultPackageClient, 'read').mockResolvedValue(order);
    const post = vi.spyOn(defaultPackageClient, 'post');
    const create = vi.spyOn(data.gateway, 'create');
    const submit = vi.spyOn(data.gateway, 'submit');
    render(<NewDraft {...data} orderId={order.id} />);
    expect(await screen.findByLabelText('检查并修改商品事实')).toHaveValue('白色杯身');
    expect(read).toHaveBeenCalledWith({ orderId: order.id });
    expect(screen.queryByRole('button', { name: /确认预算|分析图片|确认生成/ })).toBeNull();
    expect(screen.getByLabelText('商品描述')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '恢复订单状态' }));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(1));
    expect(savedDrafts(owner).find((row) => row.draft.id === old.id)?.draft.description).toBe(
      old.description,
    );
    const active = savedDrafts(owner).find((row) => row.draft.id !== old.id)!.draft;
    expect(lockedDraft(owner, active)).toBe(true);
    expect(active.photos[0]!.id).toBe(order.references[0]!.id);
    const recovery = readRecovery(owner, active.id);
    expect(recovery.packageRecovery?.orderId).toBe(order.id);
    expect(recovery.packageRecovery?.acceptRequestId).toBeUndefined();
    expect(data.ensureSession).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it('opens the exact existing results after a lost submit response', async () => {
    const order = { ...original(), taskId: id() };
    const data = props();
    vi.spyOn(defaultPackageClient, 'read').mockResolvedValue(order);
    const post = vi.spyOn(defaultPackageClient, 'post');
    render(<NewDraft {...data} orderId={order.id} />);
    await waitFor(() =>
      expect(data.navigate).toHaveBeenCalledWith(sessionHref(order.sessionId, order.taskId, 'results'), true),
    );
    expect(post).not.toHaveBeenCalled();
    expect(savedDrafts(owner)).toEqual([]);
  });
  it('rejects ambiguous and malformed recovery URLs', () => {
    const order = id();
    expect(workspaceRoute('/create/detail', 'order=' + order)).toMatchObject({
      kind: 'commerce',
      scene: 'detail',
      orderId: order,
    });
    for (const query of ['order=other', 'order=' + order + '&draft=' + id()])
      expect(workspaceRoute('/create/detail', query)).toEqual({ kind: 'invalid' });
  });
});
