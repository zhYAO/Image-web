import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { IMAGE_PROVIDER_CAPABILITIES, type CreativeTextFieldName } from '@zimage/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreativeTextField } from '@/features/commerce/CreativeTextField';
import { useWorkspaceStore } from '@/store/workspace-store';
import { CommerceWizard } from '@/features/commerce/CommerceWizard';
import * as copyFiles from '@/features/commerce/copy-image-file';

function Harness({ initial = '旧文案', field = 'title' }: { initial?: string; field?: CreativeTextFieldName }) {
  const [value, setValue] = useState(initial);
  return <CreativeTextField field={field} label="标题" value={value} onChange={setValue} />;
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); useWorkspaceStore.setState({ selectedChatModel: 'gpt-6.1-sol' }); });
describe('current-field AI editing', () => {
  it.each(['product-set', 'clone', 'product-main'] as const)('uses GPT-6.1 Sol for %s field optimization without changing the homepage model', async scene => {
    useWorkspaceStore.setState({ selectedChatModel: 'gpt-6.1-sol' });
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: '已优化陶瓷杯', mock: false })));
    vi.stubGlobal('fetch', fetcher);
    render(<CommerceWizard scene={scene} sessionId={crypto.randomUUID()} references={[{ id: crypto.randomUUID(), name: 'product.png', mimeType: 'image/png', size: 1, status: 'ready' }]}
      promotedStyleIds={scene === 'clone' ? [] : undefined} capabilities={IMAGE_PROVIDER_CAPABILITIES} settings={{ provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K' }}
      onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()} onSaved={vi.fn()} onClose={vi.fn()} />);
    if (scene === 'product-main') fireEvent.click(screen.getByRole('button', { name: '自定义' }));
    const field = screen.getByLabelText(scene === 'clone' ? '统一复刻要求（选填）' : scene === 'product-main' ? '场景描述' : '商品描述');
    fireEvent.change(field, { target: { value: '陶瓷杯' } });
    fireEvent.click(within(field.parentElement!).getByRole('button', { name: 'AI 优化当前内容' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).chatModel).toBe('gpt-6.1-sol');
    expect(useWorkspaceStore.getState().selectedChatModel).toBe('gpt-6.1-sol');
  });
  it('uses GPT-6.1 Sol without creating a conversation message', async () => {
    useWorkspaceStore.setState({ selectedChatModel: 'gpt-6.1-sol' });
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: '优化文案', mock: false })));
    vi.stubGlobal('fetch', fetcher);
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('优化文案'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe('/api/creative-text/optimize');
    expect(JSON.parse(options.body)).toMatchObject({ chatModel: 'gpt-6.1-sol', field: 'title', text: '旧文案' });
  });
  it.each([
    ['旧文案', '原文已保留', false],
    ['旧文案。', '仅调整格式', true],
    ['重新整理后的文案', '已润色', true],
  ] as const)('reports the actual change for %s without extra requests', async (text, status, undo) => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text, mock: false })));
    vi.stubGlobal('fetch', fetcher);
    render(<Harness field="description" />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(status));
    expect(screen.getByRole('textbox')).toHaveValue(text);
    expect(Boolean(screen.queryByRole('button', { name: '撤销优化' }))).toBe(undo);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({ field: 'description', text: '旧文案' });
  });
  it('disables empty optimization', () => {
    render(<Harness initial=" " />);
    expect(screen.getByRole('button', { name: 'AI 优化当前内容' })).toBeDisabled();
  });
  it('retains edits during a request, then applies suggestion with one undo', async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));
    vi.stubGlobal('fetch', fetcher);
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    expect(screen.getByRole('button', { name: 'AI 优化当前内容' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '手工新文案' } });
    await act(async () => resolve(new Response(JSON.stringify({ text: '优化文案', mock: false }))));
    expect(screen.getByRole('textbox')).toHaveValue('手工新文案');
    fireEvent.click(await screen.findByRole('button', { name: '应用建议' }));
    expect(screen.getByRole('textbox')).toHaveValue('优化文案');
    fireEvent.click(screen.getByRole('button', { name: '撤销优化' }));
    expect(screen.getByRole('textbox')).toHaveValue('手工新文案');
    expect(screen.queryByRole('button', { name: '撤销优化' })).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('cancellation keeps content even when the server responds late', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((done) => { resolve = done; })));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    fireEvent.click(screen.getByRole('button', { name: '取消优化' }));
    await act(async () => resolve(new Response(JSON.stringify({ text: '过时结果', mock: false }))));
    expect(screen.getByRole('textbox')).toHaveValue('旧文案');
    expect(screen.queryByRole('button', { name: '应用建议' })).not.toBeInTheDocument();
  });
  it('cancels a request when the reused field changes meaning without changing text', async () => {
    let resolve!: (response: Response) => void;
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
      signal = options.signal ?? undefined;
      return new Promise<Response>(done => { resolve = done; });
    }));
    const view = render(<Harness field="title" />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    view.rerender(<Harness field="name" />);
    expect(signal?.aborted).toBe(true);
    await act(async () => resolve(new Response(JSON.stringify({ text: '旧标题优化结果', mock: false }))));
    expect(screen.getByRole('textbox')).toHaveValue('旧文案');
    expect(screen.queryByRole('button', { name: '应用建议' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '撤销优化' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'AI 整理格式' })).toBeEnabled();
  });
  it('clears a pending suggestion when the field type changes', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(done => { resolve = done; })));
    const view = render(<Harness field="title" />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '手工内容' } });
    await act(async () => resolve(new Response(JSON.stringify({ text: '旧建议', mock: false }))));
    expect(screen.getByRole('button', { name: '应用建议' })).toBeVisible();
    view.rerender(<Harness field="name" />);
    expect(screen.getByRole('textbox')).toHaveValue('手工内容');
    expect(screen.queryByRole('button', { name: '应用建议' })).not.toBeInTheDocument();
  });
  it('clears the previous field undo without reverting its accepted text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: '已优化标题', mock: false }))));
    const view = render(<Harness field="title" />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    await screen.findByRole('button', { name: '撤销优化' });
    view.rerender(<Harness field="name" />);
    expect(screen.getByRole('textbox')).toHaveValue('已优化标题');
    expect(screen.queryByRole('button', { name: '撤销优化' })).not.toBeInTheDocument();
  });
  it('retains input on network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 优化当前内容' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('优化失败'));
    expect(screen.getByRole('textbox')).toHaveValue('旧文案');
  });
});

