import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_PROVIDER_CAPABILITIES, MAX_CONCURRENT_UPLOADS, productSetPlan, type CommerceTask } from '@zimage/domain';
import { CommerceWizard } from '@/features/commerce/CommerceWizard';
import CreationLibrary from '@/features/workspace/CreationLibrary';
import ProductSetResults from '@/features/commerce/ProductSetResults';
import { loadCommerceDraft, saveCommerceDraft } from '@/features/commerce/commerce-draft-storage';
import { claimDelivery, listingProgress, scheduleDelivery } from '@/features/commerce/product-set-delivery';
import { mapInOrder } from '@/features/commerce/map-in-order';
import { productNameFromFile } from '@/features/commerce/product-set-draft';
import * as commerceUI from '@/features/commerce/commerce-ui';
import { createTestGateway, setupWorkspaceTest } from './workspace-test-fixtures';

setupWorkspaceTest();
const settings = { provider: 'openai', model: 'gpt-image-2.6-flare', resolution: '1K', aspectRatio: '1:1' } as const;
const id = () => crypto.randomUUID();
const completed = (count: 3 | 5 = 5): CommerceTask => {
  const plan = productSetPlan({ name: '耳机', placement: '商品展示', facts: '', sellingPoints: '',
    productReferenceIds: [id()], styleReferenceIds: [], platform: 'taobao' }, settings, count, []);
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
    const spec = screen.getByRole('combobox', { name: '生成规格' });
    expect(spec).toHaveDisplayValue('1:1 · 1K');
    expect(within(spec).queryByText(/GPT|OpenAI|模型/i)).toBeNull();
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

  it('keeps a retired-model draft editable without a model selector or an automatic submission', async () => {
    const gateway = createTestGateway().commerce;
    const create = vi.spyOn(gateway, 'create');
    const submit = vi.spyOn(gateway, 'submit');
    const sessionId = id();
    const wizard = <CommerceWizard listingMode scene="product-set" sessionId={sessionId} gateway={gateway} settings={settings}
      capabilities={IMAGE_PROVIDER_CAPABILITIES} references={[{ id: id(), name: '耳机.webp', size: 1000, mimeType: 'image/webp', status: 'ready' }]}
      onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()} onSaved={vi.fn()} onClose={vi.fn()} />;
    const first = render(wizard);
    fireEvent.change(screen.getByLabelText('商品描述'), { target: { value: '保留原资料' } });
    const previous = loadCommerceDraft(sessionId);
    expect(previous).toBeDefined();
    first.unmount();
    saveCommerceDraft(sessionId, { ...previous!, settings: { ...settings, aspectRatio: '3:4', model: 'retired' } });
    render(wizard);
    expect(await screen.findByText(/已更新为当前规格/)).toBeVisible();
    expect(screen.getByLabelText('商品描述')).toHaveValue('保留原资料');
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
    expect(loadCommerceDraft(sessionId)?.settings).toMatchObject({ aspectRatio: '3:4', model: settings.model });
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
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

  it('shows original reuse choices directly inside the result dialog and closes it when a scene is picked', () => {
    const continueProduct = vi.fn();
    const gateway = createTestGateway().commerce;
    const submit = vi.spyOn(gateway, 'submit');
    render(<ProductSetResults owner="owner" task={completed(3)} gateway={gateway}
      onContinueProduct={continueProduct} onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} />);
    fireEvent.click(screen.getByRole('button', { name: '更多套图操作' }));
    const choices = within(screen.getByRole('group', { name: '用原图继续' }));
    fireEvent.click(choices.getByRole('button', { name: 'AI 商品图' }));
    expect(screen.queryByRole('dialog', { name: '套图操作' })).toBeNull();
    expect(continueProduct).toHaveBeenCalledExactlyOnceWith('product-main');
    expect(submit).not.toHaveBeenCalled();
  });

  it('opens the correct three-image result from its caption and shows download help without starting a download', async () => {
    const task = completed(3);
    task.slots[1]!.instruction = '突出柔软的米白色耳垫';
    const gateway = createTestGateway().commerce;
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const submit = vi.spyOn(gateway, 'submit');
    render(<ProductSetResults owner="owner" task={task} gateway={gateway}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} />);
    expect(screen.getByText('突出柔软的米白色耳垫')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '下载帮助' }));
    const help = screen.getByRole('dialog', { name: '下载帮助' });
    expect(help).toHaveTextContent('下载记录');
    fireEvent.click(within(help).getByRole('button', { name: '知道了' }));
    fireEvent.click(screen.getByRole('button', { name: '查看第 2 张大图' }));
    expect(await screen.findByRole('dialog', { name: '耳机 · 配色与外观' })).toHaveTextContent('2 / 3');
    expect(submit).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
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

  it('shows the real pending count and keeps each finished shot accessible during automatic delivery', async () => {
    const task = completed(3);
    task.selections.splice(2, 1);
    Object.assign(task.runs[0]!.items[2]!, { status: 'processing', url: undefined });
    scheduleDelivery('owner', task, { automatic: true, format: 'jpg' });
    const gateway = createTestGateway().commerce;
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const manage = vi.fn();
    render(<ProductSetResults owner="owner" task={task} gateway={gateway}
      onPlan={vi.fn()} onManage={manage} refresh={vi.fn()} references={[]} />);
    expect(screen.getByText('正在生成第 03 张')).toBeVisible();
    expect(screen.getByText(/3 张全部生成后/)).toBeVisible();
    expect(screen.getByRole('progressbar', { name: '生成进度' })).toHaveAttribute('max', '3');
    expect(screen.getAllByRole('button', { name: /^下载第/ })).toHaveLength(2);
    expect(screen.getByRole('link', { name: '查看任务记录' })).toHaveAttribute('href', '/workspace?view=tasks');
    fireEvent.click(screen.getByRole('button', { name: '更多套图操作' }));
    const tools = screen.getByRole('dialog', { name: '套图操作' });
    fireEvent.click(within(tools).getByRole('button', { name: '管理任务与单张重做' }));
    expect(manage).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
  });

  it('compares the current photo with its own original and downloads the keyboard selection without regeneration', async () => {
    const task = completed();
    const gateway = createTestGateway().commerce;
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const submit = vi.spyOn(gateway, 'submit');
    render(<ProductSetResults owner="owner" task={task} gateway={gateway}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()}
      references={[{ id: task.brief.productReferenceIds[0], mimeType: 'image/jpeg', previewUrl: 'blob:original',
        name: '原图.jpg', size: 1, status: 'ready' }]} />);
    fireEvent.click(await screen.findByRole('button', { name: /预览 耳机 · 使用场景图/ }));
    const dialog = screen.getByRole('dialog');
    const preview = within(dialog);
    fireEvent.click(preview.getByRole('button', { name: '原图对比' }));
    expect(preview.getByRole('img', { name: '原图.jpg' })).toHaveAttribute('src', 'blob:original');
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(preview.getByText('2 / 5')).toBeVisible();
    fireEvent.click(preview.getByRole('button', { name: '下载这张' }));
    expect(download).toHaveBeenCalledWith(gateway, task, [task.slots[1]!.id], 'single', 'jpg');
    await preview.findByText('已发起下载');
    fireEvent.click(preview.getByRole('button', { name: '返回单张预览' }));
    expect(preview.queryByRole('img', { name: '原图.jpg' })).toBeNull();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('lets a ready selection from an unfinished set become a reference and cancels late reads on close', async () => {
    const task = completed();
    const gateway = createTestGateway().commerce;
    task.selections.splice(0, 1);
    const submit = vi.spyOn(gateway, 'submit');
    const reuse = vi.fn();
    const file = new Blob(['png'], { type: 'image/png' });
    let finish!: (value: Blob) => void;
    const request = new Promise<Blob>(resolve => { finish = resolve; });
    const read = vi.fn().mockReturnValueOnce(request).mockResolvedValue(file);
    Object.assign(gateway, { previewForDelivery: read });
    render(<ProductSetResults owner="A" task={task} gateway={gateway} onReuse={reuse}
      onPlan={vi.fn()} onManage={vi.fn()} refresh={vi.fn()} references={[]} />);
    const open = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /预览 耳机 · 使用场景图/ }));
      const preview = within(await screen.findByRole('dialog', { name: '使用场景图' }));
      expect(preview.queryByRole('button', { name: '原图对比' })).toBeNull();
      fireEvent.click(preview.getByRole('button', { name: '用作参考' }));
      expect(read).toHaveBeenCalledWith(task.id, task.revision, task.slots[2]!.id, task.runs[0]!.items[2]!.generationId);
      return preview;
    };
    const preview = await open();
    fireEvent.click(preview.getByRole('button', { name: '关闭图片' }));
    await act(async () => { finish(file); await request; });
    expect(reuse).not.toHaveBeenCalled();
    await open();
    await waitFor(() => expect(reuse).toHaveBeenCalledOnce());
    expect(reuse.mock.calls[0]![0]).toMatchObject({ type: 'image/png', name: '耳机 · 使用场景图.png' });
    expect(submit).not.toHaveBeenCalled();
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

  it('adds a recent image without a second list request, rejects excess photos and ignores a late read after leaving', async () => {
    const task = completed();
    const sessions = [{ id: task.sessionId, activityTypes: ['commerce' as const], status: 'active' as const,
      title: task.brief.name, createdAt: task.createdAt, updatedAt: task.updatedAt }];
    const gateway = createTestGateway().commerce;
    const file = new Blob(['test'], { type: 'image/png' });
    const preview = vi.fn(async () => file);
    Object.assign(gateway, { previewForDelivery: preview });
    const list = vi.spyOn(gateway, 'list').mockResolvedValue([task]);
    const submit = vi.spyOn(gateway, 'submit');
    const picker = { remaining: 1, onClose: vi.fn(), onFiles: vi.fn() };
    const props = { owner: 'A', section: 'recent' as const, sessions, gateway };
    const view = render(<CreationLibrary {...props} />);
    await screen.findByText('耳机');
    view.rerender(<CreationLibrary {...props} picker={picker} />);
    fireEvent.change(screen.getByLabelText('选择本地图片'), { target: { files: [file, file] } });
    expect(screen.getByRole('alert')).toHaveTextContent('还可添加 1 张');
    expect(picker.onFiles).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '添加耳机作为参考图' }));
    await waitFor(() => expect(picker.onFiles).toHaveBeenCalledWith([expect.objectContaining({
      name: '耳机 · ' + task.slots[0]!.role + '.png', type: 'image/png',
    })]));
    expect(list).toHaveBeenCalledOnce();
    let finish!: (blob: Blob) => void;
    preview.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: '添加耳机作为参考图' }));
    view.rerender(<CreationLibrary {...props} picker={picker} owner="B" sessions={[]} />);
    await act(async () => finish(file));
    expect(picker.onFiles).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('filters individual works, downloads the selected files and reuses the chosen image without a submission', async () => {
    const task = completed();
    const sessions = [{ id: task.sessionId, activityTypes: ['commerce' as const], status: 'active' as const,
      title: task.brief.name, createdAt: task.createdAt, updatedAt: task.updatedAt }];
    const gateway = createTestGateway().commerce;
    const preview = vi.fn(async () => new Blob(['test'], { type: 'image/png' }));
    Object.assign(gateway, { previewForDelivery: preview });
    vi.spyOn(gateway, 'list').mockResolvedValue([task]);
    const download = vi.spyOn(commerceUI, 'downloadCommerceFile').mockResolvedValue('ok');
    const submit = vi.spyOn(gateway, 'submit');
    const reuse = vi.fn();
    render(<CreationLibrary owner="A" section="assets" sessions={sessions} gateway={gateway} onReuse={reuse} />);
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    await screen.findByRole('button', { name: '耳机 · 5' });
    const input = screen.getByRole('searchbox', { name: '搜索商品或任务' });
    fireEvent.change(input, { target: { value: '无匹配' } });
    expect(screen.getByText('没有匹配的商品或任务')).toBeVisible();
    click('清除筛选');
    const slot = task.slots[2]!;
    click('下载' + slot.role);
    await screen.findByText('已发起下载');
    expect(download).toHaveBeenCalledWith(gateway, task, [slot.id], 'single', 'jpg');
    click('耳机 · 5');
    click('打包下载 5 张');
    await screen.findByText('已发起下载');
    expect(download).toHaveBeenLastCalledWith(gateway, task, task.slots.map(item => item.id), 'zip', 'jpg');
    click('选择耳机 · ' + slot.role);
    click('用作参考');
    await waitFor(() => expect(reuse).toHaveBeenCalledWith(expect.objectContaining({ name: '耳机 · ' + slot.role + '.png' })));
    expect(preview).toHaveBeenCalledWith(task.id, task.revision, slot.id, task.selections[2]!.generationId);
    expect(submit).not.toHaveBeenCalled();
  });
  it('separates pending review from failed slots and never initiates a retry from the records list', async () => {
    const tasks = [completed(), completed()];
    tasks.forEach((task, index) => {
      task.selections.pop();
      Object.assign(task.runs[0]!.items.at(-1)!, { status: 'failed', url: undefined,
        ...(index ? { error: 'provider_result_unknown' } : {}) });
    });
    const sessions = tasks.map(task => ({ id: task.sessionId, activityTypes: ['commerce' as const], status: 'active' as const,
      title: task.brief.name, createdAt: task.createdAt, updatedAt: task.updatedAt }));
    const gateway = createTestGateway().commerce;
    vi.spyOn(gateway, 'list').mockImplementation(async session => tasks.filter(t => t.sessionId === session));
    const submit = vi.spyOn(gateway, 'submit');
    render(<CreationLibrary owner="A" section="tasks" sessions={sessions} gateway={gateway} />);
    expect(await screen.findByRole('table', { name: '全部记录' })).toBeVisible();
    expect(screen.getByText('待核对')).toBeVisible();
    expect(screen.getByText('生成失败')).toBeVisible();
    expect(screen.queryByRole('button', { name: /重试生成|补生/ })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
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
    fireEvent.click(await screen.findByRole('button', { name: /预览 耳机 · 使用场景图/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getAllByRole('img', { name: '使用场景图' })[0]).toHaveAttribute('src', 'blob:current');
    fireEvent.click(dialog.getByRole('button', { name: '下一张图片' }));
    await act(async () => {});
    expect(assetUrl).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledTimes(5);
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
