import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  IMAGE_PROVIDER_CAPABILITIES,
  TRIAL_CREDIT_CATALOG,
  WorkspaceError,
  quoteCredits,
  type CommerceTask,
  type CreditItem,
  type CommercePlan,
  type CommerceGateway,
} from '@zimage/domain';
import { createTestGateway } from './workspace-test-fixtures';
import * as credit from '@/features/credits/CreditsProvider';
import * as files from '@/gateways/reference-upload-file';
import * as details from '@/features/commerce/workbench/garment-detail';
import * as sizing from '@/features/commerce/workbench/sizing';
import { defaultPackageClient } from '@/gateways/commerce-package-gateway';
import { Editor } from '@/features/commerce/workbench/Editor';
import { NewDraft } from '@/features/commerce/workbench/NewDraft';
import { initialDraft, refPhoto, type Form } from '@/features/commerce/workbench/draft';
import { saveFile } from '@/features/commerce/workbench/sizing';
import { savedDrafts, readRecovery, writeRecovery, persistForm } from '@/features/commerce/workbench/storage';
import { readPending, submissionStorageKey } from '@/features/commerce/commerce-submission';

const id = () => crypto.randomUUID();
const settings = {
  provider: 'openai',
  model: 'gpt-image-2.6-flare',
  resolution: '1K' as const,
  aspectRatio: '1:1' as const,
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const set = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const file = (name: string) => new File(['photo'], name, { type: 'image/png' });
function props(tool: Form['tool'] = 'product-set', availableMinor = 5000) {
  const initial = initialDraft(tool, settings);
  const gateway: CommerceGateway = createTestGateway().commerce;
  const owner = id();
  const quote = vi.fn((items: CreditItem[]) => {
    const { totalMinor, version } = quoteCredits(TRIAL_CREDIT_CATALOG, items);
    return { totalMinor, version };
  });
  const refresh = vi.fn();
  vi.spyOn(credit, 'useCredits').mockReturnValue({
    present: true,
    wallet: { availableMinor, frozenMinor: 0, spentMinor: 0 },
    catalog: TRIAL_CREDIT_CATALOG,
    confirm: quote,
    refresh,
    remember: vi.fn(),
    recalled: vi.fn(),
  });
  gateway.referenceUrl = vi.fn(async () => ({ url: 'https://test.invalid/preview', expired: false }));
  const ensureSession = vi.fn(async () => id()),
    navigate = vi.fn();
  const create = vi.spyOn(gateway, 'create'),
    submit = vi.spyOn(gateway, 'submit'),
    get = vi.spyOn(gateway, 'get');
  const upload = vi.spyOn(gateway, 'upload').mockImplementation(async () => id());
  function ready() {
    initial.sessionId = id();
    initial.photos = [refPhoto(id(), tool === 'clone' ? 'style' : 'product')];
  }
  const task = (plan: CommercePlan): CommerceTask => ({
    ...plan,
    id: id(),
    sessionId: initial.sessionId!,
    revision: 1,
    archived: false,
    createdAt: '',
    updatedAt: '',
    runs: [],
    selections: [],
    slotHashes: {},
  });
  return {
    data: { initial, owner, gateway, ensureSession, navigate, onNew: vi.fn() },
    initial,
    ready,
    create,
    get,
    submit,
    upload,
    quote,
    refresh,
    task,
  };
}
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.spyOn(defaultPackageClient, 'available').mockResolvedValue(true);
  vi.spyOn(files, 'normalizeReferenceUploadFile').mockImplementation(async (f) => f);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describe('V2.1 editor', () => {
  it('waits for access on a restored draft and explains exactly what the wallet shortage covers', async () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog', 0);
    ready();
    initial.retouchMode = 'first';
    initial.photos[0]!.garmentView = 'front';
    initial.apparel.productName = '夹克';
    initial.apparel.selected = ['hero', 'angles'];
    let enable!: () => void;
    data.gateway.retouchAccess = () =>
      new Promise((resolve) => {
        enable = () => resolve({ enabled: true, submit: true });
      });
    render(<Editor {...data} />);
    expect(screen.getByText(/正在核对美化权限/)).toBeVisible();
    expect(screen.queryByText(/已暂停/)).toBeNull();
    expect(button('确认美化 1 张')).toBeDisabled();
    await act(async () => enable());
    const alert = (await screen.findByText('积分不足')).closest('[role="alert"]')!;
    // Narrow layouts hide the optional <small> line.
    const cost = () => screen.getByRole('alert').querySelector('span');
    expect(cost()).toHaveTextContent('本次仅美化 1 张，余图另行确认');
    fireEvent.click(screen.getByRole('radio', { name: /单独美化/ }));
    expect(cost()).toHaveTextContent('本次仅美化 1 张，整套另行确认');
    expect(alert).not.toHaveTextContent('2 张 AI 图');
    fireEvent.click(screen.getByRole('radio', { name: /直接用原片/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('2 张 AI 图');
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('estimates both stages while buying just one approved garment proof', async () => {
    const { data, ready, initial, submit, create, task, quote: confirm } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'front';
    initial.apparel.productName = '真皮夹克';
    initial.apparel.selected = ['hero', 'angles', 'outfit'];
    data.gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    create.mockImplementation(async (input) => task(input.plan));
    render(<Editor {...data} />);
    fireEvent.click(await screen.findByRole('radio', { name: /美化首图/ }));
    expect(screen.getByText(/首图计入.*3 张/)).toBeInTheDocument();
    expect(screen.queryByText(/沿用 2 张/)).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    click('确认美化 1 张');
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0]![0]).toHaveLength(1);
    expect(create.mock.calls[0]![0].plan.slots).toHaveLength(1);
    expect(create.mock.calls[0]![0].plan.retouch?.goal.slots).toHaveLength(3);
    expect(submit.mock.calls[0]![1]).toMatchObject({
      recreate: false,
      retouch: { stage: 'preview' },
    });
  });
  it.each(['worn', 'auto'] as const)(
    'reviews ambiguous %s inputs before buying and binds the check to the current view',
    async (view) => {
      const { data, ready, initial, submit, create, quote: confirm } = props('apparel-catalog');
      ready();
      initial.photos[0]!.garmentView = view;
      initial.apparel.productName = '上衣';
      initial.apparel.selected = ['hero'];
      data.gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
      render(<Editor {...data} />);
      fireEvent.click(await screen.findByRole('radio', { name: /美化首图/ }));
      const evidence = () => screen.getByRole('checkbox', { name: /已核对可见面/ });
      expect(screen.getByText(/独立配饰/)).toHaveTextContent(/侧面/);
      expect(evidence()).not.toBeChecked();
      expect(button('确认美化 1 张')).toBeDisabled();
      fireEvent.click(evidence());
      expect(button('确认美化 1 张')).toBeEnabled();
      set('第 1 张服装照片的视图', view === 'auto' ? 'worn' : 'auto');
      expect(evidence()).not.toBeChecked();
      expect(button('确认美化 1 张')).toBeDisabled();
      set('第 1 张服装照片的视图', 'back');
      // Switching to the back of a worn item does not make it a clean product photo.
      if (view === 'auto') {
        expect(evidence()).not.toBeChecked();
        expect(button('确认美化 1 张')).toBeDisabled();
        fireEvent.click(screen.getByRole('checkbox', { name: '第 1 张是穿搭照' }));
      }
      set('第 1 张的印花与结构', 'print');
      expect(evidence()).not.toBeChecked();
      fireEvent.click(evidence());
      expect(button('确认美化 1 张')).toBeEnabled();
      set('第 1 张的印花与结构', '');
      expect(screen.queryByRole('checkbox', { name: /已核对可见面/ })).toBeNull();
      expect(button('确认美化 1 张')).toBeEnabled();
      set('第 1 张服装照片的视图', view);
      expect(evidence()).not.toBeChecked();
      fireEvent.click(screen.getByRole('radio', { name: /直接用原片/ }));
      expect(screen.queryByRole('checkbox', { name: /已核对可见面/ })).toBeNull();
      expect(button('确认生成 1 张 AI 图')).toBeEnabled();
      expect(confirm).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it('asks again after re-entering an on-body proof and submits only the confirmed preview', async () => {
    const { data, ready, initial, submit, create, task } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'worn';
    initial.apparel.productName = '有袖上衣';
    initial.apparel.selected = ['hero', 'angles'];
    data.gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    create.mockImplementation(async (input) => task(input.plan));
    render(<Editor {...data} />);
    fireEvent.click(await screen.findByRole('radio', { name: /美化首图/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /已核对可见面/ }));
    fireEvent.click(screen.getByRole('radio', { name: /单独美化/ }));
    expect(screen.getByRole('checkbox', { name: /已核对可见面/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /美化首图/ }));
    expect(button('确认美化 1 张')).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /已核对可见面/ }));
    click('确认美化 1 张');
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0].plan.retouch?.stage).toBe('preview');
    expect(create.mock.calls[0]![0].plan.slots).toHaveLength(1);
  });
  it('requires explicit confirmation for a second garment and removes it on changes', async () => {
    const { data, ready, initial, submit } = props('apparel-catalog');
    ready();
    initial.photos.push(refPhoto(id(), 'product', 1));
    initial.apparel.productName = '夹克';
    initial.apparel.selected = ['hero'];
    data.gateway.retouchAccess = vi.fn().mockResolvedValue({ enabled: true, submit: true });
    render(<Editor {...data} />);
    fireEvent.click(await screen.findByRole('radio', { name: /美化首图/ }));
    expect(button('确认美化 1 张')).toBeDisabled();
    const groupConfirm = screen.getByRole('checkbox', { name: /同款同色/ });
    expect(groupConfirm).toHaveAccessibleName(/配饰与遮挡/);
    fireEvent.click(groupConfirm);
    expect(button('确认美化 1 张')).toBeEnabled();
    click(/选择第 2 张服装照片/);
    set('第 2 张服装照片的视图', 'back');
    expect(button('确认美化 1 张')).toBeDisabled();
    const group = screen.getByLabelText('第 2 张的款色分组');
    fireEvent.change(group, { target: { value: initial.photos[1]!.key } });
    expect(button('拆分为 2 份草稿')).toBeEnabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('keeps the hem warning on worn fronts and removes it for an unworn full front', () => {
    const { data, ready, initial, submit } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'worn';
    initial.apparel.productName = '三层吊带连衣裙';
    initial.apparel.selected = ['hero', 'angles'];
    render(<Editor {...data} />);
    expect(screen.getAllByText(/核对开衩、拖尾时/)).toHaveLength(1);
    set('第 1 张服装照片的视图', 'front');
    const worn = screen.getByRole('checkbox', { name: '第 1 张是穿搭照' });
    expect(worn).toBeChecked();
    expect(screen.getAllByText(/核对开衩、拖尾时/)).toHaveLength(1);
    fireEvent.click(worn);
    expect(screen.queryByText(/核对开衩、拖尾时/)).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });
  it('uses the linked garment for each module instead of showing the sample shirt for uploaded trousers', async () => {
    const { data, ready, initial, submit } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'detail';
    initial.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'side' });
    initial.apparel.garment = 'bottom';
    render(<Editor {...data} />);
    expect(document.querySelector('img[src*="apparel-v2/main-1"]')).toBeNull();
    click('查看整套首屏的参考图 2');
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('img', { name: '图 2 · 侧面' })).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    click('查看面料与工艺微距的参考图 1');
    expect(
      await within(await screen.findByRole('dialog')).findByRole('img', { name: '图 1 · 局部细节' }),
    ).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('marks and clears a detail on the selected image and has no additional upload or charge', async () => {
    const { data, ready, upload, submit } = props('apparel-catalog');
    ready();
    render(<Editor {...data} />);
    click('框选微距位置');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/只影响面料与工艺微距/)).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/宽度/), { target: { value: '24' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '仅标位置' }));
    expect(await screen.findByText(/已框选.*左侧/)).toBeVisible();
    expect(screen.getByText(/已框选图/)).toHaveTextContent(/仅标位置，可能拍到框外/);
    expect(screen.getByRole('button', { name: '查看面料与工艺微距的参考图 1' })).toBeVisible();
    expect(screen.getByText('微距 · 仅标位置 · 图 1')).toBeVisible();
    click('调整微距选区');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '使用整张' }));
    expect(await screen.findByRole('button', { name: '框选微距位置' })).toBeEnabled();
    expect(upload).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  async function seeRegion(action: string) {
    if (!vi.isMockFunction(HTMLCanvasElement.prototype.getContext))
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    click(action);
    const dialog = await screen.findByRole('dialog');
    const img = await within(dialog).findByRole('img', { name: '选区原图' });
    Object.defineProperties(img, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1500 } });
    fireEvent.load(img);
    return within(dialog);
  }
  it('previews the measured selection and lets the user fit, undo and nudge without creating an order', async () => {
    const { data, ready, upload, submit, create } = props('apparel-catalog');
    ready();
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: draw,
    } as unknown as CanvasRenderingContext2D);
    const collect = vi.spyOn(details, 'garmentDetail');
    render(<Editor {...data} />);
    const region = await seeRegion('框选微距位置');
    const original = region.getByRole('img', { name: '选区原图' });
    expect(region.getByRole('img', { name: '实拍选区预览' })).toBeVisible();
    expect(draw).toHaveBeenLastCalledWith(
      original,
      150,
      225,
      700,
      1050,
      0,
      0,
      expect.any(Number),
      expect.any(Number),
    );
    const move = region.getByRole('button', { name: '移框' });
    fireEvent.click(move);
    expect(move).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(move, { key: 'ArrowRight' });
    fireEvent.keyDown(move, { key: 'ArrowUp', shiftKey: true });
    expect(draw).toHaveBeenLastCalledWith(
      original,
      151,
      215,
      700,
      1050,
      0,
      0,
      expect.any(Number),
      expect.any(Number),
    );
    fireEvent.click(region.getByRole('button', { name: '扩至 3:4' }));
    expect(region.getByText(/789 × 1052/)).toBeVisible();
    expect(draw).toHaveBeenLastCalledWith(
      original,
      107,
      214,
      789,
      1052,
      0,
      0,
      expect.any(Number),
      expect.any(Number),
    );
    fireEvent.click(region.getByRole('button', { name: '撤销扩框' }));
    expect(region.getByText(/700 × 1050/)).toBeVisible();
    expect(draw).toHaveBeenLastCalledWith(
      original,
      151,
      215,
      700,
      1050,
      0,
      0,
      expect.any(Number),
      expect.any(Number),
    );
    expect(collect).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it('keeps a real detail download local and adds a bound reference only by explicit request', async () => {
    const { data, ready, upload, submit, create, initial } = props('apparel-catalog');
    ready();
    const copy = new File(['pixels'], '实拍局部.png', { type: 'image/png' });
    const read = vi.spyOn(details, 'garmentDetail').mockResolvedValue(copy);
    const save = vi.spyOn(sizing, 'saveFile').mockImplementation(() => {});
    render(<Editor {...data} />);
    const dialog = await seeRegion('框选微距位置');
    fireEvent.click(dialog.getByRole('button', { name: '下载实拍局部' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(copy, expect.stringMatching(/\.png$/)));
    expect(upload).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText(/宽度/), { target: { value: '26' } });
    fireEvent.click(dialog.getByRole('button', { name: '添加局部并定位微距' }));
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    expect(read).toHaveBeenLastCalledWith(
      data.gateway,
      initial.photos[0]!.id,
      expect.objectContaining({ w: 0.26 }),
    );
    await screen.findByText(/已框选.*左侧/);
    expect(await screen.findByText(/已附选区实拍.*微距只参考该局部/)).toBeVisible();
    expect(screen.queryByText(/可能拍到框外/)).toBeNull();
    expect(screen.getByText('微距 · 图 2 局部，取自图 1')).toBeVisible();
    click('查看面料与工艺微距的参考图 2');
    const evidence = within(await screen.findByRole('dialog'));
    expect(await evidence.findByRole('img', { name: '图 2 · 实拍局部，取自图 1' })).toBeVisible();
    fireEvent.click(evidence.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    click(/选择第 2 张服装照片/);
    expect(screen.getByLabelText('第 2 张服装照片的视图')).toBeDisabled();
    expect(screen.getByText(/实拍局部，取自图 1，随原图一起移除/)).toBeVisible();
    click(/选择第 1 张服装照片/);
    const again = await seeRegion('调整微距选区');
    expect(again.getByRole('button', { name: '添加局部并定位微距' })).toBeDisabled();
    expect(again.getByText(/已添加这个局部/)).toBeVisible();
    expect(again.getByRole('button', { name: '使用已附局部' })).toBeEnabled();
    fireEvent.change(again.getByLabelText(/宽度/), { target: { value: '32' } });
    fireEvent.click(again.getByRole('button', { name: '仅标位置' }));
    expect(await screen.findByText(/可能拍到框外/)).toBeVisible();
    expect(screen.queryByText(/已附选区实拍/)).toBeNull();
    expect(screen.getByRole('button', { name: '查看面料与工艺微距的参考图 1' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '查看面料与工艺微距的参考图 2' })).toBeNull();
    expect(upload).toHaveBeenCalledOnce();
  });
  it('adds other garment evidence without replacing the macro or creating an order', async () => {
    const { initial, data, ready, upload, create, submit } = props('apparel-catalog');
    ready();
    const area = { id: initial.photos[0]!.id!, box: { x: 0.32, y: 0.14, w: 0.28, h: 0.22 } };
    initial.apparel.selected = ['outfit', 'fabric'];
    initial.apparel.productName = '格纹大衣';
    initial.photos[0]!.garmentView = 'worn';
    initial.description = '去掉围巾';
    initial.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'detail', extract: area });
    initial.apparel.fabricFocus = area;
    vi.spyOn(details, 'garmentDetail').mockResolvedValue(file('外套扣位.png'));
    render(<Editor {...data} />);
    const dialog = await seeRegion('调整微距选区');
    expect(dialog.queryByRole('button', { name: '仅补充参考' })).toBeNull();
    fireEvent.change(dialog.getByLabelText(/宽度/), { target: { value: '17' } });
    fireEvent.click(dialog.getByRole('button', { name: '仅补充参考' }));
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    expect(await screen.findByRole('button', { name: /选择第 3 张服装照片/ })).toBeVisible();
    expect(await screen.findByText('微距 · 图 2 局部，取自图 1')).toBeVisible();
    expect(screen.getByText(/已框选图/)).toHaveTextContent('微距只参考该局部');
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('only offers a separate upload when useful and distinct from the current macro', async () => {
    const { initial, data, ready, upload } = props('apparel-catalog');
    ready();
    initial.apparel.fabricFocus = { id: initial.photos[0]!.id!, box: { x: 0.21, y: 0.21, w: 0.18, h: 0.32 } };
    render(<Editor {...data} />);
    const dialog = await seeRegion('调整微距选区');
    expect(dialog.queryByRole('button', { name: '仅补充参考' })).toBeNull();
    fireEvent.change(dialog.getByLabelText(/高度/), { target: { value: '25' } });
    expect(dialog.getByRole('button', { name: '仅补充参考' })).toBeEnabled();
    expect(upload).not.toHaveBeenCalled();
  });
  it('keeps a macro-only editor free of unrelated reference choices', async () => {
    const { initial, data, ready, upload } = props('apparel-catalog');
    ready();
    initial.apparel.selected = ['fabric'];
    render(<Editor {...data} />);
    const dialog = await seeRegion('框选微距位置');
    expect(dialog.queryByRole('button', { name: '仅补充参考' })).toBeNull();
    expect(dialog.getByRole('button', { name: '添加局部并定位微距' })).toBeEnabled();
    expect(upload).not.toHaveBeenCalled();
  });
  it('can add a detail without requesting a macro but never from a closed dialog or replaced source', async () => {
    const { initial, data, ready, upload, submit } = props('apparel-catalog');
    ready();
    initial.apparel.selected = ['hero', 'angles'];
    let release!: (file: File) => void;
    const read = vi.spyOn(details, 'garmentDetail').mockImplementation(
      () =>
        new Promise<File>((r) => {
          release = r;
        }),
    );
    render(<Editor {...data} />);
    const dialog = await seeRegion('补充实拍细节');
    fireEvent.click(dialog.getByRole('button', { name: '添加为局部参考' }));
    expect(read).toHaveBeenCalledOnce();
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      release(file('detail.png'));
      await Promise.resolve();
    });
    expect(upload).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('shares ten references with logos while still allowing local evidence downloads', async () => {
    const { initial, data, ready, upload } = props('apparel-catalog');
    ready();
    initial.photos.push(
      ...Array.from({ length: 8 }, () => refPhoto(id(), 'product')),
      refPhoto(id(), 'logo'),
    );
    render(<Editor {...data} />);
    const dialog = await seeRegion('框选微距位置');
    expect(dialog.getByRole('button', { name: '添加局部并定位微距' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: '下载实拍局部' })).toBeEnabled();
    expect(dialog.getByText(/已满/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: '仅补充参考' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: '仅标位置' }));
    expect(await screen.findByText(/已框选图/)).toHaveTextContent(/可能拍到框外/);
    expect(screen.getByText(/已框选图/)).not.toHaveTextContent(/添加局部/);
    expect(upload).not.toHaveBeenCalled();
  });
  it('allows a user to retry a rejected garment photo without replacing other images or submitting a plan', async () => {
    const { data, ready, upload, create, submit } = props('apparel-catalog');
    ready();
    upload.mockRejectedValueOnce(new Error('参考图元数据保存失败，请稍后重试。')).mockResolvedValueOnce(id());
    render(<Editor {...data} />);
    const input = document.querySelector('[data-upload="product"] input[type=file]')!;
    fireEvent.change(input, { target: { files: [file('夹克.png')] } });
    click(await screen.findByRole('button', { name: /第 2 张上传失败/ }).then((b) => b.textContent!));
    fireEvent.click(await screen.findByRole('button', { name: '重试这张' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('explains visible clothing under removed accessories before the order', async () => {
    const { data, initial, ready, submit } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'worn';
    initial.apparel.productName = '格纹大衣';
    initial.description = '去掉围巾和包';
    render(<Editor {...data} />);
    expect(await screen.findByText(/会分开处理.*围巾.*包.*请补/)).toBeVisible();
    expect(screen.getByText(/避开围巾或披肩的边缘/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('shows the rail before charging and warns about requesting the same hanger view twice', async () => {
    const { data, ready, initial, submit } = props('apparel-catalog');
    ready();
    initial.photos[0]!.garmentView = 'side';
    initial.apparel.garment = 'bottom';
    render(<Editor {...data} />);
    expect(await screen.findByText(/侧面挂拍.*垂坠/)).toBeVisible();
    expect(screen.queryByText(/两张都/)).toBeNull();
    set('首屏展示方式', 'hanger');
    expect(await screen.findByText(/两张都.*挂拍/)).toBeVisible();
    set('首屏展示方式', 'flat');
    await waitFor(() => expect(screen.queryByText(/两张都.*挂拍/)).toBeNull());
    expect(submit).not.toHaveBeenCalled();
  });
  it('does not offer front-panel marks on bottoms and lets a user clear an earlier mark', () => {
    const { data, ready, initial, submit } = props('apparel-catalog');
    ready();
    initial.apparel.garment = 'bottom';
    Object.assign(initial.photos[0]!, { garmentView: 'front', onBody: true });
    render(<Editor {...data} />);
    const row = '第 1 张的单排明扣';
    expect(screen.queryByLabelText(row)).toBeNull();
    set('服装品类', 'top');
    set(row, 'left:5');
    set('服装品类', 'bottom');
    expect(screen.getByLabelText(row)).toHaveValue('left:5');
    set(row, '');
    expect(screen.queryByLabelText(row)).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('marks a complete single row and visible flaps without changing sleeves or charging', () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '短外套';
    initial.retouchMode = 'first';
    initial.apparel.selected = ['hero', 'outfit'];
    Object.assign(initial.photos[0]!, { garmentView: 'front', onBody: true, detailState: 'print' });
    render(<Editor {...data} />);
    const row = '第 1 张的单排明扣';
    expect(screen.getByLabelText(row)).toHaveValue('');
    set('第 1 张的画面右袖', 'inner');
    set(row, 'left:5');
    set('第 1 张的胸前袋盖', 'left');
    set('第 1 张的腰间袋盖', 'both');
    expect(screen.getByLabelText(row)).toHaveValue('left:5');
    set(row, 'right:3');
    expect(screen.getByLabelText(row)).toHaveValue('right:3');
    set(row, '');
    expect(screen.getByLabelText('第 1 张的画面右袖')).toHaveValue('inner');
    expect(screen.getByLabelText('第 1 张的腰间袋盖')).toHaveValue('both');
    set('第 1 张服装照片的视图', 'back');
    expect(screen.queryByLabelText(row)).toBeNull();
    set('第 1 张服装照片的视图', 'front');
    expect(screen.getByLabelText('第 1 张的腰间袋盖')).toHaveValue('');
    for (const fn of [create, submit]) expect(fn).not.toHaveBeenCalled();
  });
  it('offers the original opening and cuffs on a new worn jacket without requiring an earlier print assertion', () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '菱纹短外套';
    initial.retouchMode = 'first';
    initial.apparel.selected = ['hero', 'outfit'];
    Object.assign(initial.photos[0]!, { garmentView: 'front', onBody: true });
    render(<Editor {...data} />);
    const panel = () => screen.getByText('穿搭细节').closest('details')!;
    const marks = '第 1 张的印花与结构';
    expect(panel().open).toBe(true);
    expect(screen.getByLabelText(marks)).toHaveValue('');
    expect(screen.getByText(/门襟扣与袋扣分开数/)).toBeVisible();
    set(marks, 'print');
    expect(panel().open).toBe(true);
    expect(screen.getByText(/沿每只袖子看/)).toBeVisible();
    expect(screen.getByLabelText('第 1 张的前襟')).toHaveValue('');
    expect(screen.getByLabelText('第 1 张的画面右袖')).toHaveValue('');
    set('第 1 张的画面左袖', 'outer');
    expect(panel().open).toBe(true);
    fireEvent.click(panel().querySelector('summary')!);
    set(marks, 'complete');
    set(marks, 'print');
    expect(panel().open).toBe(false);
    set('第 1 张服装照片的视图', 'side-front');
    expect(panel().open).toBe(false);
    expect(screen.queryByText(/沿每只袖子看/)).toBeNull();
    set('第 1 张服装照片的视图', 'front');
    expect(panel().open).toBe(true);
    expect(screen.getByLabelText('第 1 张的画面左袖')).toHaveValue('');
    for (const fn of [create, submit]) expect(fn).not.toHaveBeenCalled();
  });
  it.each(['reference', 'dress', 'partial-print', 'missing', 'supplement', 'short', 'off-body'] as const)(
    'does not open the jacket prompts for %s',
    (variant) => {
      const { data, ready, initial } = props('apparel-catalog');
      ready();
      initial.apparel.productName = variant === 'dress' ? '连衣裙' : variant === 'short' ? '短袖夹克' : '短外套';
      initial.retouchMode = variant === 'reference' ? 'reference' : 'first';
      initial.apparel.selected = ['hero'];
      Object.assign(initial.photos[0]!, {
        garmentView: 'front',
        onBody: variant !== 'off-body',
        detailState: variant === 'partial-print' || variant === 'missing' ? variant : variant === 'short' || variant === 'off-body' ? undefined : 'print',
      });
      if (variant === 'supplement')
        initial.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'back' });
      render(<Editor {...data} />);
      if (variant === 'off-body') expect(screen.queryByText('穿搭细节')).toBeNull();
      else expect(screen.getByText('穿搭细节').closest('details')!.open).toBe(false);
    },
  );
  it('only confirms two concealed arms on request, preserving contrary choices and visible-cuff states', () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '印花夹克';
    initial.retouchMode = 'first';
    initial.apparel.selected = ['hero', 'outfit'];
    Object.assign(initial.photos[0]!, { garmentView: 'back', onBody: true, detailState: 'print' });
    render(<Editor {...data} />);
    const confirm = () => screen.queryByRole('button', { name: '确认两侧都只见弯肘' });
    const left = '第 1 张的画面左袖',
      right = '第 1 张的画面右袖';
    expect(screen.getByLabelText(left)).toHaveValue('');
    expect(confirm()).toBeVisible();
    set(left, 'straight');
    expect(confirm()).toBeNull();
    set(left, '');
    fireEvent.click(confirm()!);
    for (const label of [left, right]) expect(screen.getByLabelText(label)).toHaveValue('tucked');
    expect(confirm()).toBeNull();
    fireEvent.click(screen.getByText('清除穿搭细节'));
    set('第 1 张的印花与结构', 'clear');
    expect(confirm()).toBeNull();
    set('第 1 张的印花与结构', 'missing');
    expect(confirm()).toBeNull();
    for (const fn of [create, submit]) expect(fn).not.toHaveBeenCalled();
  });
  it('offers rear sleeve evidence once, without treating an off-camera cuff as a visible one', () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '绣字夹克';
    initial.retouchMode = 'first';
    initial.apparel.selected = ['hero', 'outfit'];
    Object.assign(initial.photos[0]!, { garmentView: 'back', onBody: true, detailState: 'complete' });
    render(<Editor {...data} />);
    const panel = () => screen.getByText('穿搭细节').closest('details')!;
    expect(panel().open).toBe(false);
    const marks = '第 1 张的印花与结构';
    set(marks, 'print');
    expect(panel().open).toBe(true);
    expect(screen.getByText(/看不到袖口/)).toBeVisible();
    expect(screen.queryByText(/袖口或下摆没拍全/)).toBeNull();
    expect(screen.getByLabelText('第 1 张的画面左袖')).toHaveValue('');
    set('第 1 张的画面右袖', 'tucked');
    expect(screen.getByLabelText('第 1 张的画面左袖')).toHaveValue('');
    fireEvent.click(screen.getByText('清除穿搭细节'));
    fireEvent.click(panel().querySelector('summary')!);
    set(marks, 'complete');
    set(marks, 'print');
    expect(panel().open).toBe(false);
    for (const fn of [create, submit]) expect(fn).not.toHaveBeenCalled();
  });
  it('surfaces explicit view degradation in ApparelEditor when front/back direction is missing', () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '菱纹短外套';
    initial.apparel.selected = ['hero', 'angles'];
    initial.photos[0]!.garmentView = 'worn';
    render(<Editor {...data} />);
    expect(screen.getByText(/缺少明确的前后方向标注，已降级为仅按实拍可见面取景/)).toBeVisible();
    for (const fn of [create, submit]) expect(fn).not.toHaveBeenCalled();
  });
  it.each(['短袖上衣', '直筒长裤', '吊带连衣裙'])('keeps the rear arm prompt closed for %s', (name) => {
    const { data, ready, initial } = props('apparel-catalog');
    ready();
    initial.apparel.productName = name;
    initial.retouchMode = 'first';
    initial.apparel.selected = ['hero'];
    Object.assign(initial.photos[0]!, { garmentView: 'back', onBody: true, detailState: 'print' });
    render(<Editor {...data} />);
    expect(screen.queryByText(/看不到袖口/)).toBeNull();
    expect(screen.getByText('穿搭细节').closest('details')!.open).toBe(false);
  });
  it('binds worn details to one screen side and clears them when the source view changes', async () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '短外套';
    initial.apparel.selected = ['hero'];
    initial.photos[0]!.garmentView = 'front';
    render(<Editor {...data} />);
    const view = '第 1 张服装照片的视图';
    const wear = screen.getByLabelText('第 1 张是穿搭照');
    const panel = () => screen.getByText('穿搭细节').closest('details')!;
    const open = () => {
      if (!panel().open) fireEvent.click(panel().querySelector('summary')!);
    };
    expect(screen.queryByText('穿搭细节')).toBeNull();
    fireEvent.click(wear);
    expect(panel().open).toBe(false);
    expect(panel().querySelector('summary')).toHaveTextContent('前襟 · 袖口 · 提裙');
    open();
    set('第 1 张的前襟', 'open');
    set('第 1 张的画面左袖', 'outer');
    set('第 1 张的画面右袖', 'inner');
    expect(panel().querySelector('summary')).toHaveTextContent('已标 3 项');
    fireEvent(window, new Event('pagehide'));
    expect(savedDrafts(data.owner)[0]?.draft.photos[0]?.wornDetails).toEqual({
      placket: 'open',
      leftCuff: 'outer',
      rightCuff: 'inner',
    });
    set(view, 'back');
    open();
    expect(screen.queryByLabelText('第 1 张的前襟')).toBeNull();
    expect(screen.getByLabelText('第 1 张的画面左袖')).toHaveValue('');
    set('第 1 张的画面右袖', 'tucked');
    expect(screen.getByRole('option', { name: '关键结构完整可见' })).toBeDisabled();
    click('清除穿搭细节');
    expect(screen.getByRole('option', { name: '关键结构完整可见' })).toBeEnabled();
    set(view, 'side-front');
    expect(panel().querySelector('summary')).toHaveTextContent('朝向 · 提裙');
    open();
    set('第 1 张的衣身朝向', 'left');
    fireEvent.click(wear);
    expect(screen.queryByText('穿搭细节')).toBeNull();
    fireEvent.click(wear);
    open();
    expect(screen.getByLabelText('第 1 张的衣身朝向')).toHaveValue('');
    for (const operation of [create, submit]) expect(operation).not.toHaveBeenCalled();
  });
  it('keeps a worn angle separate from uncertain print evidence and prevents paying for a missing motif', async () => {
    const { data, ready, initial, create, submit } = props('apparel-catalog');
    ready();
    initial.apparel.productName = '印花卫衣';
    initial.apparel.selected = ['hero'];
    initial.photos[0]!.garmentView = 'worn';
    render(<Editor {...data} />);
    const worn = () => screen.getByRole('checkbox', { name: '第 1 张是穿搭照' });
    const view = '第 1 张服装照片的视图';
    const coverage = '第 1 张的印花与结构';
    expect(worn()).toBeChecked();
    set(view, 'side-back');
    expect(worn()).toBeChecked();
    set(coverage, 'partial-print');
    expect((await screen.findAllByText(/印花被挡住或未拍全.*补拍/)).length).toBeGreaterThan(0);
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(worn());
    expect(screen.getByLabelText(view)).toHaveValue('side-back');
    expect(screen.getByLabelText(coverage)).toHaveValue('partial-print');
    fireEvent.click(worn());
    set(coverage, 'print');
    expect(screen.getByText(/此项仅确认印花/)).toBeVisible();
    set(coverage, 'complete');
    expect(screen.getByLabelText(coverage)).toHaveValue('complete');
    expect(screen.queryByText(/此项仅确认印花/)).toBeNull();
    expect(screen.queryByText(/印花被挡住或未拍全.*补拍/)).toBeNull();
    set(view, 'detail');
    expect(screen.queryByLabelText(coverage)).toBeNull();
    set(view, 'front');
    expect(screen.getByLabelText(coverage)).toHaveValue('');
    expect(submit).not.toHaveBeenCalled();
  });
  it('labels the visible side without carrying a direction to a front photo or charging', async () => {
    const { data, ready, create, submit } = props('apparel-catalog');
    ready();
    render(<Editor {...data} />);
    const view = '第 1 张服装照片的视图';
    set(view, 'side');
    expect(screen.getByLabelText(view)).toHaveAccessibleDescription(/前袋.*侧前方.*后袋.*侧后方/);
    expect(screen.getByText(/拿不准时保留/)).toBeVisible();
    set(view, 'side-back');
    expect(screen.queryByText(/拿不准时保留/)).toBeNull();
    expect(screen.getByLabelText(view)).toHaveValue('side-back');
    expect((await screen.findAllByText(/侧后方.*图 1/)).length).toBeGreaterThan(0);
    set(view, 'front');
    expect(screen.queryAllByText(/侧后方.*图 1/)).toHaveLength(0);
    set(view, 'side');
    expect(screen.getByLabelText(view)).toHaveValue('side');
    expect(screen.getByLabelText(view)).toHaveAccessibleDescription(/核对方向/);
    set(view, 'side-front');
    expect(screen.queryByText(/拿不准时保留/)).toBeNull();
    expect(screen.getByLabelText(view)).not.toHaveAttribute('aria-describedby');
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('previews the actual garment view, blocks unsupported views and does not carry a detail label to a replacement', async () => {
    const { data, ready, submit, create, upload } = props('apparel-catalog');
    ready();
    render(<Editor {...data} />);
    set('第 1 张服装照片的视图', 'detail');
    expect(await screen.findByText(/请补充.*全貌/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
    set('第 1 张服装照片的视图', 'front');
    set('首屏展示方式', 'flat');
    set('服装品类', 'top');
    expect(await screen.findByText(/平铺.*垂直俯拍/)).toBeVisible();
    expect(screen.getByText(/斜向.*垂坠/)).toBeVisible();
    set('第 1 张服装照片的视图', 'detail');
    click('更换商品原图 1');
    const file = document.querySelector('[data-upload="product"] input[type="file"]')!;
    fireEvent.change(file, { target: { files: [new File(['new'], 'front.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(await screen.findByLabelText('第 1 张服装照片的视图')).toHaveValue('auto');
    expect(screen.getByLabelText('首屏展示方式')).toHaveValue('flat');
    expect(create).not.toHaveBeenCalled();
  });
  it.each(['product-set', 'clone', 'detail', 'apparel-catalog'] as const)(
    'T15 offers an adjustment instead of an inert submit action for an underfunded %s plan',
    async (tool) => {
      const { data, initial, ready, submit, create } = props(tool, 61);
      ready();
      initial.description = '保持银色外观';
      render(<Editor {...data} />);
      expect(await screen.findByText('积分不足')).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent(/可用 0.61，还差/);
      expect(screen.queryByRole('button', { name: /^确认生成/ })).toBeNull();
      expect(screen.getByRole('link', { name: '积分明细' })).toHaveAttribute('href', '/account');
      click('调整方案');
      const focused = document.activeElement;
      expect(focused?.closest('fieldset')).toBeTruthy();
      expect(focused).toBeEnabled();
      expect(screen.getByDisplayValue('保持银色外观')).toBeInTheDocument();
      expect(create).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it('measures once before purchase and offers a manual path if sample inspection fails', async () => {
    const { data, initial, ready, submit, create } = props();
    ready();
    data.gateway.observeSample = vi.fn().mockRejectedValue(Error('offline'));
    render(<Editor {...data} />);
    expect(button('确认生成 5 张')).toBeDisabled();
    click(await screen.findByRole('button', { name: '改用手工策划' }).then((b) => b.textContent!));
    expect(button('确认生成 5 张')).toBeEnabled();
    expect(data.gateway.observeSample).toHaveBeenCalledOnce();
    expect(initial.description).toBe('');
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it('shows observed cues, changes one shot without affecting others and refreshes its quote', async () => {
    const { data, ready, submit } = props();
    ready();
    data.gateway.observeSample = vi.fn().mockResolvedValue({
      historyAvailable: true,
      recent: [2],
      profile: {
        version: 1,
        fingerprint: '2'.repeat(32),
        structure: 'f'.repeat(16),
        palette: ['030f6b'],
        light: 'low',
        tone: 'cool',
        ground: 'dark',
        contrast: 'high',
        clarity: 'usable',
        angle: 'left',
      },
    });
    render(<Editor {...data} />);
    expect(await screen.findByText(/样片观察.*冷色/)).toBeVisible();
    expect(button('确认生成 5 张')).toBeEnabled();
    expect(screen.getByRole('group', { name: '商品资料与出图要求' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '商品归属与分镜' })).toBeInTheDocument();
    const secondCard = button(/^编辑第2张/);
    expect(within(secondCard).queryByRole('img')).toBeNull();
    expect(secondCard).toHaveTextContent('夜色光影');
    expect(secondCard).toHaveAccessibleName('编辑第2张，配色与外观');
    expect(secondCard).toHaveAccessibleDescription(/夜色光影/);
    expect(screen.getByRole('img', { name: '样品摄影色板' })).toBeVisible();
    expect(screen.getByLabelText('策划方向')).toHaveTextContent('夜色');
    expect(screen.getByLabelText('策划方向')).not.toHaveTextContent('海岸日光');
    const originalHint = secondCard.textContent;
    const summary = screen.getByText(/查看 5 张分镜/);
    fireEvent.click(summary);
    const before = screen.getByTestId('shoot-2').textContent;
    const first = screen.getByTestId('shoot-1').textContent;
    click('换这张，第 2 张');
    expect(screen.getByTestId('shoot-2').textContent).not.toBe(before);
    expect(button(/^编辑第2张/).textContent).not.toBe(originalHint);
    expect(screen.getByTestId('shoot-1').textContent).toBe(first);
    expect(submit).not.toHaveBeenCalled();
  });
  it('summarizes effective locked shots before charging and explains when a scene cannot be freely varied', async () => {
    const { data, initial, ready, submit, create } = props();
    ready();
    Object.assign(initial.set, {
      mode: 'custom',
      source: 'custom',
      count: 4,
      prompt: '夜晚街道，深蓝与洋红边光，不要展台。',
    });
    render(<Editor {...data} />);
    expect(await screen.findByText(/本组取景.*完整近景.*环境远景.*局部特写.*俯视光影/)).toBeVisible();
    fireEvent.click(screen.getByText(/查看 4 张分镜/));
    const first = screen.getByTestId('shoot-1').textContent;
    const detail = screen.getByTestId('shoot-3').textContent;
    click('换这张，第 3 张');
    expect(screen.getByTestId('shoot-1').textContent).toBe(first);
    expect(screen.getByTestId('shoot-3').textContent).not.toBe(detail);
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it('warns about fixed composition instead of claiming a new style for the same background and size', async () => {
    const { data, initial, ready, submit } = props();
    ready();
    Object.assign(initial.set, {
      mode: 'custom',
      source: 'custom',
      count: 4,
      prompt: '固定构图，保持原机位，主体完整居中，黑色背景。',
    });
    render(<Editor {...data} />);
    expect(await screen.findByText(/机位或构图已限定.*减少张数/)).toBeVisible();
    expect(screen.queryByText(/本组取景.*局部特写/)).toBeNull();
    expect(screen.queryByRole('button', { name: '更换整组取景' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T15 lets users fix missing inputs first and restores confirmation when the quote fits', async () => {
    const { data, initial, submit, create } = props('product-set', 320);
    render(<Editor {...data} />);
    expect(button('确认生成 5 张')).toBeDisabled();
    expect(screen.queryByText('积分不足')).toBeNull();
    const picker = screen.getByLabelText('上传商品原图');
    fireEvent.change(picker, { target: { files: [file('silver.png')] } });
    await screen.findByText('积分不足');
    click('调整方案');
    expect(button('上架 5 张')).toHaveFocus();
    click('精简 3 张');
    expect(screen.queryByText('积分不足')).toBeNull();
    expect(button('确认生成 3 张')).toBeEnabled();
    expect(initial.tool).toBe('product-set');
    expect(button('更换silver.png')).toBeEnabled();
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T10 requests the missing A+ description without submitting and previews only the original product', async () => {
    const { data, ready, initial, submit, create } = props('detail');
    ready();
    initial.photos[0]!.sourceScene = 'product-main';
    initial.photos.push(refPhoto(id(), 'style'));
    render(<Editor {...data} />);
    expect(screen.getByText('来自套图自定义 · 1/6 张')).toBeVisible();
    const panel = screen.getByRole('heading', { name: '模块清单' }).closest('section')!;
    const photos = await within(panel).findAllByRole('img', { name: '商品原图 1' });
    expect(photos).toHaveLength(4);
    expect(within(panel).queryByRole('img', { name: '参考图 1' })).toBeNull();
    click('补充商品描述');
    expect(screen.getByLabelText('商品描述')).toHaveFocus();
    set('商品描述', '银色耳机');
    expect(button('确认生成 4 张')).toBeEnabled();
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('T09 shares ratios, descriptions and main photo, and restores separate per-mode text', async () => {
    const { data, initial } = props();
    render(<Editor {...data} routeMode="listing" />);
    const choose = (mode: string) =>
      fireEvent.click(
        within(screen.getByRole('group', { name: '出图方案' })).getByRole('button', { name: mode }),
      );
    click('补充描述');
    expect(screen.getByLabelText('商品描述')).toHaveFocus();
    set('商品描述', '银色耳机');
    click('3:4');
    fireEvent.change(screen.getByLabelText('上传商品原图'), {
      target: { files: [file('one.png'), file('two.png')] },
    });
    await waitFor(() => expect(screen.getByText('已上传 2 / 6 张')).toBeVisible());
    click('选择第 2 张商品原图 two.png');
    click('设为主图');
    // Two different files now need an explicit same-item decision.
    click('同款多角度，合为一件');
    click(/^编辑第1张/);
    set('本张要求', '正上方柔光');
    click('保存要求');
    choose('精简 3 张');
    expect(data.navigate).toHaveBeenCalledWith('/create/product-set?mode=compact', true);
    expect(screen.queryByText('正上方柔光')).toBeNull();
    choose('自定义');
    click('背景参考图');
    fireEvent.change(screen.getByLabelText('上传背景参考图'), {
      target: { files: [file('background.png')] },
    });
    await waitFor(() => expect(screen.getByText('已上传 1 / 1 张')).toBeVisible());
    click('4 张');
    expect(button('确认生成 4 张')).toBeEnabled();
    choose('上架 5 张');
    expect(screen.getByText('正上方柔光')).toBeVisible();
    expect(screen.getByLabelText('商品描述')).toHaveValue('银色耳机');
    expect(screen.queryByLabelText('上传背景参考图')).toBeNull();
    fireEvent(window, new Event('pagehide'));
    const form = savedDrafts(data.owner)[0]!.draft;
    expect(form.settings.aspectRatio).toBe('3:4');
    expect(form.id).toBe(initial.id);
    expect(form.photos.map((p) => p.name)).toEqual(['two.png', 'one.png', 'background.png']);
    expect(data.ensureSession).toHaveBeenCalledOnce();
  });
  it('waits for every sample before splitting, and offers a deliberate manual path on failure', async () => {
    const { data, ready, initial, create, submit } = props();
    ready();
    initial.photos.push(refPhoto(id(), 'product', 1));
    data.gateway.observeSample = vi.fn(async () => {
      throw Error('no profile');
    });
    render(<Editor {...data} />);
    const split = button('拆分为 2 份草稿');
    expect(split).toBeDisabled();
    await screen.findByText('部分图片观察失败，未调用付费模型。');
    expect(split).toBeDisabled();
    click('改用手工策划');
    expect(split).toBeEnabled();
    fireEvent.click(split);
    const saved = savedDrafts(data.owner);
    expect(saved).toHaveLength(2);
    expect(saved.every((s) => s.draft.manual)).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('scopes existing copy to one SKU, accepts an inactive failed background and blocks missing product uploads', () => {
    const { data, ready, initial, create, submit } = props();
    ready();
    const cup = initial.photos[0]!;
    const bottle = refPhoto(id(), 'product', 1);
    initial.photos.push(bottle, { key: id(), role: 'background', name: 'unused.png', error: '不可用' });
    initial.set.edits.listing = ['突出红色杯盖'];
    render(<Editor {...data} />);
    expect(button('拆分为 2 份草稿')).toBeDisabled();
    set('拍摄要求和指定文案的适用范围', cup.key);
    expect(button('拆分为 2 份草稿')).toBeEnabled();
    click('拆分为 2 份草稿');
    const drafts = savedDrafts(data.owner).map((s) => s.draft);
    expect(drafts).toHaveLength(2);
    expect(drafts.find((d) => d.photos[0]?.key === cup.key)?.set.edits.listing[0]).toBe('突出红色杯盖');
    expect(drafts.find((d) => d.photos[0]?.key === bottle.key)?.set.edits.listing).toEqual([]);
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('keeps an expired product visible but blocks splitting it even with a previous upload id', () => {
    const { data, ready, initial } = props();
    ready();
    initial.photos.push({ ...refPhoto(id(), 'product', 1), error: '请重新上传第二件' });
    render(<Editor {...data} />);
    expect(button('拆分为 2 份草稿')).toBeDisabled();
    expect(button(/第 2 张上传失败/)).toBeEnabled();
  });
  it('quotes each product and only saves independent drafts before any explicit confirmation', async () => {
    const { data, ready, initial, create, submit } = props();
    ready();
    initial.photos.push(refPhoto(id(), 'product', 1));
    initial.set.mode = 'compact';
    render(<Editor {...data} />);
    expect(await screen.findByText(/2 件商品 · 共 6 张/)).toBeVisible();
    click('拆分为 2 份草稿');
    const saved = savedDrafts(data.owner);
    expect(saved).toHaveLength(2);
    expect(saved.every((s) => s.draft.photos.length === 1 && s.draft.sessionId === initial.sessionId)).toBe(
      true,
    );
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(data.navigate).toHaveBeenCalledWith(expect.stringContaining('draft='), true);
  });
  it('T08 revises a custom scene without leaking the previous shot limits or hiding the free examples', async () => {
    const { data, ready, initial } = props();
    ready();
    initial.set.mode = 'custom';
    render(<Editor {...data} />);
    click('细节特写');
    expect(screen.getByRole('button', { name: '细节特写' })).toHaveAttribute('aria-pressed', 'true');
    click('柔光棚拍');
    click('4 张');
    expect(screen.getAllByText('示例')).toHaveLength(4);
    expect(screen.getByRole('heading', { name: '单张画面要求' })).toBeVisible();
    expect(within(screen.getByRole('group', { name: '构图示例' })).getAllByRole('img')).toHaveLength(4);
    click(/^编辑第4张/);
    set('本张要求', '保留左侧的商品标签');
    click('保存要求');
    click('1 张');
    expect(screen.queryByText('保留左侧的商品标签')).toBeNull();
    click('4 张');
    expect(screen.getByText('保留左侧的商品标签')).toBeVisible();
    click(/^编辑第4张/);
    click('恢复默认');
    click('保存要求');
    expect(screen.queryByText('保留左侧的商品标签')).toBeNull();
    fireEvent.click(
      within(screen.getByRole('group', { name: '场景来源' })).getByRole('button', { name: '自定义' }),
    );
    set('自定义场景要求', '雪松木桌面，浅灰背景');
    fireEvent(window, new Event('pagehide'));
    const form = savedDrafts(data.owner)[0]!.draft;
    expect(form.set).toMatchObject({
      mode: 'custom',
      source: 'custom',
      count: 4,
      prompt: '雪松木桌面，浅灰背景',
    });
    expect(form.description).toBe('');
    expect(button('确认生成 4 张')).toBeEnabled();
  });
  it('T16 T18 handles a rejected link, an imported reference and a replacement without carrying the old override', async () => {
    const { data, upload, submit } = props('clone');
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ message: '导入失败。' }, { status: 400 }))
      .mockResolvedValueOnce(
        new Response('pixels', {
          status: 200,
          headers: { 'content-type': 'image/webp', 'x-import-source': 'page' },
        }),
      );
    vi.stubGlobal('fetch', fetcher);
    render(<Editor {...data} />);
    click('高度复刻');
    fireEvent.change(screen.getByPlaceholderText('统一替换的主体、颜色或要保留的细节'), {
      target: { value: '使用暖色' },
    });
    fireEvent.click(screen.getByText(/导入商品链接 ·/));
    const source = 'https://test.invalid/products/1';
    set('公开 HTTPS 链接', source);
    click('导入一张');
    await screen.findByText(/导入失败。 已保留链接/);
    expect(screen.getByLabelText('公开 HTTPS 链接')).toHaveValue(source);
    click('导入一张');
    await screen.findByText('已从网页提取 1 张参考图。');
    await screen.findByRole('button', { name: '单独修改' });
    click('单独修改');
    expect(screen.getByLabelText('第1张单独要求')).toHaveValue('使用暖色');
    set('第1张单独要求', '阴天');
    click('更换网页提取图');
    fireEvent.change(screen.getByLabelText('上传复刻参考图'), { target: { files: [file('new.png')] } });
    await screen.findByRole('button', { name: '更换new.png' });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText('第1张单独要求')).toBeNull();
    expect(button('确认生成 1 张')).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled();
  });
  it('T16 keeps a selected upload through preview, right and left moves, and advances the main photo after deletion', async () => {
    const { data } = props();
    render(<Editor {...data} />);
    const picker = screen.getByLabelText('上传商品原图');
    fireEvent.dragOver(picker.parentElement!);
    fireEvent.drop(picker.parentElement!, {
      dataTransfer: { files: [file('a.png'), file('b.png'), file('c.png')] },
    });
    await screen.findByText('已上传 3 / 6 张');
    click('选择第 3 张商品原图 c.png');
    click('左移c.png');
    expect(button('选择第 2 张商品原图 c.png')).toHaveAttribute('aria-pressed', 'true');
    click('预览');
    const dialog = await screen.findByRole('dialog', { name: 'c.png' });
    expect(await within(dialog).findByRole('img', { name: 'c.png' })).toHaveAttribute(
      'src',
      'https://test.invalid/preview',
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    click('右移c.png');
    click('主图 选择第 1 张商品原图 a.png');
    click('删除a.png');
    fireEvent(window, new Event('pagehide'));
    expect(savedDrafts(data.owner)[0]!.draft.photos.map((item) => item.name)).toEqual(['b.png', 'c.png']);
  });
  it('T06 T20 applies custom columns, removes unused measurements and previews one free module in the chosen order', async () => {
    const { data, ready, submit, create } = props('apparel-catalog');
    ready();
    const image = new Blob(['p'], { type: 'image/png' });
    vi.spyOn(sizing, 'originalBlob').mockResolvedValue(image);
    const renderSize = vi.spyOn(sizing, 'renderSize').mockResolvedValue(image);
    const save = vi.spyOn(sizing, 'saveFile').mockImplementation(() => {});
    const release = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:size';
        static revokeObjectURL = release;
      },
    );
    render(<Editor {...data} />);
    for (const [placeholder, value] of [
      ['填写商品名', '短袖'],
      ['填写颜色', '浅米色'],
      ['填写商品款号', 'S21'],
      ['填写清洗和保养要求', '悬挂晾干'],
    ] as const)
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
    click('自定义列');
    click('添加列');
    set('第7列名称', '肩线');
    set('第7列单位', 'cm');
    click('完成编辑');
    click('添加尺码行');
    set('第1行肩线', '38');
    set('第1行尺码', 'M');
    click('添加尺码行');
    set('第2行尺码', 'L');
    click('删除第2行');
    click('自定义列');
    click('删除列肩线');
    click('完成编辑');
    expect(screen.queryByLabelText('第1行肩线')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '尺码与面料信息' }));
    click('上移尺码与面料信息');
    const modules = within(screen.getByRole('group', { name: '详情模块顺序' })).getAllByRole('checkbox');
    expect(modules[3]).toHaveAccessibleName('尺码与面料信息');
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!);
    set('本张要求', '保留刺绣');
    click('保存要求');
    fireEvent.click(screen.getAllByRole('button', { name: '预览' }).at(-1)!);
    const modal = await screen.findByRole('dialog', { name: '尺码信息图预览' });
    await within(modal).findByRole('img', { name: '尺码与面料信息' });
    expect(renderSize).toHaveBeenCalledWith(
      expect.objectContaining({
        productName: '短袖',
        care: '悬挂晾干',
        sku: 'S21',
        color: '浅米色',
        sizeRows: [{ [data.initial.apparel.sizeColumns[0]!.key]: 'M' }],
      }),
      image,
    );
    fireEvent.click(within(modal).getByRole('button', { name: '免费导出尺码信息图' }));
    expect(save).toHaveBeenCalledWith(image, '尺码与面料信息.png');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    expect(release).toHaveBeenCalledWith('blob:size');
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    fireEvent(window, new Event('pagehide'));
    expect(savedDrafts(data.owner)[0]!.draft.apparel.edits.hero).toBe('保留刺绣');
  });
  it('T15 changes a rejected quote without creating a second task or reusing the rejected request', async () => {
    const { data, ready, create, get, submit, quote, refresh, task } = props();
    ready();
    const saved = task((await import('@/features/commerce/workbench/plans')).buildPlan(data.initial));
    create.mockResolvedValue(saved);
    get.mockResolvedValue(saved);
    submit
      .mockRejectedValueOnce(
        new WorkspaceError({
          code: 'CONFLICT',
          apiCode: 'price_changed',
          message: '已改价',
          retryable: false,
        }),
      )
      .mockImplementationOnce(async (_, body) => ({
        ...saved,
        runs: [{ id: id(), revision: 1, createdAt: '', requestId: body.requestId, items: [] }],
      }));
    const view = render(<Editor {...data} />);
    click('确认生成 5 张');
    await screen.findByText(/原报价 5.00/);
    expect(refresh).toHaveBeenCalled();
    expect(readPending(submissionStorageKey(saved.id))).toBeUndefined();
    const credits = credit.useCredits();
    const catalog = {
      ...TRIAL_CREDIT_CATALOG,
      version: 'new',
      prices: TRIAL_CREDIT_CATALOG.prices.map((p) => ({ ...p, unitMinor: 120 })),
    };
    vi.mocked(credit.useCredits).mockReturnValue({ ...credits, catalog });
    quote.mockImplementation((items) => ({
      version: 'new',
      totalMinor: quoteCredits(catalog, items).totalMinor,
    }));
    view.rerender(<Editor {...data} />);
    expect(screen.getByText(/最新报价 6.00/)).toBeVisible();
    click('确认生成 5 张');
    await waitFor(() => expect(data.navigate).toHaveBeenCalled());
    expect(create).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![1]).toMatchObject({ billing: { version: 'new', totalMinor: 600 } });
    expect(submit.mock.calls[0]![1].requestId).not.toBe(submit.mock.calls[1]![1].requestId);
    expect(savedDrafts(data.owner)).toHaveLength(0);
  });
  it('T01 T02 writes an immutable receipt before dispatch and only opens the unresolved result after response loss', async () => {
    const { data, ready, create, submit, task } = props();
    ready();
    create.mockImplementation(async (input) => task(input.plan));
    submit.mockImplementation(async (taskId, input) => {
      expect(readPending(submissionStorageKey(taskId))?.requestId).toBe(input.requestId);
      throw Error('response missing');
    });
    render(<Editor {...data} />);
    click('确认生成 5 张');
    await waitFor(() => expect(data.navigate).toHaveBeenCalled());
    const [taskId, body] = submit.mock.calls[0]!;
    expect(data.navigate.mock.calls[0]![0]).toContain('task=' + taskId);
    expect(readPending(submissionStorageKey(taskId))?.requestId).toBe(body.requestId);
    expect(readRecovery(data.owner, data.initial.id).saved?.taskId).toBe(taskId);
    expect(submit).toHaveBeenCalledOnce();
  });
  it('T16 isolates a missing create response from a later paid confirmation', async () => {
    const { data, ready, create, submit, task } = props();
    ready();
    create
      .mockRejectedValueOnce(new Error('保存响应丢失'))
      .mockImplementationOnce(async (input) => task(input.plan));
    const view = render(<Editor {...data} />);
    click('确认生成 5 张');
    await screen.findByRole('button', { name: '恢复已保存的方案' });
    view.unmount();
    render(
      <NewDraft
        {...data}
        tool="product-set"
        capabilities={IMAGE_PROVIDER_CAPABILITIES}
        draftId={data.initial.id}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: '恢复已保存的方案' }));
    await screen.findByRole('button', { name: '确认生成 5 张' });
    expect(create.mock.calls[0]![0]).toEqual(create.mock.calls[1]![0]);
    expect(submit).not.toHaveBeenCalled();
  });
  it('T16 blocks new payments if a recovery record cannot be read, and preserves user text', async () => {
    const { data, ready, initial } = props();
    ready();
    initial.description = '浅色水杯';
    persistForm(data.owner, initial);
    writeRecovery(data.owner, initial.id, {
      saved: { taskId: id(), sessionId: initial.sessionId!, revision: 1 },
    });
    const record = Object.keys(sessionStorage).find((k) => k.includes('commerce-recovery'))!;
    sessionStorage.setItem(record, 'broken');
    render(<Editor {...data} />);
    await screen.findByText(/浏览器无法可靠保存/);
    expect(button('确认生成 5 张')).toBeDisabled();
    expect(screen.getByLabelText('商品描述')).toHaveValue('浅色水杯');
  });
  it('T16 keeps two uploads in flight, ignores removed responses, retries only the failed item', async () => {
    const { data, upload } = props();
    const complete: Array<(id: string) => void> = [];
    upload
      .mockImplementationOnce(() => new Promise((resolve) => complete.push(resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => complete.push(resolve)))
      .mockRejectedValueOnce(Error('上传中断'));
    render(<Editor {...data} />);
    fireEvent.change(screen.getByLabelText('上传商品原图'), {
      target: { files: ['a', 'b', 'c'].map((n) => file(n + '.png')) },
    });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    click('删除a.png');
    const discarded = id(),
      kept = id();
    await act(async () => {
      complete[0]!(discarded);
      complete[1]!(kept);
    });
    click('需重传 选择第 2 张商品原图 c.png');
    await screen.findByText('上传中断');
    click(/重试/);
    await waitFor(() => expect(screen.getByText('已上传 2 / 6 张')).toBeVisible());
    expect(button('选择第 2 张商品原图 c.png')).toHaveAttribute('aria-pressed', 'true');
    expect(upload).toHaveBeenCalledTimes(4);
    expect(new Set(upload.mock.calls.map((a) => a[2])).size).toBe(1);
    fireEvent(window, new Event('pagehide'));
    const photos = savedDrafts(data.owner)[0]!.draft.photos;
    expect(photos[0]!.id).toBe(kept);
    expect(photos.some((p) => p.id === discarded)).toBe(false);
  });
  it('T18 binds overrides to the reference through reorder and caps the number of photos', async () => {
    const { data, initial, upload } = props('clone');
    initial.photos = Array.from({ length: 20 }, (_, i) => refPhoto(id(), 'style', i));
    initial.sessionId = id();
    render(<Editor {...data} />);
    expect(button('确认生成 20 张')).toBeEnabled();
    fireEvent.click(screen.getAllByRole('button', { name: '单独修改' })[0]!);
    set('第1张单独要求', '一束侧光');
    click('右移参考图 1');
    expect(screen.getByLabelText('第2张单独要求')).toHaveValue('一束侧光');
    click('恢复统一要求');
    expect(screen.queryByLabelText('第2张单独要求')).toBeNull();
    fireEvent.change(screen.getByLabelText('上传复刻参考图'), { target: { files: [file('overflow.png')] } });
    expect(upload).not.toHaveBeenCalled();
    expect(screen.getByText(/已达到数量上限/)).toBeVisible();
  });
  it('T19 makes per-image and order quotes exclusive, preserves copy edits through preset changes', async () => {
    const { data, initial, ready } = props('detail');
    ready();
    initial.description = '米白色衬衣';
    render(<Editor {...data} />);
    click('高级 A+');
    expect(button('确认生成 8 张')).toBeEnabled();
    fireEvent.click(screen.getAllByRole('button', { name: '指定' })[0]!);
    const label = initial.detail.modules[0]!.name + '指定文案';
    set(label, '柔软内衬');
    click('完整 6 项');
    expect(screen.getByLabelText(label)).toHaveValue('柔软内衬');
    expect(button('确认生成 12 张')).toBeEnabled();
    click('添加其他模块');
    const dialog = screen.getByRole('dialog');
    const choice = within(dialog)
      .getAllByRole('button')
      .find((b) => !b.hasAttribute('disabled') && b.textContent?.trim())!;
    fireEvent.click(choice);
    expect(button('确认生成 14 张')).toBeEnabled();
    fireEvent.click(await screen.findByRole('checkbox', { name: /使用整套报价/ }));
    await screen.findByRole('button', { name: '查看整套最高费用' });
    expect(screen.getByRole('group', { name: '整套订单与费用' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认生成 14 张' })).toBeNull();
  });
  it('T06 T07 T20 does not bill a size sheet or lose its rows when rendering fails and retries', async () => {
    const { data, ready, create, submit, quote } = props('apparel-catalog', 0);
    ready();
    const photo = new Blob(['x'], { type: 'image/webp' });
    vi.spyOn(sizing, 'originalBlob').mockResolvedValue(photo);
    const renderSize = vi
      .spyOn(sizing, 'renderSize')
      .mockRejectedValueOnce(Error('排版未完成'))
      .mockResolvedValue(photo);
    vi.spyOn(sizing, 'saveFile').mockImplementation(() => {});
    render(<Editor {...data} />);
    const modules = within(screen.getByRole('group', { name: '详情模块顺序' })).getAllByRole('checkbox');
    expect(modules).toHaveLength(5);
    for (const box of modules.slice(0, 4)) fireEvent.click(box);
    expect(button('确认生成')).toBeDisabled();
    expect(screen.getByText('请至少选择一个模块。')).toBeVisible();
    expect(screen.queryByText('待选择图片')).toBeNull();
    expect(modules[4]).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('填写成分或面料说明'), { target: { value: '100% 棉' } });
    fireEvent.click(modules[4]!);
    click('添加尺码行');
    set('第1行尺码', 'M');
    click('自定义列');
    click('添加列');
    click('免费导出尺码信息图');
    await screen.findByText(/排版未完成/);
    expect(screen.getByLabelText('第1行尺码')).toHaveValue('M');
    click('免费导出尺码信息图');
    await waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    expect(renderSize).toHaveBeenCalledTimes(2);
    for (const operation of [create, submit, quote]) expect(operation).not.toHaveBeenCalled();
  });
});

describe('partially available scene history', () => {
  const photoReport = (value: string, complete: boolean) => ({
    profile: {
      version: 1 as const,
      fingerprint: value.repeat(32),
      structure: 'f'.repeat(16),
      palette: ['db7141'],
      light: 'mid' as const,
      tone: 'warm' as const,
      ground: 'light' as const,
      contrast: 'high' as const,
      clarity: 'usable' as const,
      angle: 'even' as const,
    },
    recent: [3],
    historyAvailable: complete,
  });
  it.each([1, 2])(
    'shows degraded history before purchase or split and rereads only the incomplete subject in %s products',
    async (count) => {
      const { data, ready, initial, submit, create, upload } = props();
      ready();
      const target = initial.photos[0]!;
      target.report = photoReport('1', false);
      if (count === 2)
        initial.photos.push({ ...refPhoto(id(), 'product', 1), report: photoReport('2', true) });
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      data.gateway.observeSample = vi.fn(async () => {
        await waiting;
        return photoReport('1', true);
      });
      render(<Editor {...data} />);
      const next = button(count === 2 ? '拆分为 2 份草稿' : '确认生成 5 张');
      expect(next).toBeEnabled();
      expect(screen.getByText(/历史记录未完整读取/)).toBeVisible();
      click('重新读取历史');
      expect(next).toBeDisabled();
      expect(data.gateway.observeSample).toHaveBeenCalledTimes(1);
      expect(data.gateway.observeSample).toHaveBeenCalledWith(
        expect.objectContaining({ id: target.id, sessionId: initial.sessionId }),
      );
      await act(async () => finish());
      await waitFor(() => expect(next).toBeEnabled());
      expect(screen.queryByText(/历史记录未完整读取/)).toBeNull();
      expect(upload).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );
  it('keeps the manually selected direction and leaves an already split draft alone', () => {
    const { data, ready, initial, submit } = props();
    ready();
    initial.photos[0]!.report = photoReport('1', false);
    initial.variant = 5;
    initial.family = id();
    data.gateway.observeSample = vi.fn();
    render(<Editor {...data} />);
    expect(screen.getByText(/历史记录未完整读取/)).toBeVisible();
    expect(screen.queryByRole('button', { name: '重新读取历史' })).toBeNull();
    expect(data.gateway.observeSample).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});
describe('first proof on new product uploads', () => {
  const choose = (name = '衣服.png') =>
    fireEvent.change(document.querySelector('[data-upload="product"] input[type=file]')!, {
      target: { files: [file(name)] },
    });
  const direct = () => screen.getByRole('radio', { name: /直接用原片/ });
  const first = () => screen.getByRole('radio', { name: /美化首图/ });
  const ask = { enabled: true, submit: true };
  it('separates a batch for free and keeps first-shot selection explicit per draft', async () => {
    const { data, initial, ready, create, submit, quote } = props();
    ready();
    data.gateway.retouchAccess = vi.fn().mockResolvedValue(ask);
    initial.photos.push(refPhoto(id(), 'product', 1));
    render(<Editor {...data} />);
    const proof = await screen.findByRole('checkbox', { name: /每款先美化首图/ });
    expect(proof).not.toBeChecked();
    fireEvent.click(proof);
    expect(proof).toBeChecked();
    expect(screen.getByText(/每款先美化首图/)).toHaveTextContent(/预拍成功即计费/);
    expect(button('拆分为 2 份草稿')).toBeEnabled();
    click('拆分为 2 份草稿');
    const drafts = savedDrafts(data.owner).map((d) => d.draft);
    expect(drafts).toHaveLength(2);
    expect(drafts.map((d) => d.retouchMode)).toEqual(['first', 'first']);
    for (const operation of [create, submit, quote]) expect(operation).not.toHaveBeenCalled();
  });
  it('shows direct for paused access and keeps a disabled preview from being auto selected', async () => {
    const { data, create, submit } = props('apparel-catalog');
    data.gateway.retouchAccess = vi.fn().mockResolvedValue({ ...ask, submit: false });
    render(<NewDraft {...data} tool="apparel-catalog" capabilities={IMAGE_PROVIDER_CAPABILITIES} />);
    await act(async () => {});
    choose();
    await waitFor(() => expect(first()).toBeDisabled());
    expect(direct()).toBeChecked();
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it.each(['apparel-catalog', 'product-set'] as const)(
    'offers first only on a new %s draft, without storing an empty proof or changing a manual choice',
    async (tool) => {
      const { data, submit, create, upload, quote } = props(tool);
      data.gateway.retouchAccess = vi.fn().mockResolvedValue(ask);
      const view = render(<NewDraft {...data} tool={tool} capabilities={IMAGE_PROVIDER_CAPABILITIES} />);
      await act(async () => {});
      fireEvent(window, new Event('pagehide'));
      expect(savedDrafts(data.owner)).toHaveLength(0);
      choose();
      await waitFor(() => expect(first()).toBeChecked());
      expect(button('确认美化 1 张')).toBeInTheDocument();
      expect(screen.getByText(/预拍成功即计费/)).toBeVisible();
      fireEvent.click(direct());
      expect(direct()).toBeChecked();
      fireEvent(window, new Event('pagehide'));
      const old = savedDrafts(data.owner)[0]!.draft;
      expect(old.retouchMode).toBeUndefined();
      view.unmount();
      render(<NewDraft {...data} tool={tool} capabilities={IMAGE_PROVIDER_CAPABILITIES} />);
      expect(await screen.findByRole('radio', { name: /直接用原片/ })).toBeChecked();
      expect(upload).toHaveBeenCalledOnce();
      expect(quote).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );
  it('never upgrades a completed upload when permission arrives late', async () => {
    const { data, upload } = props('apparel-catalog');
    let grant!: (access: typeof ask) => void;
    data.gateway.retouchAccess = () =>
      new Promise((r) => {
        grant = r;
      });
    render(<NewDraft {...data} tool="apparel-catalog" capabilities={IMAGE_PROVIDER_CAPABILITIES} />);
    choose();
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    await act(async () => grant(ask));
    expect(direct()).toBeChecked();
  });
  it('keeps an auto proof from silently becoming a full-set purchase on a route change', async () => {
    const { data, create, quote } = props();
    data.gateway.retouchAccess = vi.fn().mockResolvedValue(ask);
    const draft = (mode: 'compact' | 'custom') => (
      <NewDraft {...data} tool="product-set" mode={mode} capabilities={IMAGE_PROVIDER_CAPABILITIES} />
    );
    const view = render(draft('compact'));
    await act(async () => {});
    choose();
    await waitFor(() => expect(first()).toBeChecked());
    view.rerender(draft('custom'));
    await screen.findByText(/当前方案不支持美化首图/);
    expect(button('确认美化 1 张')).toBeDisabled();
    expect(direct()).not.toBeChecked();
    fireEvent.click(direct());
    expect(direct()).toBeChecked();
    expect(create).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
  });
  it('restores a valid draft after an earlier broken record, without replacing the chosen mode', async () => {
    const { data, initial } = props('apparel-catalog');
    data.gateway.retouchAccess = vi.fn().mockResolvedValue(ask);
    sessionStorage.setItem('zimage:commerce-draft:v21:' + data.owner + ':apparel-catalog:' + id(), '{');
    initial.apparel.productName = '留在草稿的外套';
    persistForm(data.owner, initial);
    render(<NewDraft {...data} tool="apparel-catalog" capabilities={IMAGE_PROVIDER_CAPABILITIES} />);
    expect(screen.getByDisplayValue('留在草稿的外套')).toBeVisible();
    choose();
    expect(await screen.findByRole('radio', { name: /直接用原片/ })).toBeChecked();
  });
});