it('drafts from an empty field with a private upload, shows progress and supports undo', async () => {
  const sessionId = crypto.randomUUID(), id = crypto.randomUUID();
  const file = new File(['original image'], 'coat.png', {type:'image/png'});
  const copy = new File(['copy'], 'copy-analysis.webp', {type:'image/webp'});
  vi.spyOn(copyFiles, 'createCopyImageFile').mockResolvedValue(copy);
  const originalId = crypto.randomUUID();
  const onReferenceUploaded = vi.fn();
  const create = vi.fn().mockResolvedValue({});
  let uploaded!: (id: string) => void;
  const upload = vi.fn().mockImplementationOnce(() => new Promise<string>(resolve => { uploaded = resolve; }))
    .mockResolvedValue(originalId);
  const ensureSession = vi.fn().mockResolvedValue(sessionId);
  let finish!: (response: Response) => void;
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  render(<CommerceWizard scene="product-set" sessionId="commerce-draft:images" ensureSession={ensureSession}
    gateway={{upload, create} as unknown as import('@zimage/domain').CommerceGateway}
    references={[{ file, name:file.name, mimeType:'image/png', size:file.size, status:'ready', previewUrl:'blob:local-coat' }]}
    capabilities={IMAGE_PROVIDER_CAPABILITIES} settings={{provider:'openai',model:'gpt-image-2.6-flare',aspectRatio:'1:1',resolution:'1K'}}
    onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={onReferenceUploaded} onSaved={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole('img',{name:'coat.png'})).toHaveAttribute('src','blob:local-coat');
  const field = screen.getByLabelText('商品描述');
  const button = within(field.parentElement!).getByRole('button',{name:'AI 看图写文案'});
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-busy','true');
  fireEvent.click(button);
  expect(await screen.findByText('正在上传分析图（1/1）…')).toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
  await act(async () => uploaded(id));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  expect(screen.getByText('正在看图撰写…')).toBeInTheDocument();
  expect(upload).toHaveBeenCalledWith(sessionId,{file:copy,name:copy.name,size:copy.size,mimeType:copy.type,status:'ready'});
  expect(upload.mock.calls[0]![1].file).toBe(copy);
  expect(onReferenceUploaded).not.toHaveBeenCalled();
  const body = String(fetcher.mock.calls[0]![1].body);
  expect(body).not.toContain('blob:');
  expect(JSON.parse(body)).toMatchObject({text:'',field:'description',imageContext:{sessionId,references:[{id,role:'product'}]}});
  await act(async () => finish(Response.json({text:'米色翻领外套，轮廓利落。',mock:false})));
  expect(field).toHaveValue('米色翻领外套，轮廓利落。');
  fireEvent.click(screen.getByRole('button',{name:'撤销优化'}));
  expect(field).toHaveValue('');
  fireEvent.click(button);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(upload).toHaveBeenCalledTimes(1);
  await act(async () => finish(Response.json({text:'米色翻领外套，轮廓利落。',mock:false})));
  fireEvent.click(screen.getByRole('button', {name:'保存草稿'}));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(upload.mock.calls[1]![1].file).toBe(file);
  expect(onReferenceUploaded).toHaveBeenCalledExactlyOnceWith(expect.anything(),originalId,'commerce-draft:images');
  expect(create.mock.calls[0]![0].plan.brief.productReferenceIds).toEqual([originalId]);
  expect(JSON.stringify(create.mock.calls[0])).not.toContain(id);
});

it('recovers a saved thumbnail through a private reference URL', async () => {
  const { ReferenceThumbnail } = await import('@/features/commerce/ReferenceThumbnail');
  const referenceUrl = vi.fn().mockResolvedValue({url:'https://example.invalid/private',expired:false});
  const id = crypto.randomUUID();
  render(<ReferenceThumbnail reference={{id,name:'saved.png',mimeType:'image/png',size:1,status:'ready'}}
    gateway={{referenceUrl} as unknown as import('@zimage/domain').CommerceGateway}/>);
  expect(await screen.findByRole('img',{name:'saved.png'})).toHaveAttribute('src','https://example.invalid/private');
  expect(referenceUrl).toHaveBeenCalledWith(id,false);
});
