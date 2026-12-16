import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_PROVIDER_CAPABILITIES, MAX_CONCURRENT_UPLOADS, productSetPlan, type CommerceTask } from '@zimage/domain';
import { CommerceWizard } from '@/features/commerce/CommerceWizard';
import CreationLibrary from '@/features/workspace/CreationLibrary';
import ProductSetResults from '@/features/commerce/ProductSetResults';
import { loadCommerceDraft } from '@/features/commerce/commerce-draft-storage';
import { claimDelivery, listingProgress, scheduleDelivery } from '@/features/commerce/product-set-delivery';
import { mapInOrder } from '@/features/commerce/map-in-order';
import { productNameFromFile } from '@/features/commerce/product-set-draft';
import * as commerceUI from '@/features/commerce/commerce-ui';
import { createTestGateway, setupWorkspaceTest } from './workspace-test-fixtures';

setupWorkspaceTest();
const settings = { provider: 'openai', model: 'gpt-image-2.6-flare', resolution: '1K', aspectRatio: '1:1' } as const;
const id = () => crypto.randomUUID();
const completed = (): CommerceTask => {
  const plan = productSetPlan({ name: '耳机', placement: '商品展示', facts: '', sellingPoints: '',
    productReferenceIds: [id()], styleReferenceIds: [], platform: 'taobao' }, settings, 5, []);
  const now = new Date().toISOString();
  const items = plan.slots.map(slot => ({ slotId: slot.id, generationId: id(), status: 'succeeded' as const,
    batchId: id(), selectionVersion: 0, compatibilityHash: id(), url: '/fixture.webp' }));
  return { ...plan, id: id(), sessionId: id(), revision: 1, createdAt: now, updatedAt: now, archived: false,
    runs: [{ id: id(), requestId: id(), revision: 1, createdAt: now, items }],
    selections: items.map(({ slotId, generationId, compatibilityHash }) => ({ slotId, generationId, compatibilityHash, version: 1 })),
    slotHashes: Object.fromEntries(items.map(item => [item.slotId, item.compatibilityHash])) };
};
beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });
describe('product set', () => {
  it.each(['IMG_5827.webp','DSC-8848.jpg','12345.png','图片.png','a1f892cd512ab11f.png','🔴.png','Screenshot_2026-12-01.png'])('rejects a generic name %s', value => {
    expect(productNameFromFile(value)).toBe('');
  });
  it('uses an editable name rather than a path', () => {
    expect(productNameFromFile('C:\\samples\\赤陶橙耳机.webp')).toBe('赤陶橙耳机');
  });
  it('fills up to the two admitted uploads and preserves order even with a slow first image', async () => {
    const releases: (() => void)[] = [];
    const results = mapInOrder([1, 2, 3, 4], MAX_CONCURRENT_UPLOADS, n => new Promise<number>(resolve => releases.push(() => resolve(n))));
    expect(releases).toHaveLength(2);
    releases[1]!();
    await Promise.resolve();
    expect(releases).toHaveLength(3);
    releases[2]!();
    await Promise.resolve();
    expect(releases).toHaveLength(4);
    releases[3]!(); releases[0]!();
    await expect(results).resolves.toEqual([1, 2, 3, 4]);
  });
  it('drains in-flight siblings on failure without admitting later uploads', async () => {
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const ended = vi.fn();
    const attempt = vi.fn(async (n: number) => { if (n === 0) throw Error('timeout'); await waiting; });
    const result = mapInOrder([0, 1, 2, 3], MAX_CONCURRENT_UPLOADS, attempt).catch(ended);
    await Promise.resolve();
    expect(ended).not.toHaveBeenCalled();
    release(); await result;
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ message: 'timeout' }));
  });
  it('does not schedule paid work for mockups and submits the exact edited 5 shots once', async () => {
    const gateway = createTestGateway().commerce;
    const submit = vi.spyOn(gateway, 'submit').mockImplementation(async () => completed());
    const create = vi.spyOn(gateway, 'create').mockImplementation(async ({ plan }) => ({ ...completed(), ...plan, runs: [], selections: [] }));
    const onSaved = vi.fn();
    render(<CommerceWizard listingMode scene="product-set" sessionId={id()} gateway={gateway} settings={settings}
      capabilities={IMAGE_PROVIDER_CAPABILITIES} references={[{ id: id(), name: '赤陶橙耳机.webp', size: 1000, mimeType: 'image/webp', status: 'ready' }]}
      onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()} onSaved={onSaved} onClose={vi.fn()} />);
    expect(screen.getByLabelText('商品描述')).toHaveValue('赤陶橙耳机');
    fireEvent.click(screen.getByRole('button', { name: '精简 3 张' }));
    expect(screen.getAllByRole('button', { name: /修改第/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /修改第 3/ }));
    fireEvent.change(screen.getByLabelText('本张画面要求'), { target: { value: '窗边书桌' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    fireEvent.click(screen.getByRole('button', { name: '上架 5 张' }));
    fireEvent.change(screen.getByLabelText('套图下载格式'), { target: { value: 'png' } });
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: '确认生成并下载 5 张' });
    act(() => { button.click(); button.click(); });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0].plan.slots.map(slot => slot.instruction)).toEqual(['', '', '窗边书桌', '', '']);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![1].slotIds).toHaveLength(5);
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), false, { format: 'png', automatic: true });
  });

  it('reports live work, uploads only two at a time and submits all six original references in order', async () => {
    const gateway = createTestGateway().commerce;
    const ids = Array.from({ length: 6 }, id);
    const uploads: Array<(value: string) => void> = [];
    const upload = vi.spyOn(gateway, 'upload').mockImplementation(() =>
      new Promise<string>(resolve => uploads.push(resolve)));
    let save!: () => void;
    let finish!: () => void;
    const create = vi.spyOn(gateway, 'create').mockImplementation(({ plan }) => new Promise(resolve => {
      save = () => resolve({ ...completed(), ...plan, runs: [], selections: [] });
    }));
    const submit = vi.spyOn(gateway, 'submit').mockImplementation(() => new Promise(resolve => {
      finish = () => resolve(completed());
    }));
    const onSaved = vi.fn();
    render(<CommerceWizard scene="product-set" listingMode gateway={gateway} settings={settings} sessionId={id()}
      capabilities={IMAGE_PROVIDER_CAPABILITIES} references={ids.map((_, index) => ({
        name: 'headphones' + index + '.webp', file: new File(['x'], index + '.webp'), mimeType: 'image/webp',
        size: 1, status: 'ready',
      }))} onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()}
      onSaved={onSaved} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '确认生成并下载 5 张' }));
    expect(await screen.findByText('正在上传原图…')).toBeVisible();
    expect(upload).toHaveBeenCalledTimes(2);
    for (const i of [1, 2, 3, 4, 5]) {
      await act(async () => uploads[i]!(ids[i]!));
      expect(upload).toHaveBeenCalledTimes(Math.min(i + 2, 6));
      expect(screen.getByText(`正在上传原图 ${i}/6`)).toBeVisible();
    }
    expect(create).not.toHaveBeenCalled();
    await act(async () => uploads[0]!(ids[0]!));
    expect(screen.getByText('正在保存方案…')).toBeVisible();
    expect(create.mock.calls[0]![0].plan.brief.productReferenceIds).toEqual(ids);
    await act(async () => save());
    expect(screen.getByText('正在提交生成…')).toBeVisible();
    expect(submit).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('keeps a camera upload optional to describe and saves edits on return without a business write', async () => {
    const gateway = createTestGateway().commerce;
    const create = vi.spyOn(gateway, 'create').mockImplementation(async ({ plan }) => ({ ...completed(), ...plan, runs: [], selections: [] }));
    const submit = vi.spyOn(gateway, 'submit').mockResolvedValue(completed());
    const leave = vi.fn();
    const onSaved = vi.fn();
    const draftKey = 'test:' + id();
    const props = {
      listingMode: true, scene: 'product-set' as const, sessionId: id(), draftKey, gateway, settings,
      capabilities: IMAGE_PROVIDER_CAPABILITIES,
      references: [{ id: id(), name: 'IMG_5001.JPG', size: 1000, mimeType: 'image/jpeg', status: 'ready' as const }],
      onReferenceAdd: vi.fn(), onReferenceRemove: vi.fn(), onReferenceUploaded: vi.fn(), onSaved,
      onClose: vi.fn(), onReturnToWorkspace: leave,
    };
    const first = render(<CommerceWizard {...props} />);
    expect(screen.getByLabelText('商品描述')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '精简 3 张' }));
    fireEvent.click(screen.getByRole('button', { name: '返回工作台' }));
    expect(leave).toHaveBeenCalledOnce();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(loadCommerceDraft(draftKey)?.listing).toMatchObject({ size: 3, hasSource: true });
    const group = loadCommerceDraft(draftKey)?.uploadGroupId;
    expect(group).toMatch(/^[0-9a-f-]{36}$/);
    expect(create).not.toHaveBeenCalled();
    first.unmount();
    render(<CommerceWizard {...props} />);
    expect(screen.getByRole('button', { name: '确认生成并下载 3 张' })).toBeEnabled();
    expect(loadCommerceDraft(draftKey)?.uploadGroupId).toBe(group);
    fireEvent.click(screen.getByRole('button', { name: '仅生成' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]![0].plan.brief).toMatchObject({ name: '商品套图', description: '' });
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), false, { format: 'jpg', automatic: false });
  });

  it('stops offering a blank upload draft when the last source is removed', () => {
    const draftKey = 'test:' + id();
    const page = (withImage: boolean) => <CommerceWizard scene="product-set" listingMode draftKey={draftKey}
      sessionId={draftKey} settings={settings} capabilities={IMAGE_PROVIDER_CAPABILITIES}
      references={withImage ? [{ id: id(), name: '耳机.webp', size: 1024, mimeType: 'image/webp', status: 'ready' }] : []}
      onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()} onSaved={vi.fn()} onClose={vi.fn()} />;
    const view = render(page(false));
    expect(loadCommerceDraft(draftKey)?.listing?.hasSource).toBe(false);
    view.rerender(page(true));
    expect(loadCommerceDraft(draftKey)?.listing?.hasSource).toBe(true);
    view.rerender(page(false));
    expect(loadCommerceDraft(draftKey)?.listing?.hasSource).toBe(false);
  });

  it('browses results in plan order when the third image arrives last', async () => {
    const task = completed();
    const gateway = createTestGateway().commerce;
    const page = (value: CommerceTask) => <ProductSetResults owner="owner" task={value} gateway={gateway}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} />;
    const partial = structuredClone(task);
    partial.selections.splice(2, 1);
    Object.assign(partial.runs[0]!.items[2]!, { status: 'processing', url: undefined });
    const view = render(page(partial));
    view.rerender(page(task));
    fireEvent.click(await screen.findByRole('button', { name: /预览 耳机 · 使用场景图/ }));
    expect(screen.getByText('3 / 5')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '下一张图片' }));
    expect(screen.getByRole('dialog', { name: '耳机 · 材质特写' })).toBeVisible();
    expect(screen.getByText('4 / 5')).toBeVisible();
  });

  it('downloads a ready set immediately in the chosen format while a slower record is still loading', async () => {
    const task = completed();
    const slow = completed();
    const sessions = [task, slow].map(item => ({ id: item.sessionId, activityTypes: ['commerce' as const],
      status: 'active' as const, title: item.brief.name, createdAt: item.createdAt, updatedAt: item.updatedAt }));
    const gateway = createTestGateway().commerce;
    let finish!: () => void;
    const list = vi.spyOn(gateway, 'list').mockImplementation(session => session === task.sessionId
      ? Promise.resolve([task]) : new Promise(resolve => { finish = () => resolve([]); }));
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const submit = vi.spyOn(gateway, 'submit');
    scheduleDelivery('A', task, { automatic: false, format: 'png' });
    render(<StrictMode><CreationLibrary owner="A" section="recent" sessions={sessions} gateway={gateway} /></StrictMode>);
    const button = await screen.findByRole('button', { name: '下载耳机 · PNG ZIP' });
    expect(screen.getByText('正在加载创作记录…')).toBeVisible();
    fireEvent.click(button);
    await screen.findByText('已发起下载');
    expect(download).toHaveBeenCalledExactlyOnceWith(gateway, task, task.slots.map(s => s.id), 'zip', 'png');
    expect(submit).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('正在加载创作记录…')).not.toBeInTheDocument();
  });

  it('loads only new sessions on pagination and discards the page cache when the owner changes', async () => {
    const tasks = Array.from({ length: 10 }, completed);
    const sessions = tasks.map(item => ({ id: item.sessionId, activityTypes: ['commerce' as const],
      status: 'active' as const, title: item.brief.name, createdAt: item.createdAt, updatedAt: item.updatedAt }));
    const gateway = createTestGateway().commerce;
    const list = vi.spyOn(gateway, 'list').mockImplementation(async session => tasks.filter(t => t.sessionId === session));
    const page = (owner: string) => <CreationLibrary owner={owner} section="tasks" sessions={sessions} gateway={gateway} />;
    const view = render(page('A'));
    const more = screen.getByRole('button', { name: '加载更多' });
    await waitFor(() => expect(more).toBeEnabled());
    expect(list).toHaveBeenCalledTimes(8);
    fireEvent.click(more);
    await waitFor(() => expect(screen.getAllByText('已完成 · 5/5')).toHaveLength(10));
    expect(list).toHaveBeenCalledTimes(10);
    list.mockResolvedValue([]);
    view.rerender(page('B'));
    expect(screen.queryByText('已完成 · 5/5')).not.toBeInTheDocument();
    expect(await screen.findByText('还没有生成任务')).toBeVisible();
    expect(list).toHaveBeenCalledTimes(20);
  });

  it('claims only the exact run for its owner, once, without reacting to history visits', () => {
    const task = completed();
    expect(claimDelivery('A', task)).toBeUndefined();
    scheduleDelivery('A', task, { automatic: false, format: 'jpg' });
    expect(claimDelivery('A', task)).toBeUndefined();
    scheduleDelivery('A', task, { automatic: true, format: 'png' });
    expect(claimDelivery('B', task)).toBeUndefined();
    expect(claimDelivery('A', { ...task, revision: 2 })).toBeUndefined();
    expect(claimDelivery('A', { ...task, archived: true })).toBeUndefined();
    expect(claimDelivery('A', { ...task, runs: [{ ...task.runs[0]!, id: id() }] })).toBeUndefined();
    expect(claimDelivery('A', { ...task, selections: task.selections.slice(1) })).toBeUndefined();
    expect(claimDelivery('A', { ...task, slotHashes: {} })).toBeUndefined();
    expect(claimDelivery('A', task)?.format).toBe('png');
    expect(claimDelivery('A', task)).toBeUndefined();
  });
  it('reuses automatic previews once, falls back on an older API, and releases private object URLs', async () => {
    const task = completed();
    for (const item of task.runs[0]!.items) item.url = undefined;
    const preview = vi.fn().mockResolvedValue(new Blob(['ok'])).mockRejectedValueOnce(new Error('old server'));
    const assetUrl = vi.fn().mockResolvedValue({ url: '/fallback.png', expired: false });
    const gateway = Object.assign(createTestGateway().commerce, { previewForDelivery: preview, assetUrl });
    const release = vi.spyOn(URL, 'revokeObjectURL');
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:current');
    vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    scheduleDelivery('owner', task, { automatic: true, format: 'jpg' });
    const page = <StrictMode><ProductSetResults owner="owner" task={task} gateway={gateway}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} /></StrictMode>;
    const view = render(page);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(4));
    expect(preview).toHaveBeenCalledTimes(5);
    expect(preview).toHaveBeenCalledWith(task.id, task.revision, task.slots[0]!.id, task.selections[0]!.generationId);
    expect(assetUrl).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(release).toHaveBeenCalledTimes(4);
    render(page);
    await waitFor(() => expect(assetUrl).toHaveBeenCalledTimes(6));
    expect(preview).toHaveBeenCalledTimes(5);
  });
  it('waits for complete current results, rejects unknowns, and downloads only once under StrictMode', async () => {
    const task = completed();
    const partial = structuredClone(task);
    Object.assign(partial.runs[0]!.items[2]!, { status: 'failed', error: 'provider_result_unknown' });
    const gateway = createTestGateway().commerce;
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const submit = vi.spyOn(gateway, 'submit');
    scheduleDelivery('owner', task, { automatic: true, format: 'jpg' });
    expect(listingProgress(partial).available).toHaveLength(4);
    const page = (t: CommerceTask) => <StrictMode><ProductSetResults owner="owner" task={t} gateway={gateway}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} /></StrictMode>;
    const view = render(page(partial));
    expect(screen.getByText('生成结果待核对')).toBeVisible();
    expect(download).not.toHaveBeenCalled();
    view.rerender(page(task));
    await screen.findByText(/已发起 ZIP 下载/);
    view.unmount(); render(page(task));
    await act(async () => {});
    expect(submit).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledExactlyOnceWith(gateway, task, task.slots.map(slot => slot.id), 'zip', 'jpg');
  });
});
