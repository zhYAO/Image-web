import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceGateway, LibraryBatch } from '@zimage/domain';
import { Library } from '@/features/commerce/workbench/Library';
import { persistForm, draftLink } from '@/features/commerce/workbench/storage';
import RecentDrafts from '@/features/workspace/RecentDrafts';
import { createTestGateway } from './workspace-test-fixtures';
import { completed, draft, id } from './workbench-fixtures';

function setup(count = 1, batches: LibraryBatch[] = []) {
  const tasks = Array.from({ length: count }, (_, i) => {
    const task = completed(draft(i === 1 ? 'clone' : 'product-set'));
    task.brief.name = '商品' + (i + 1);
    task.updatedAt = new Date(Date.now() - i * 1000).toISOString();
    return task;
  });
  const gateway: WorkspaceGateway = createTestGateway();
  gateway.getLibrary = async ({ kind }) => (kind === 'tasks' ? { kind, tasks } : { kind, batches });
  const commerce = gateway.commerce!;
  const get = vi.spyOn(commerce, 'get').mockImplementation(async (key) => tasks.find((t) => t.id === key)!);
  commerce.assetUrl = vi.fn(async () => ({ url: 'https://test.invalid/selected', expired: false }));
  const props = {
    owner: id(),
    gateway,
    sessions: [],
    navigate: vi.fn(),
    onNew: vi.fn(),
    onReference: vi.fn(),
  };
  return { props, tasks, get };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});
describe('V2.1 records and asset navigation', () => {
  it('T12 directs an empty commerce library to the four tools and the free tab to image creation', async () => {
    const { props } = setup(0);
    render(<Library area="assets" {...props} />);
    expect(await screen.findByRole('heading', { name: '还没有生成图片' })).toBeVisible();
    expect(screen.getByRole('link', { name: '去电商生图' })).toHaveAttribute('href', '/create');
    click('自由生图会话');
    expect(await screen.findByRole('link', { name: '去自由生图' })).toHaveAttribute(
      'href',
      '/workspace?view=image',
    );
  });
  it('T12 defers private signatures until a card approaches the viewport and refreshes a broken URL once', async () => {
    const observers: Array<ReturnType<typeof vi.fn>> = [];
    const observed = vi.fn<(element: HTMLElement) => void>();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push(vi.fn(callback));
        }
        observe = observed;
        disconnect = disconnect;
      },
    );
    const { props, tasks } = setup(1);
    const task = tasks[0]!;
    for (const item of [...task.runs[0]!.items, ...task.selections]) Reflect.deleteProperty(item, 'url');
    const sign = props.gateway.commerce!.assetUrl!;
    render(<Library area="assets" {...props} />);
    const title = await screen.findByText('商品1');
    const card = title.closest('article')!;
    // React can commit the title before the thumbnail's passive effect runs.
    await waitFor(() => expect(observed).toHaveBeenCalledOnce());
    expect(card).toContainElement(observed.mock.calls[0]![0]);
    expect(sign).not.toHaveBeenCalled();
    await act(async () => {
      observers[0]!([{ isIntersecting: false }]);
    });
    expect(sign).not.toHaveBeenCalled();
    await act(async () => {
      observers[0]!([{ isIntersecting: true }]);
    });
    const cover = await within(card).findByRole('img');
    expect(sign).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledOnce();
    fireEvent.error(cover);
    await waitFor(() => expect(sign).toHaveBeenLastCalledWith(task.selections[0]!.generationId, true));
    fireEvent.error(await within(card).findByRole('img'));
    expect(screen.getByText('预览暂不可用，请刷新')).toBeVisible();
    expect(sign).toHaveBeenCalledTimes(2);
  });
  it('T12 opens the page containing the linked work and focuses its card only on arrival', async () => {
    const { props, tasks } = setup(13);
    render(<Library area="assets" {...props} taskId={tasks[8]!.id} />);
    const title = await screen.findByRole('link', { name: '商品9' });
    const target = title.closest('article')!;
    await waitFor(() => expect(target).toHaveFocus());
    const cover = within(target).getByRole('img');
    expect(cover).toHaveAttribute('fetchpriority', 'high');
    expect(within(target).getByText('正在载入…')).toBeInTheDocument();
    fireEvent.load(cover);
    expect(within(target).queryByText('正在载入…')).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(12);
    click(/加载更多/);
    expect(screen.getAllByRole('article')).toHaveLength(13);
    click('更多操作 商品9');
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: '查看结果' })).toHaveAttribute(
      'href',
      title.getAttribute('href'),
    );
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    change('搜索商品名称', '不存在');
    click('清空筛选');
    change('作品类型', 'clone');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    change('作品类型', '');
    change('排序', 'old');
    expect(screen.getAllByRole('article')[0]).toHaveTextContent('商品13');
    expect(target).not.toHaveFocus();
  });
  it('T12 groups free images, keeps expiry summaries, and switches back to paid works', async () => {
    const sessionId = id(),
      createdAt = new Date().toISOString();
    const { props } = setup(1, [
      { sessionId, id: id(), createdAt, images: [{ id: id(), expired: true }] },
      {
        sessionId,
        id: id(),
        createdAt,
        images: [
          { id: id(), expired: false },
          { id: id(), expired: false },
        ],
      },
    ]);
    render(<Library area="assets" {...props} />);
    await screen.findByText('商品1');
    click('自由生图会话');
    await screen.findByText('2 轮 · 3 张图片 · 1 张已过期');
    expect(screen.getByRole('link', { name: '继续会话' })).toHaveAttribute('href', '/sessions/' + sessionId);
    click('查看图片');
    click('下一张');
    expect(screen.getByRole('dialog')).toHaveTextContent('2 / 2');
    click('上一张');
    expect(screen.getByRole('dialog')).toHaveTextContent('1 / 2');
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    click('电商作品');
    await screen.findByText('商品1');
  });
  it('T11 directs the user to an incomplete task, and filters by status without changing the draft', async () => {
    const { props, tasks } = setup(2);
    const task = tasks[0]!;
    task.selections = task.selections.slice(1);
    Object.assign(task.runs[0]!.items[0]!, {
      status: 'failed',
      canRetry: false,
      needsReview: true,
      error: 'provider_reconciliation_required',
    });
    const form = draft('detail');
    persistForm(props.owner, form);
    render(<Library area="tasks" {...props} />);
    await screen.findByText('优先处理');
    expect(screen.getByText('01 待核对')).toBeVisible();
    expect(screen.getByText('4 张已完成，可先下载。')).toBeVisible();
    expect(screen.queryByText('01 生成失败')).toBeNull();
    click('定位异常');
    await waitFor(() => expect(screen.getByRole('article', { name: '商品1' })).toHaveFocus());
    change('任务状态', 'review');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    change('任务状态', 'draft');
    expect(screen.getByRole('link', { name: '继续编辑' })).toHaveAttribute('href', draftLink(form));
    change('作品类型', 'clone');
    click('清空筛选');
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });
  it('T11 shows only the active owner’s V2.1 drafts in the session picker', async () => {
    const owner = id(),
      form = draft('clone');
    persistForm(owner, form);
    persistForm(id(), draft('detail'));
    const onClose = vi.fn();
    render(<RecentDrafts owner={owner} sessions={[]} composers={{}} onClose={onClose} />);
    const link = await screen.findByRole('link', { name: /复刻/ });
    expect(link).toHaveAttribute('href', draftLink(form));
    expect(screen.getAllByRole('link')).toHaveLength(2);
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
