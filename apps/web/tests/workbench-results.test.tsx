import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  WorkspaceError,
  applyRetouch,
  type CommerceTask,
  type CommerceGateway,
  TRIAL_CREDIT_CATALOG,
  IMAGE_PROVIDER_CAPABILITIES,
  type CreditItem,
  quoteCredits,
} from '@zimage/domain';
import * as credits from '@/features/credits/CreditsProvider';
import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { comparisons, PhotoView, Viewer } from '@/features/commerce/workbench/Viewer';
import { TaskPage } from '@/features/commerce/workbench/TaskPage';
import { Transfer, canTransfer, type TransferMode } from '@/features/commerce/workbench/Transfer';
import { completed, draft, id } from './workbench-fixtures';
import * as detail from '@/features/commerce/workbench/garment-detail';
import { latestDraft, persistForm, writeRecovery } from '@/features/commerce/workbench/storage';
import * as delivery from '@/features/commerce/workbench/delivery';
import * as sizing from '@/features/commerce/workbench/sizing';
import { persistPending, submissionStorageKey, readPending } from '@/features/commerce/commerce-submission';
import { createTestGateway } from './workspace-test-fixtures';

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
function setup(task = completed(draft())) {
  const gateway: CommerceGateway = createTestGateway().commerce;
  const get = vi.spyOn(gateway, 'get').mockResolvedValue(task),
    submit = vi.spyOn(gateway, 'submit');
  gateway.referenceUrl = vi.fn(async () => ({ url: 'https://test.invalid/original', expired: false }));
  gateway.assetUrl = vi.fn(async () => ({ url: 'https://test.invalid/selected', expired: false }));
  const props = {
    gateway,
    sessionId: task.sessionId,
    taskId: task.id,
    owner: id(),
    capabilities: IMAGE_PROVIDER_CAPABILITIES,
    adjust: false,
    ensureSession: vi.fn(),
    onNew: vi.fn(),
    onReference: vi.fn(),
    navigate: vi.fn(),
  };
  return { props, task, gateway, get, submit };
}
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.spyOn(credits, 'useCredits').mockReturnValue({
    present: true,
    wallet: { availableMinor: 10000, frozenMinor: 0, spentMinor: 0 },
    catalog: TRIAL_CREDIT_CATALOG,
    refresh: vi.fn(),
    remember: vi.fn(),
    recalled: vi.fn(),
    confirm: (items: CreditItem[]) => {
      const { version, totalMinor } = quoteCredits(TRIAL_CREDIT_CATALOG, items);
      return { version, totalMinor };
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describe('V2.1 manual delivery', () => {
  it('avoids focus controls only for a verified unchanged v20 export, never by model name alone', () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['outfit'];
    d.photos[0]!.garmentView = 'back';
    const { task, gateway, submit } = setup(completed(d));
    const item = delivery.outputsOf(task)[0]!;
    const source = { digest: 'a'.repeat(64), structure: 'b'.repeat(128), texture: '1'.repeat(64), edges: [] };
    const onFrame = vi.fn(), download = vi.fn();
    const show = (digest: string) => (
      <Viewer {...{task, gateway, onFrame, download}} items={[{...item,
        frame: { fit:'cover', x:0.5, y:0.5 },
        proof: { blob:new Blob(['png']), inspection: { version: 1, source, final: { ...source, digest } } },
      }]} initial={item.id} close={vi.fn()} busy={false} />
    );
    const view=render(show(source.digest));
    expect(screen.getByText(/原画布与成品画幅一致/)).toBeVisible();
    expect(screen.queryByRole('slider', {name:'垂直焦点'})).toBeNull();
    view.rerender(show('c'.repeat(64)));
    expect(screen.getByRole('slider', {name:'垂直焦点'})).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('only warns about cropped macro edges when the proof actually changes pixels', () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['fabric'];
    d.photos[0]!.garmentView = 'front';
    const { task, gateway, submit } = setup(completed(d));
    const item = delivery.outputsOf(task)[0]!;
    const source = { digest: 'a'.repeat(64), structure: 'b'.repeat(128), texture: '1'.repeat(64), edges: [] };
    const show = (digest: string) => (
      <Viewer task={task} gateway={gateway} download={vi.fn()} onFrame={vi.fn()} items={[{...item,
        frame: { fit:'detail' },
        proof: { blob:new Blob(['png']), inspection: { version: 1, source, final: { ...source, digest } } },
      }]} initial={item.id} close={vi.fn()} busy={false} />
    );
    const view = render(show(source.digest));
    expect(screen.queryByText(/两端各裁/)).toBeNull();
    expect(screen.getByText(/原画布与成品画幅一致/)).toBeVisible();
    view.rerender(show('d'.repeat(64)));
    expect(screen.getByText(/两端各裁/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('reports a reproducible crop and keeps raw comparison separate from the download choice', () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['outfit'];
    d.photos[0]!.garmentView = 'front';
    const { task, gateway, submit } = setup(completed(d));
    const item = delivery.outputsOf(task)[0]!;
    const onFrame = vi.fn();
    const download = vi.fn();
    const show = (frame: NonNullable<typeof item.frame>) => (
      <Viewer {...{ task, gateway, onFrame, download }} items={[{ ...item, frame }]}
        initial={item.id} close={vi.fn()} busy={false} />
    );
    const screenView = render(show({ fit: 'cover', x: 0.5, y: 0.7 }));
    const position = screen.getByRole('slider', { name: '垂直焦点' });
    expect(position).toHaveAttribute('aria-valuetext', '70%');
    expect(screen.getByText('70%')).toBeVisible();
    fireEvent.change(position, { target: { value: 30 } });
    expect(onFrame).toHaveBeenCalledWith(expect.anything(), { fit: 'cover', x: 0.5, y: 0.3 });
    click('原画幅下载');
    expect(onFrame).toHaveBeenLastCalledWith(expect.anything(), { fit: 'original' });
    screenView.rerender(show({ fit: 'original' }));
    expect(screen.queryByRole('slider')).toBeNull();
    click('原始画布');
    click('下载这张');
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ frame: { fit: 'original' } }));
    expect(onFrame).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled();
  });
  it('includes the live preview message in the button name and lets the user reload just one selected image', async () => {
    const { props, task } = setup();
    const gateway = new HttpCommerceGateway(vi.fn());
    vi.spyOn(gateway, 'get').mockResolvedValue(task);
    const submit = vi.spyOn(gateway, 'submit');
    const request = vi.spyOn(gateway, 'downloadFile').mockRejectedValue(new Error('storage busy'));
    render(<TaskPage {...props} gateway={gateway} />);
    await screen.findByText('全部完成');
    await waitFor(() => expect(request).toHaveBeenCalledTimes(task.slots.length));
    const reload = await screen.findByRole('button', { name: /重新载入第 2 张成品/ });
    const failed = screen.getAllByRole('button', { name: /^预览 .*成品预览暂不可用/ });
    expect(failed).toHaveLength(task.slots.length);
    let release!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          release = () => reject(new Error('still offline'));
        }),
    );
    fireEvent.click(reload);
    await screen.findByRole('button', { name: /^预览 .*成品载入中/ });
    expect(request).toHaveBeenCalledTimes(task.slots.length + 1);
    expect(request.mock.lastCall?.[1]).toMatchObject({
      mode: 'proof',
      selections: [{ slotId: task.slots[1]!.id, generationId: task.selections[1]!.generationId }],
    });
    release();
    await screen.findByRole('button', { name: /重新载入第 2 张成品/ });
    expect(submit).not.toHaveBeenCalled();
  });

  it('T13 releases local size previews during StrictMode remounts', async () => {
    const made = vi.fn(() => 'blob:' + id()),
      released = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = made;
        static revokeObjectURL = released;
      },
    );
    const item = { size: new Blob(['size']), label: '尺码' };
    const view = render(
      <StrictMode>
        <PhotoView gateway={setup().gateway} item={item} />
      </StrictMode>,
    );
    await screen.findByRole('img', { name: '尺码' });
    view.unmount();
    expect(made).toHaveBeenCalledOnce();
    expect(released).toHaveBeenCalledWith(made.mock.results[0]!.value);
  });
  it.each(['wallet', 'quote', 'changed', 'server'])(
    'T17 reconfirms a single retry and blocks stale billing (%s)',
    async (mode) => {
      const { props, task, submit } = setup();
      const value = credits.useCredits();
      vi.mocked(credits.useCredits).mockReturnValue({
        ...value,
        wallet: mode === 'wallet' ? undefined : value.wallet,
        confirm:
          mode === 'quote'
            ? () => undefined
            : mode === 'changed'
              ? () => ({ totalMinor: 1, version: 'old' })
              : value.confirm,
      });
      submit.mockRejectedValue(
        new WorkspaceError({
          code: 'CONFLICT',
          apiCode: 'price_changed',
          message: '已改价',
          retryable: false,
        }),
      );
      task.selections = [];
      for (const row of task.runs[0]!.items)
        Object.assign(row, { status: 'failed', canRetry: true, error: 'provider_rejected' });
      render(<TaskPage {...props} />);
      const retry = (await screen.findAllByRole('button', { name: /补生这张/ }))[0]!;
      expect(screen.queryByRole('link', { name: '在资产库查看' })).toBeNull();
      if (mode === 'wallet') expect(retry).toBeDisabled();
      else {
        fireEvent.click(retry);
        await waitFor(() => expect(value.refresh).toHaveBeenCalledOnce());
        expect(screen.getByText(/报价已/)).toBeInTheDocument();
      }
      expect(submit).toHaveBeenCalledTimes(mode === 'server' ? 1 : 0);
    },
  );
  it('T13 never auto-downloads in StrictMode or on remount, retries only a failed ZIP and offers one A+ handoff', async () => {
    const { props, task, submit } = setup();
    sessionStorage.setItem(
      'zimage:set-download:' + props.owner + ':' + task.id,
      JSON.stringify({ automatic: true }),
    );
    const download = vi
      .spyOn(delivery, 'download')
      .mockRejectedValueOnce(Error('打包中断'))
      .mockResolvedValue(undefined);
    const view = render(
      <StrictMode>
        <TaskPage {...props} />
      </StrictMode>,
    );
    await screen.findByText('全部完成');
    view.unmount();
    render(
      <StrictMode>
        <TaskPage {...props} />
      </StrictMode>,
    );
    await screen.findByText('全部完成');
    expect(download).not.toHaveBeenCalled();
    click('PNG');
    click(/打包下载 ZIP/);
    await screen.findByText(/打包中断/);
    click('重试导出');
    await screen.findByText(/已发起下载/);
    expect(download).toHaveBeenCalledTimes(2);
    expect(download.mock.calls[1]!.slice(1)).toEqual(download.mock.calls[0]!.slice(1));
    expect(download.mock.calls[0]!.slice(3)).toEqual(['zip', 'png']);
    expect(screen.getByRole('link', { name: '调整方案' })).toHaveAttribute(
      'href',
      expect.stringContaining('view=plan'),
    );
    click('用原图做 A+ 详情页');
    fireEvent.click(await screen.findByRole('button', { name: '带入 1 张原图' }));
    expect(props.navigate).toHaveBeenCalledWith(expect.stringMatching(/^\/create\/detail\?draft=/));
    const next = latestDraft(props.owner, 'detail')!;
    expect(next.description).toBe('帆布单肩包');
    expect(next.photos[0]!.id).toBe(task.brief.productReferenceIds[0]);
    expect(next.taskId).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();
  });
  it('magnifies the garment comparison locally without changing the product framing or navigating', async () => {
    const form = draft('apparel-catalog', 2);
    form.photos[0]!.garmentView = 'front';
    form.photos[1]!.garmentView = 'back';
    const { props, submit, gateway } = setup(completed(form));
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    click('原图对比');
    const dialog = within(screen.getByRole('dialog'));
    const source = await dialog.findByRole('img', { name: '图 1 · 正面' });
    expect(dialog.queryByRole('button', { name: '放大实拍' })).toBeNull();
    Object.defineProperties(source, { naturalWidth: { value: 1500 }, naturalHeight: { value: 1000 } });
    fireEvent.load(source);
    const zoom = dialog.getByRole('button', { name: '放大实拍' });
    expect(zoom).toHaveAccessibleDescription(/方向键移动，按 Esc 还原/);
    const calls = vi.mocked(gateway.referenceUrl!).mock.calls.length;
    fireEvent.click(zoom);
    expect(zoom).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(zoom, { key: 'ArrowRight' });
    expect(zoom).toHaveAttribute('aria-pressed', 'true');
    expect(dialog.getByRole('img', { name: '图 1 · 正面' })).toBe(source);
    expect(gateway.referenceUrl).toHaveBeenCalledTimes(calls);
    fireEvent.keyDown(zoom, { key: 'Escape' });
    expect(zoom).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(zoom);
    click('下一张图片');
    expect(zoom).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });
  it('makes all ten garment references reachable and clears the inspection on source change', async () => {
    const form = draft('apparel-catalog', 10);
    form.photos.forEach((photo, i) => {
      photo.garmentView = i === 0 ? 'front' : 'detail';
    });
    const { props, submit } = setup(completed(form));
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    click('原图对比');
    const dialog = within(screen.getByRole('dialog'));
    const list = dialog.getByRole('combobox', { name: '预览模式' });
    expect(within(list).getAllByRole('option')).toHaveLength(11);
    const first = await dialog.findByRole('img', { name: '图 1 · 正面' });
    Object.defineProperties(first, { naturalWidth: { value: 840 }, naturalHeight: { value: 980 } });
    fireEvent.load(first);
    click('放大实拍');
    fireEvent.change(list, { target: { value: '图 10 · 局部细节' } });
    const last = await dialog.findByRole('img', { name: '图 10 · 局部细节' });
    expect(dialog.queryByRole('button', { name: '放大实拍' })).toBeNull();
    Object.defineProperties(last, { naturalWidth: { value: 510 }, naturalHeight: { value: 280 } });
    fireEvent.load(last);
    expect(button('放大实拍')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(list, { target: { value: '' } });
    expect(dialog.queryByRole('button', { name: '放大实拍' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('offers the marked original before the attached detail, without unrelated photos or expired sources', async () => {
    const form = draft('apparel-catalog', 4);
    form.apparel.order = ['fabric', 'hero', 'angles', 'outfit', 'size'];
    const [, parent, crop, logo] = form.photos;
    parent!.garmentView = 'back';
    crop!.garmentView = 'detail';
    crop!.extract = { id: parent!.id!, box: { x: 0.1, y: 0.4, w: 0.2, h: 0.3 } };
    logo!.role = 'logo';
    form.apparel.fabricFocus = crop!.extract;
    const task = completed(form);
    const item = delivery.outputsOf(task)[0]!;
    const ids = () => comparisons(task, item).map((choice) => choice.id);
    expect(ids()).toEqual([parent!.id, crop!.id, logo!.id]);
    expect(comparisons(task, item, [parent!.id!, crop!.id!])).toEqual([]);
    task.referenceExpiresAt = { [parent!.id!]: '2020-01-01T00:00:00Z' };
    expect(ids()).toEqual([crop!.id, logo!.id]);
    task.referenceExpiresAt[crop!.id!] = '2020-01-01T00:00:00Z';
    expect(ids()).toEqual([]);
    task.referenceExpiresAt = { [crop!.id!]: '2020-01-01T00:00:00Z' };
    expect(ids()).toEqual([parent!.id, logo!.id]);
    task.referenceExpiresAt = {};
    const { props, submit } = setup(task);
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    click('原图对比');
    const dialog = within(screen.getByRole('dialog'));
    const source = await dialog.findByRole('img', { name: '图 2 · 背面' });
    Object.defineProperties(source, { naturalWidth: { value: 960 }, naturalHeight: { value: 1600 } });
    fireEvent.load(source);
    expect(await dialog.findByLabelText(/微距选区/)).toBeVisible();
    click('图 3 · 局部细节对比');
    expect(dialog.queryByLabelText(/微距选区/)).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T11 opens comparison by keyboard, steps, and transfers a single listing preview only on click', async () => {
    const { props, gateway, task } = setup();
    gateway.previewForDelivery = vi.fn().mockResolvedValue(new Blob(['file'], { type: 'image/png' }));
    const promote = vi.spyOn(gateway, 'promote');
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    const compare = button('原图对比');
    compare.focus();
    fireEvent.click(compare);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('商品原图')).toBeVisible();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    click('用这张作参考');
    await waitFor(() => expect(props.onReference).toHaveBeenCalledOnce());
    expect(gateway.previewForDelivery).toHaveBeenCalledWith(
      task.id,
      1,
      task.slots[1]!.id,
      task.selections[1]!.generationId,
    );
    expect(promote).not.toHaveBeenCalled();
    expect(props.onReference.mock.calls[0]![0]).toBeInstanceOf(File);
  });
  it('shows a framing marker only on the original that supplied the garment detail', async () => {
    const form = draft('apparel-catalog', 2);
    form.apparel.order = ['fabric', 'hero', 'angles', 'outfit', 'size'];
    form.photos[0]!.garmentView = 'front';
    form.photos[1]!.garmentView = 'detail';
    form.apparel.fabricFocus = { id: form.photos[1]!.id!, box: { x: 0.1, y: 0.4, w: 0.2, h: 0.3 } };
    const { props, submit } = setup(completed(form));
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    click('原图对比');
    const dialog = within(screen.getByRole('dialog'));
    const source = await dialog.findByRole('img', { name: '图 2 · 局部细节' });
    Object.defineProperties(source, { naturalWidth: { value: 940 }, naturalHeight: { value: 1630 } });
    fireEvent.load(source);
    const mark = await dialog.findByLabelText(/微距选区.*左侧/);
    expect(mark).toHaveAttribute('viewBox', '0 0 940 1630');
    expect(mark.querySelector('rect')).toHaveAttribute('x', '94');
    click('图 1 · 正面对比');
    expect(dialog.queryByLabelText(/微距选区/)).toBeNull();
    click('下一张图片');
    expect(dialog.queryByLabelText(/微距选区/)).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T11 opens the first comparable clone and keeps the source tied to its own image', async () => {
    const task = completed(draft('clone', 2));
    const [first, second] = task.brief.styleReferenceIds;
    task.referenceExpiresAt = { [first!]: '2020-01-01T00:00:00Z' };
    const { props, gateway, submit } = setup(task);
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    click('原图对比');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: '复刻参考图对比', pressed: true })).toBeVisible();
    await waitFor(() => expect(gateway.referenceUrl).toHaveBeenCalledWith(second, false));
    click('单张预览');
    expect(dialog.getByRole('button', { name: '单张预览', pressed: true })).toBeVisible();
    click('复刻参考图对比');
    click('上一张图片');
    expect(dialog.queryByRole('button', { name: '复刻参考图对比' })).toBeNull();
    click('下一张图片');
    expect(dialog.getByText('复刻参考图')).toBeVisible();
    expect(gateway.referenceUrl).not.toHaveBeenCalledWith(first, false);
    expect(submit).not.toHaveBeenCalled();
  });
  it('distinguishes a live in-flight receipt from an errored unknown and keeps both locked', async () => {
    const { props, task, submit } = setup();
    task.selections = task.selections.slice(0, 3);
    const items = task.runs[0]!.items;
    Object.assign(items[3]!, { status: 'processing', canRetry: false, needsReview: true, error: undefined });
    Object.assign(items[4]!, {
      status: 'failed',
      canRetry: false,
      needsReview: true,
      error: 'storage_error',
    });
    render(<TaskPage {...props} />);
    expect(await screen.findByText('正在等待生成回执')).toBeVisible();
    expect(screen.getByText('结果待核对')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^补生这张/ })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T03 T17 allows three selected images during review but only the confirmed failed slot is eligible for a new request', async () => {
    const { props, task, submit, get } = setup();
    task.selections = task.selections.slice(0, 3);
    const items = task.runs[0]!.items;
    Object.assign(items[3]!, { status: 'failed', canRetry: true, error: 'provider_rejected' });
    Object.assign(items[4]!, {
      status: 'failed',
      canRetry: false,
      error: 'storage_error',
      needsReview: true,
    });
    const download = vi.spyOn(delivery, 'download').mockResolvedValue(undefined);
    submit.mockImplementation(async (_, input) => ({
      ...task,
      runs: [...task.runs, { id: id(), revision: 1, createdAt: '', requestId: input.requestId, items: [] }],
    }));
    render(<TaskPage {...props} adjust />);
    const partial = await screen.findByRole('button', { name: '打包已完成 3 张' });
    click('可导出 01、02、03');
    const itemsDialog = screen.getByRole('dialog', { name: '可导出项' });
    expect(within(itemsDialog).getAllByRole('listitem')).toHaveLength(3);
    expect(within(itemsDialog).queryByText(/04|05/)).toBeNull();
    click('关闭');
    expect(download).not.toHaveBeenCalled();
    fireEvent.click(partial);
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    expect(download.mock.calls[0]![2].map((item) => item.id)).toEqual(
      task.slots.slice(0, 3).map((s) => s.id),
    );
    expect(screen.queryByRole('link', { name: '调整方案' })).toBeNull();
    expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull();
    expect(screen.getByText('相关积分暂时保留，请勿重复生成。')).toBeVisible();
    click('刷新这张');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(submit).not.toHaveBeenCalled();
    click(/^补生这张/);
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0]![1]).toMatchObject({
      slotIds: [items[3]!.slotId],
      billing: { totalMinor: 100 },
      recreate: true,
    });
  });
  it('T02 shows the original id after closing a tab, even before a run is visible, until a matching receipt arrives', async () => {
    const { task, props, get, submit } = setup();
    task.runs = [];
    task.selections = [];
    const key = submissionStorageKey(task.id);
    const requestId = id();
    persistPending(key, {
      key: JSON.stringify({ revision: 1, slotIds: [task.slots[0]!.id], source: 'direct' }),
      requestId,
    });
    sessionStorage.clear();
    render(<TaskPage {...props} adjust />);
    await screen.findByText(new RegExp(requestId));
    expect(get).toHaveBeenCalledWith(task.id, requestId);
    expect(screen.queryByRole('link', { name: '继续方案' })).toBeNull();
    get.mockResolvedValue({ ...task, admission: { requestId, state: 'accepted' } });
    click('刷新进度');
    await waitFor(() => expect(readPending(key)).toBeUndefined());
    expect(submit).not.toHaveBeenCalled();
  });
  it('T04 preserves a previous selection and shows the separate failure', async () => {
    const { task, props } = setup();
    const run = task.runs[0]!;
    task.runs.push({
      ...run,
      id: id(),
      requestId: id(),
      items: [{ ...run.items[1]!, generationId: id(), status: 'failed', canRetry: true, error: 'rejected' }],
    });
    render(<TaskPage {...props} />);
    await screen.findByText('上次补生失败，仍保留上一版');
    expect(button('下载这张，第 2 张')).toBeEnabled();
    expect(screen.queryByText('全部完成')).toBeNull();
    expect(screen.queryByRole('button', { name: '用原图做 A+ 详情页' })).toBeNull();
  });
  it('T07 T20 keeps mixed apparel deliverable with expired photos and retries layout without AI', async () => {
    const form = draft('apparel-catalog');
    form.apparel.fabric = '纯棉';
    form.apparel.selected.push('size');
    const { props, submit } = setup(completed(form));
    const png = new Blob(['sheet'], { type: 'image/png' });
    vi.spyOn(sizing, 'originalBlob')
      .mockRejectedValueOnce(Error('原图已过期，请补传服装照片再试。'))
      .mockResolvedValueOnce(png);
    const layout = vi.spyOn(sizing, 'renderSize').mockResolvedValue(png);
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:test';
        }
        static revokeObjectURL() {}
      },
    );
    const view = render(<TaskPage {...props} />);
    await screen.findByText(/原图已过期/);
    expect(button('打包已完成 4 张')).toBeEnabled();
    expect(screen.queryByRole('link', { name: '重新生成' })).toBeNull();
    click(/重试排版/);
    await screen.findByText('全部完成');
    expect(button('打包下载 ZIP')).toBeEnabled();
    expect(layout).toHaveBeenCalledOnce();
    view.unmount();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T19 separates desktop and mobile long images and hides the A+ recommendation on detail', async () => {
    const form = draft('detail');
    form.detail.advanced = true;
    const { task, props } = setup(completed(form));
    const download = vi.spyOn(delivery, 'download').mockResolvedValue(undefined);
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');
    expect(canTransfer(task)).toBe(false);
    click('导出长图');
    click(/移动 600/);
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    const selected = download.mock.calls[0]![2];
    expect(selected).toHaveLength(4);
    expect(selected.every((s) => s.slot!.outputSpec === 'mobile')).toBe(true);
    const all = delivery.outputsOf(task);
    download.mockRestore();
    await expect(delivery.download(props.gateway, task, all, 'long', 'jpg')).rejects.toThrow(
      '同一种 A+ 规格',
    );
  });
});
describe('V2.1 handoff', () => {
  function open(task: CommerceTask, mode: TransferMode = 'detail') {
    const { props, gateway, submit } = setup(task);
    const view = () => render(<Transfer {...props} task={task} mode={mode} close={vi.fn()} />);
    return { props, gateway, submit, view };
  }
  it('offers a fresh shoot with the same originals and keeps the completed task intact', async () => {
    const task = completed(draft());
    const { props, gateway, submit } = setup(task);
    const create = vi.spyOn(gateway, 'create');
    render(<TaskPage {...props} />);
    await screen.findByRole('button', { name: '更多操作' });
    click('更多操作');
    click('用原图重新策划');
    await screen.findByText(/重新观察.*整组/);
    fireEvent.click(await screen.findByRole('button', { name: '重新策划 5 张' }));
    const next = latestDraft(props.owner, 'product-set')!;
    expect(next.id).not.toBe(task.id);
    expect(next.sessionId).toBe(task.sessionId);
    expect(next.taskId).toBeUndefined();
    expect(next.photos.map((p) => p.id)).toEqual(task.brief.productReferenceIds);
    expect(next.photos[0]?.report).toBeUndefined();
    expect(next.description).toBe(task.brief.description);
    expect(props.navigate).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('requires every original for a new shoot, including the background', async () => {
    const f = draft();
    Object.assign(f.set, { mode: 'custom', count: 2, source: 'background' });
    const bg = id();
    f.photos.push({ id: bg, key: bg, role: 'background', name: '参考' });
    const task = completed(f);
    const { view, props, gateway, submit } = open(task, 'replan');
    vi.mocked(gateway.referenceUrl!).mockImplementation(async (id) => ({
      url: 'https://test.invalid/ref',
      expired: id === bg,
    }));
    view();
    await screen.findByText(/参考.*失效.*重新上传/);
    expect(screen.queryByRole('button', { name: '重新策划 2 张' })).toBeNull();
    expect(props.navigate).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('blocks an old receipt or revision that changed before transfer', async () => {
    const task = completed(draft());
    const { view, props, gateway, submit } = open(task, 'replan');
    vi.mocked(gateway.get).mockResolvedValue({ ...task, revision: 2 });
    view();
    await screen.findByText(/原任务已变化/);
    expect(props.navigate).not.toHaveBeenCalled();
    expect(gateway.referenceUrl).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T10 skips expired sources and preserves original order when the user selects from over six', async () => {
    const task = completed(draft('apparel-catalog', 9)),
      ids = task.brief.productReferenceIds;
    task.referenceExpiresAt = { [ids[0]!]: '2020-01-01T00:00:00Z' };
    const { view, props, gateway, submit } = open(task);
    vi.mocked(gateway.referenceUrl!).mockImplementation(async (key) => ({
      url: 'https://test.invalid/ref',
      expired: key === ids[1],
    }));
    view();
    await screen.findByText(/已跳过 2 张/);
    expect(button('打开新草稿')).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: '商品原图 7' }));
    click('商品原图 1');
    click('带入 2 张原图');
    const next = latestDraft(props.owner, 'detail')!;
    expect(next.photos.map((p) => p.id)).toEqual([ids[2], ids[8]]);
    expect(submit).not.toHaveBeenCalled();
  });
  it('T10 lets all-expired originals keep the confirmed text without creating a new session', async () => {
    const task = completed(draft());
    const { view, props, gateway } = open(task);
    vi.mocked(gateway.referenceUrl!).mockResolvedValue({ expired: true });
    view();
    await screen.findByText(/原图已过期/);
    click('打开新草稿');
    const next = latestDraft(props.owner, 'detail');
    expect(next).toMatchObject({ photos: [], description: '帆布单肩包' });
    expect(next?.sessionId).toBeUndefined();
    expect(canTransfer(completed(draft('clone')))).toBe(false);
  });
  it('T21 refuses to replace a different draft with a pending package acceptance', async () => {
    const { view, props, gateway } = open(completed(draft()));
    const existing = draft('detail');
    persistForm(props.owner, existing);
    writeRecovery(props.owner, existing.id, {
      packageRecovery: {
        fingerprint: 'draft',
        references: [{ id: id(), role: 'product' }],
        quoteRequestId: id(),
        acceptRequestId: id(),
        quoteId: id(),
        acceptAttempted: true,
      },
    });
    view();
    expect(screen.getByRole('link', { name: '继续原草稿' })).toHaveAttribute(
      'href',
      expect.stringContaining(existing.id),
    );
    expect(screen.queryByRole('button', { name: '替换为本次原图' })).toBeNull();
    expect(gateway.referenceUrl).not.toHaveBeenCalled();
    expect(props.navigate).not.toHaveBeenCalled();
  });
});

describe('inspection before purchase', () => {
  it('asks for a visible elevation check when a new sample targets a level view', async () => {
    const d = draft('product-set');
    d.description = '';
    d.retouchMode = 'first';
    d.set.count = 3;
    d.photos[0]!.report = {
      historyAvailable: true,
      recent: [],
      profile: {
        upperArc: true,
        version: 1, fingerprint: '1'.repeat(32), structure: 'e'.repeat(16),
        tone: 'warm', ground: 'mixed', light: 'mid', contrast: 'high', clarity: 'usable',
        angle: 'even', palette: ['ba3a43'], geometry: { axis: 'vertical', busy: false },
      },
    };
    const t = completed(d);
    const expiry = new Date(Date.now() + 600_000).toISOString();
    t.runs[0]!.items[0]!.assetExpiresAt = expiry;
    t.referenceExpiresAt = { [d.photos[0]!.id!]: expiry };
    expect(t.slots[0]?.shoot?.perspective).toBe(3);
    const { props, submit, gateway } = setup(t);
    gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    render(<TaskPage {...props} />);
    const panel = await screen.findByRole('region', { name: '对照美化图' });
    expect(await within(panel).findByText(/直立容器.*顶面.*窄边/)).toBeVisible();
    expect(within(panel).getByText(/余图.*首图的机位与比例/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  const pair = (view: 'worn' | 'front' | 'back' = 'front') => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero', 'outfit'];
    d.retouchMode = 'first';
    d.apparel.productName = '翻领夹克';
    d.photos[0]!.garmentView = view;
    if (view === 'back') Object.assign(d.photos[0]!, { onBody: true, detailState: 'print' });
    const t = completed(d);
    t.runs[0]!.items[0]!.assetExpiresAt = new Date(Date.now() + 600_000).toISOString();
    t.referenceExpiresAt = { [d.photos[0]!.id!]: new Date(Date.now() + 600_000).toISOString() };
    const ctx = setup(t);
    ctx.gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    return ctx;
  };
  it('inspects both full resolution photos for an uncertain print and invalidates inspection on image failure', async () => {
    const errors = vi.spyOn(console, 'error');
    const { props, submit } = pair('worn');
    render(<TaskPage {...props} />);
    const panel = within(await screen.findByRole('region', { name: '对照美化图' }));
    await waitFor(() => expect(panel.getAllByRole('img')).toHaveLength(2));
    const [original, proof] = panel.getAllByRole('img');
    for (const image of [original!, proof!]) {
      Object.defineProperties(image, { naturalWidth: { value: 1200 }, naturalHeight: { value: 1400 } });
      fireEvent.load(image);
    }
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/two children with the same key/);
    errors.mockRestore();
    const confirm = () => panel.getByRole('button', { name: '采用美化图' });
    expect(panel.getByText(/分别放大/)).toBeVisible();
    expect(panel.queryByText(/临时褶缝不能证明开衩|图案的轮廓、字形/)).toBeNull();
    expect(panel.getByRole('button', { name: '框选实拍局部' })).toBeEnabled();
    panel.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
    expect(confirm()).toBeDisabled();
    fireEvent.click(panel.getByRole('button', { name: '放大实拍' }));
    expect(confirm()).toBeDisabled();
    fireEvent.click(panel.getByRole('button', { name: '放大美化图' }));
    panel.getAllByRole('checkbox').forEach((box) => {
      if (!(box as HTMLInputElement).checked) fireEvent.click(box);
    });
    expect(confirm()).toBeEnabled();
    fireEvent.error(proof!);
    expect(confirm()).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('checks a worn back print against original pixels only, with a read-only fallback if the source expires', async () => {
    const { props, gateway, submit, task } = pair('back');
    const sourceId = task.brief.productReferenceIds[0];
    const extract = vi.spyOn(detail, 'garmentDetail').mockRejectedValue(new Error('实拍原片已过期'));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(<TaskPage {...props} />);
    const panel = within(await screen.findByRole('region', { name: '对照美化图' }));
    expect(panel.queryByText(/数主襟扣/)).toBeNull();
    expect(panel.getByText(/后领.*背部/)).toBeVisible();
    expect(panel.queryByText(/放大核对扣位/)).toBeNull();
    expect(panel.queryByRole('button', { name: '框选实拍局部' })).toBeNull();
    fireEvent.load(await panel.findByAltText('美化前的实拍原片'));
    fireEvent.click(await panel.findByRole('button', { name: '框选实拍局部' }));
    const dialog = within(await screen.findByRole('dialog', { name: '核对实拍局部' }));
    const photo = await dialog.findByAltText('选区原图');
    Object.defineProperties(photo, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1500 } });
    fireEvent.load(photo);
    expect(await dialog.findByText(/700 × 1050 px/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: /确认选区|使用整张|仅标位置/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: '放大实拍选区' }));
    expect(await dialog.findByText('实拍原片已过期')).toBeVisible();
    expect(extract).toHaveBeenCalledWith(gateway, sourceId, { x: 0.15, y: 0.15, w: 0.7, h: 0.7 });
    expect(dialog.queryByRole('link', { name: '下载实拍局部' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }));
    expect(panel.getByRole('button', { name: '采用美化图' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('calls out accessory transfer and unsupported features on the actual on-body receipt', async () => {
    const { props, submit } = pair('worn');
    render(<TaskPage {...props} />);
    const panel = await screen.findByRole('region', { name: '对照美化图' });
    expect(await within(panel).findByText(/配饰.*印花/)).toHaveTextContent(/补画/);
    expect(within(panel).getByRole('button', { name: '采用美化图' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it.each(['expired', 'unconfirmed'] as const)(
    'explains why a paid pre-approval sample is %s and offers recovery without a charge',
    async (state) => {
      const { task, props, get, submit } = pair();
      const original = task.runs[0]!.items[0]!;
      get
        .mockResolvedValueOnce({
          ...task,
          runs: [
            {
              ...task.runs[0]!,
              items: [
                {
                  ...original,
                  expired: state === 'expired',
                  assetExpiresAt: state === 'unconfirmed' ? undefined : original.assetExpiresAt,
                },
              ],
            },
          ],
        })
        .mockResolvedValue(task);
      render(<TaskPage {...props} />);
      const panel = await screen.findByRole('region', { name: '对照美化图' });
      const text = state === 'expired' ? /美化原画已失效/ : /有效期尚未核实/;
      expect(within(panel).getByText(text)).toBeVisible();
      expect(within(panel).queryByRole('button', { name: /采用美化图|确认美化|确认生成/ })).toBeNull();
      fireEvent.click(button('刷新采纳状态'));
      expect(await screen.findByRole('button', { name: '采用美化图' })).toBeDisabled();
      expect(screen.queryByText(text)).toBeNull();
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it('cannot confirm a photo before seeing both images or reuse a decision after an image fails', async () => {
    const { props, submit } = pair();
    render(<TaskPage {...props} />);
    const panel = await screen.findByRole('region', { name: '对照美化图' });
    await waitFor(() => expect(within(panel).getAllByRole('img')).toHaveLength(2));
    const [source, proof] = within(panel).getAllByRole('img');
    const [identity, view] = within(panel).getAllByRole('checkbox');
    expect(identity).toBeDisabled();
    fireEvent.load(proof!);
    expect(view).toBeDisabled();
    fireEvent.load(source!);
    expect(identity).toBeEnabled();
    fireEvent.click(identity!);
    fireEvent.click(view!);
    const approve = button('采用美化图');
    expect(approve).toBeEnabled();
    fireEvent.error(source!);
    expect(approve).toBeDisabled();
    expect(identity).not.toBeChecked();
    expect(view).not.toBeChecked();
    expect(identity).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('checks the main row independently from the sleeve and pocket before adopting a worn jacket', async () => {
    const d = draft('apparel-catalog');
    d.apparel.selected=['hero','angles'];
    d.apparel.productName='菱纹夹克';
    d.description='';
    d.photos[0]!.garmentView='worn';
    d.retouchMode='first';
    const task=completed(d);
    const expiry=new Date(Date.now()+600_000).toISOString();
    task.runs[0]!.items[0]!.assetExpiresAt=expiry;
    task.referenceExpiresAt={ [d.photos[0]!.id!]:expiry };
    const { props, submit }=setup(task);
    render(<TaskPage {...props} />);
    const panel=await screen.findByRole('region',{name:'对照美化图'});
    expect(within(panel).getByText(/主襟.*袖口/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('shows the other views but only confirms against the matching full photo', async () => {
    const d = draft('apparel-catalog', 2);
    d.apparel.selected = ['hero', 'angles'];
    d.apparel.productName = '拼色夹克';
    d.photos[0]!.garmentView = 'front';
    d.photos[1]!.garmentView = 'back';
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    d.retouchMode = 'first';
    const task = completed(d);
    const expiry = new Date(Date.now() + 600_000).toISOString();
    task.runs[0]!.items[0]!.assetExpiresAt = expiry;
    task.referenceExpiresAt = Object.fromEntries(d.photos.map((p) => [p.id!, expiry]));
    const { gateway, props, submit } = setup(task);
    gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    render(<TaskPage {...props} />);
    const panel = within(await screen.findByRole('region', { name: '对照美化图' }));
    const select = panel.getByLabelText('切换实拍原片');
    const identity = () => panel.getByRole('checkbox', { name: /款式/ });
    await waitFor(() => expect(panel.getAllByRole('img')).toHaveLength(2));
    for (const img of panel.getAllByRole('img')) fireEvent.load(img);
    fireEvent.click(identity());
    fireEvent.change(select, { target: { value: '1' } });
    fireEvent.load(await panel.findByAltText('美化前的实拍原片'));
    expect(identity()).not.toBeChecked();
    expect(identity()).toBeDisabled();
    expect(panel.getByText(/切回图 1/)).toBeVisible();
    fireEvent.change(select, { target: { value: '0' } });
    fireEvent.load(await panel.findByAltText('美化前的实拍原片'));
    expect(identity()).toBeEnabled();
    expect(identity()).not.toBeChecked();
    expect(submit).not.toHaveBeenCalled();
  });
  it('compares both decoded images, records approval without spending, and quotes only the remaining scene', async () => {
    const { gateway, task, props, submit } = pair();
    const guide = id();
    const promote = vi
      .spyOn(gateway, 'promote')
      .mockResolvedValue({ id: guide, name: 'sample.png', size: 42, mimeType: 'image/png' });
    const save = vi
      .spyOn(gateway, 'save')
      .mockImplementation(async (_, input) => ({
        ...task,
        ...input.plan,
        revision: 2,
        referenceExpiresAt: { ...task.referenceExpiresAt, [guide]: task.runs[0]!.items[0]!.assetExpiresAt! },
      }));
    render(<TaskPage {...props} />);
    const approve = await screen.findByRole('button', { name: '采用美化图' });
    expect(approve).toBeDisabled();
    const panel = screen.getByRole('region', { name: '对照美化图' });
    await waitFor(() => expect(within(panel).getAllByRole('img')).toHaveLength(2));
    for (const img of within(panel).getAllByRole('img')) fireEvent.load(img);
    fireEvent.click(within(panel).getByRole('checkbox', { name: /款式/ }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: /方向/ }));
    expect(approve).toBeEnabled();
    fireEvent.click(approve);
    fireEvent.click(approve);
    const purchase = await screen.findByRole('button', { name: /确认生成剩余 1 张/ });
    expect(save).toHaveBeenCalledTimes(1);
    expect(promote).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(save.mock.calls[0]![1].plan.slots[1]!.referenceIds).toEqual([
      ...task.brief.productReferenceIds,
      guide,
    ]);
    fireEvent.click(purchase);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]![1]).toMatchObject({
      slotIds: [task.retouch!.goal.slots[1]!.id],
      recreate: false,
      retouch: { stage: 'accepted' },
    });
  });
  it('pauses adoption on a manual concern even through a format change and reload, and requires fresh checks after clearing', async () => {
    const { task, props } = pair();
    const gateway = new HttpCommerceGateway(vi.fn());
    vi.spyOn(gateway, 'get').mockResolvedValue(task);
    vi.spyOn(gateway, 'retouchAccess').mockResolvedValue({ enabled: true, submit: true });
    vi.spyOn(gateway, 'assetUrl').mockResolvedValue({ url: 'https://test.invalid/source', expired: false });
    vi.spyOn(gateway, 'referenceUrl').mockResolvedValue({
      url: 'https://test.invalid/reference',
      expired: false,
    });
    vi.spyOn(gateway, 'downloadFile').mockImplementation(
      async (_, input) =>
        new Blob(['photo'], {
          type: (input as { format: string }).format === 'png' ? 'image/png' : 'image/jpeg',
        }),
    );
    const submit = vi.spyOn(gateway, 'submit');
    const mount = () => render(<TaskPage {...props} gateway={gateway} />);
    const start = mount();
    const panel = await screen.findByRole('region', { name: '对照美化图' });
    await waitFor(() => expect(within(panel).getAllByRole('img')).toHaveLength(2));
    for (const image of within(panel).getAllByRole('img')) fireEvent.load(image);
    for (const choice of within(panel).getAllByRole('checkbox')) fireEvent.click(choice);
    expect(button('采用美化图')).toBeEnabled();
    fireEvent.click(await screen.findByText('待核实'));
    expect(button('采用美化图')).toBeDisabled();
    expect(screen.getByText(/暂缓采纳或生成余图/)).toBeVisible();
    fireEvent.click(screen.getByText('PNG'));
    expect(button('采用美化图')).toBeDisabled();
    start.unmount();
    mount();
    expect(await screen.findByText(/暂缓采纳或生成余图/)).toBeVisible();
    fireEvent.click(await screen.findByText('撤销'));
    expect(screen.queryByText(/暂缓采纳或生成余图/)).toBeNull();
    expect(button('采用美化图')).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it.each(['unconfirmed', 'expired', 'missing guide'] as const)(
    'blocks purchases for an approval with state %s until a fresh read',
    async (state) => {
      const { task, props, get, submit } = pair();
      const guide = id();
      const accepted = applyRetouch(task, {
        taskId: task.id,
        revision: 1,
        generationId: task.selections[0]!.generationId,
        selectionVersion: 1,
        referenceId: guide,
      });
      const original = task.runs[0]!.items[0]!;
      const updated = {
        ...task,
        ...accepted,
        revision: 2,
        referenceExpiresAt: {
          ...task.referenceExpiresAt,
          [guide]: original.assetExpiresAt!,
        },
      };
      get
        .mockResolvedValueOnce({
          ...updated,
          referenceExpiresAt:
            state === 'missing guide' ? task.referenceExpiresAt : updated.referenceExpiresAt,
          runs: [
            {
              ...task.runs[0]!,
              items: [
                {
                  ...original,
                  assetExpiresAt: state === 'unconfirmed' ? undefined : original.assetExpiresAt,
                  expired: state === 'expired',
                },
              ],
            },
          ],
        })
        .mockResolvedValue(updated);
      render(<TaskPage {...props} />);
      const purchase = await screen.findByRole('button', {
        name: /确认生成剩余/,
      });
      expect(purchase).toBeDisabled();
      if (state === 'expired') expect(screen.getByText(/美化原画已失效/)).toBeVisible();
      else {
        expect(screen.queryByText(/美化原画已失效/)).toBeNull();
        expect(screen.getByText(/有效期尚未核实/)).toBeVisible();
      }
      fireEvent.click(button('刷新采纳状态'));
      await waitFor(() => expect(button(/确认生成剩余/)).toBeEnabled());
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it('keeps the original, approved image and new output side by side without enabling another purchase', async () => {
    const { task, props, get, submit } = pair();
    const guide = id();
    const plan = applyRetouch(task, {
      taskId: task.id,
      revision: 1,
      generationId: task.selections[0]!.generationId,
      selectionVersion: 1,
      referenceId: guide,
    });
    const slotId = plan.slots[1]!.id;
    const item = { ...task.runs[0]!.items[0]!, generationId: id(), compatibilityHash: slotId, slotId };
    get.mockResolvedValue({
      ...task,
      ...plan,
      revision: 2,
      slotHashes: { ...task.slotHashes, [slotId]: slotId },
      referenceExpiresAt: { ...task.referenceExpiresAt, [guide]: item.assetExpiresAt! },
      selections: [...task.selections, { ...item, version: 1 }],
      runs: [...task.runs, { ...task.runs[0]!, id: id(), requestId: id(), revision: 2, items: [item] }],
    });
    render(<TaskPage {...props} />);
    const panel = await screen.findByRole('region', { name: '对照美化图' });
    await waitFor(() => expect(within(panel).getAllByRole('img')).toHaveLength(3));
    expect(within(panel).queryByRole('button', { name: /确认生成剩余/ })).toBeNull();
    expect(within(panel).getByText(/核对成品/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('does not adopt expired photos or auto-buy when the switch is off', async () => {
    const { gateway, task, props, submit } = pair();
    gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: false, submit: false });
    task.runs[0]!.items[0]!.expired = true;
    render(<TaskPage {...props} />);
    await screen.findByText(/先美化已暂停/);
    expect(screen.queryByRole('button', { name: '采用美化图' })).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });
  it('offers to use the unaltered original without saving, promoting or submitting', async () => {
    const { gateway, props, submit } = pair();
    const promote = vi.spyOn(gateway, 'promote'),
      save = vi.spyOn(gateway, 'save');
    render(<TaskPage {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: /改用原片/ }));
    expect(props.navigate).toHaveBeenCalledOnce();
    expect(promote).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    const restored = latestDraft(props.owner, 'apparel-catalog', undefined, props.taskId);
    expect(restored?.retouchMode).toBeUndefined();
    expect(restored?.apparel.selected).toEqual(['hero', 'outfit']);
  });
  it('retains local zoom in single preview, original comparison, detail verification cues, and traceable delivery source', async () => {
    const form = draft('apparel-catalog');
    form.apparel.productName = '菱纹短外套';
    form.apparel.selected = ['hero', 'fabric'];
    form.photos[0]!.garmentView = 'worn';
    const task = completed(form);
    const { props, submit } = setup(task);
    render(<TaskPage {...props} />);
    await screen.findByText('全部完成');

    const sources = document.querySelectorAll('[data-delivery-source]');
    expect(sources.length).toBeGreaterThanOrEqual(2);
    expect(sources[0]!.textContent).toContain('任务 #' + task.id.slice(-6));
    expect(sources[0]!.textContent).toContain('v' + task.revision);
    expect(sources[0]!.textContent).toContain('成图 #' + task.selections[0]!.generationId.slice(-6));
    expect(sources[0]!.textContent).toContain('参考图 1 · 上身参考');

    const heroCard = screen.getAllByRole('article')[0]!;
    const review = within(heroCard).getByText(/核对实物与成品|有 \d+ 处请核对/).closest('details')!;
    expect(review.textContent).toContain('真实版型、领型、卷边、扣件数量、口袋、车线与遮挡结构');
    expect(review.textContent).toContain('围巾、人体姿态或背景纹理');
    expect(review.textContent).toContain('缺少明确的前后方向标注');

    const fabricCard = screen.getAllByRole('article')[1]!;
    const fabricReview = within(fabricCard).getByText(/核对实物与成品|有 \d+ 处请核对/).closest('details')!;
    expect(fabricReview.textContent).toContain('严格限制在真实选区内');
    expect(fabricReview.textContent).toContain('脖子');

    fireEvent.click(within(heroCard).getByRole('button', { name: /预览/ }));
    const dialog = within(screen.getByRole('dialog'));
    const [generated] = await dialog.findAllByRole('img', { name: '整套首屏' });
    Object.defineProperties(generated!, { naturalWidth: { value: 1200 }, naturalHeight: { value: 1600 } });
    fireEvent.load(generated!);
    const zoomGenerated = dialog.getByRole('button', { name: '放大成图' });
    fireEvent.click(zoomGenerated);
    expect(zoomGenerated).toHaveAttribute('aria-pressed', 'true');
    expect(dialog.getByText(new RegExp('任务 #' + task.id.slice(-6)))).toBeVisible();
    expect(dialog.getByText(/缺少明确的前后方向标注/)).toBeVisible();

    fireEvent.click(dialog.getByRole('button', { name: '图 1 · 上身参考对比' }));
    const source = await dialog.findByRole('img', { name: '图 1 · 上身参考' });
    Object.defineProperties(source, { naturalWidth: { value: 1200 }, naturalHeight: { value: 1600 } });
    fireEvent.load(source);
    expect(dialog.getByRole('button', { name: '放大实拍' })).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
});
