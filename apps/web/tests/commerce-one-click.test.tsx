import * as reference from '@/gateways/reference-upload-file';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCommerceSlots, IMAGE_PROVIDER_CAPABILITIES, type CommerceGateway, type CommerceTask } from '@zimage/domain';
import { CommerceWizard } from '@/features/commerce/CommerceWizard';
import { readPending, submissionStorageKey, submitCommerceOnce } from '@/features/commerce/commerce-submission';
import { loadCommerceDraft, saveCommerceDraft } from '@/features/commerce/commerce-draft-storage';
import { UnifiedWorkspace } from '@/features/workspace/UnifiedWorkspace';
import { useWorkspaceStore } from '@/store/workspace-store';
import { commerceHref, sessionHref, workspaceRoute } from '@/features/workspace/workspace-route';
import { mergeSessionActivity, sessionCategory } from '@/features/workspace/session-category';
import { createTestGateway, setupWorkspaceTest } from './workspace-test-fixtures';

setupWorkspaceTest();
beforeEach(() => { sessionStorage.clear(); window.history.replaceState({}, '', '/'); });
const settings = { provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1' as const, resolution: '1K' as const };

describe('commerce navigation and durable drafts', () => {
  it('keeps the unsent home prompt separate from the apparel editor', async () => {
    const props = { gateway: createTestGateway(), ownerKey: 'draft-owner', onNavigate: vi.fn() };
    const home = <UnifiedWorkspace {...props} route={{ kind: 'home', view: 'image' }} />;
    const view = render(home);
    fireEvent.change(await screen.findByLabelText('创作输入'), { target: { value: '暂时保留的内容' } });
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    fireEvent.change(await screen.findByLabelText('商品名称'), { target: { value: '浅棕外套' } });
    expect(screen.queryByRole('button', { name: '带入生图工作台' })).toBeNull();
    expect(props.onNavigate).not.toHaveBeenCalled();
    view.rerender(home);
    expect(await screen.findByLabelText('创作输入')).toHaveValue('暂时保留的内容');
  });
  it('lists only the current owner’s nonempty drafts and links back to the apparel editor', async () => {
    const props = { gateway: createTestGateway(), ownerKey: 'draft-owner', onNavigate: vi.fn() };
    const view = render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    fireEvent.change(await screen.findByLabelText('商品名称'), { target: { value: '浅棕色亚麻外套' } });
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'clone' }} />);
    await screen.findByLabelText('上传复刻参考图');
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'home', view: 'tasks' }} />);
    const link = await screen.findByRole('link', { name: '浅棕色亚麻外套' });
    expect(link.getAttribute('href')).toMatch(/^\/create\/apparel-catalog\?draft=[\da-f-]+$/);
    expect(screen.getAllByText('未提交草稿')).toHaveLength(1);
    view.unmount();
    render(<UnifiedWorkspace {...props} ownerKey="other-owner" route={{ kind: 'home', view: 'tasks' }} />);
    expect(await screen.findByRole('heading', { name: '还没有创作任务' })).toBeVisible();
    expect(screen.getByRole('link', { name: '去选电商场景' })).toHaveAttribute('href', '/create');
    expect(screen.queryByRole('link', { name: '浅棕色亚麻外套' })).toBeNull();
  });
  it('ignores blank size rows but keeps a draft that only contains a custom measurement', async () => {
    const props = { gateway: createTestGateway(), ownerKey: 'sizes-owner', onNavigate: vi.fn() };
    const editor = <UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />;
    const records = <UnifiedWorkspace {...props} route={{ kind: 'home', view: 'tasks' }} />;
    const view = render(editor);
    fireEvent.click(await screen.findByText('尺码表（选填）'));
    fireEvent.click(screen.getByRole('button', { name: '添加尺码行' }));
    view.rerender(records);
    expect(await screen.findByRole('heading', { name: '还没有创作任务' })).toBeVisible();
    expect(screen.getByRole('link', { name: '去选电商场景' })).toHaveAttribute('href', '/create');
    view.rerender(editor);
    fireEvent.click(await screen.findByText('尺码表（选填）'));
    fireEvent.click(screen.getByRole('button', { name: '自定义列' }));
    fireEvent.click(screen.getByRole('button', { name: '添加列' }));
    fireEvent.change(screen.getByLabelText('第7列名称'), { target: { value: '腰围' } });
    fireEvent.change(screen.getByLabelText('第1行腰围'), { target: { value: '70 cm' } });
    view.rerender(records);
    expect(await screen.findByText(/已填 1 行尺码/)).toBeVisible();
    expect(screen.getByRole('link', { name: '继续编辑' }).getAttribute('href')).toMatch(/^\/create\/apparel-catalog\?draft=/);
  });
  it('allows text edits but drops a photo removed before upload completion', async () => {
    const gateway = createTestGateway();
    vi.spyOn(reference, 'normalizeReferenceUploadFile').mockImplementation(async file => file);
    let finish!: (id: string) => void;
    const upload = vi.spyOn(gateway.commerce, 'upload').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const submit = vi.spyOn(gateway.commerce, 'submit');
    render(<UnifiedWorkspace gateway={gateway} ownerKey="photos-owner" onNavigate={vi.fn()}
      route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    const file = new File(['photo'], 'linen.png', { type: 'image/png' });
    fireEvent.change(await screen.findByLabelText('上传服装照片'), { target: { files: [file] } });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('商品名称'), { target: { value: '亚麻衬衫' } });
    expect(screen.getByRole('button', { name: /确认生成/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '删除linen.png' }));
    await act(async () => { finish(crypto.randomUUID()); await upload.mock.results[0]!.value; });
    expect(screen.queryByText('linen.png')).toBeNull();
    expect(screen.getByLabelText('商品名称')).toHaveValue('亚麻衬衫');
    expect(screen.getByRole('button', { name: /确认生成/ })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it('preserves legacy scenes and real task/view addresses', () => {
    expect(workspaceRoute('/create')).toEqual({ kind: 'catalogue' });
    expect(workspaceRoute('/', 'scene=xhs-poster&platform=xiaohongshu')).toEqual({ kind: 'catalogue' });
    expect(commerceHref('xhs-poster')).toBe('/create');
    expect(workspaceRoute('/create/unknown')).toEqual({ kind: 'invalid' });
    expect(workspaceRoute('/sessions/mock-123', 'task=abc&view=results')).toEqual({ kind: 'session', sessionId: 'mock-123', taskId: 'abc', view: 'results' });
    expect(sessionHref('mock-123', 'abc', 'results')).toBe('/sessions/mock-123?task=abc&view=results');
  });

  it('browses scenes without creating sessions and restores the correct scene draft on back', async () => {
    const gateway = createTestGateway();
    const create = vi.spyOn(gateway, 'createSession');
    const props = { gateway, onNavigate: vi.fn(), ownerKey: 'owner' };
    const view = render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set' }} />);
    fireEvent.change(await screen.findByLabelText('商品描述', {}, { timeout: 10000 }), { target: { value: '米白色棉质衬衫，宽松版型。' } });
    act(() => useWorkspaceStore.getState().setSelectedChatModel('gpt-6.1-sol'));
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'catalogue' }} />);
    await screen.findByRole('heading', { name: '电商生图' });
    expect(screen.queryByRole('textbox', { name: '创作输入' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '商品描述' })).toBeNull();
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set' }} />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: '商品描述' })).toHaveValue('米白色棉质衬衫，宽松版型。'));
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'home' }} />);
    await screen.findByRole('textbox', { name: '创作输入' }, { timeout: 10000 });
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set', mode: 'custom' }} />);
    expect(await screen.findByLabelText('上传商品原图')).toBeEnabled();
    expect(screen.getByRole('button', { name: '背景参考图' })).toBeVisible();
    expect(screen.getByRole('button', { name: /确认生成 2 张/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '商品描述' })).toHaveValue('米白色棉质衬衫，宽松版型。');
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set' }} />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: '商品描述' })).toHaveValue('米白色棉质衬衫，宽松版型。'), { timeout: 10000 });
    expect(useWorkspaceStore.getState().selectedChatModel).toBe('gpt-6.1-sol');
    expect(create).not.toHaveBeenCalled();
    view.unmount();
    render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set' }} />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: '商品描述' })).toHaveValue('米白色棉质衬衫，宽松版型。'), { timeout: 10000 });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not create a replacement for missing or unauthorized history', async () => {
    const gateway = createTestGateway();
    const create = vi.spyOn(gateway, 'createSession');
    render(<UnifiedWorkspace gateway={gateway} route={{ kind: 'session', sessionId: 'missing' }} onNavigate={vi.fn()} />);
    expect(await screen.findByText('会话不存在、已删除或无权访问。', {}, { timeout: 10000 })).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the catalogue visible and the draft unmodified when a background upload finishes', async () => {
    const gateway = createTestGateway();
    vi.spyOn(reference, 'normalizeReferenceUploadFile').mockImplementation(async file => file);
    let finish!: (id: string) => void;
    const upload = vi.spyOn(gateway.commerce, 'upload').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const create = vi.spyOn(gateway.commerce, 'create');
    const props = { gateway, onNavigate: vi.fn(), ownerKey: 'delayed-owner' };
    const editor = <UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'product-set' }} />;
    const view = render(editor);
    fireEvent.change(await screen.findByLabelText('商品描述'), { target: { value: '陶瓷杯，白色陶瓷。' } });
    fireEvent.change(screen.getByLabelText('上传商品原图'), { target: { files: [new File(['photo'], 'cup.png', { type: 'image/png' })] } });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'catalogue' }} />);
    await screen.findByRole('heading', { name: '电商生图' });
    await act(async () => { finish(crypto.randomUUID()); await upload.mock.results[0]!.value; });
    expect(screen.getByRole('heading', { name: '电商生图' })).toBeVisible();
    expect(props.onNavigate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    view.rerender(editor);
    expect(await screen.findByText('上传未完成，请重新选择图片。')).toBeVisible();
    expect(screen.getByLabelText('商品描述')).toHaveValue('陶瓷杯，白色陶瓷。');
  });

  it('merges image and chat, prioritizes commerce, preserves types on rename and marks unresolved metadata', () => {
    const base = { id: '1', title: '电商标题不会作为证据', status: 'active' as const, createdAt: '', updatedAt: '' };
    expect(sessionCategory(base)).toBe('unknown');
    expect(sessionCategory({ ...base, activityTypes: ['image', 'chat'] })).toBe('general');
    expect(sessionCategory({ ...base, activityTypes: ['image', 'poster'] })).toBe('commerce');
    expect(sessionCategory(base, true)).toBe('commerce');
    expect(mergeSessionActivity([{ ...base, title: '改名' }], [{ ...base, activityTypes: ['commerce'] }])[0]?.activityTypes).toEqual(['commerce']);
  });

  it('replays a lost create response after remount with the original session and request identity', async () => {
    const gateway = createTestGateway();
    const ensure = vi.fn(async (title: string, id: string) => (await gateway.createSession(title, id)).id);
    const original = gateway.commerce.create.bind(gateway.commerce);
    const create = vi.spyOn(gateway.commerce, 'create');
    create.mockImplementationOnce(async input => { await original(input); throw new Error('response lost'); });
    const onSaved = vi.fn();
    const props = { scene: 'product-set' as const, sessionId: 'commerce-draft:owner:product-set', draftKey: 'owner:product-set', ensureSession: ensure,
      gateway: gateway.commerce, references: [{ id: crypto.randomUUID(), name: 'shirt.png', size: 1, mimeType: 'image/png' as const, status: 'ready' as const }],
      settings, capabilities: IMAGE_PROVIDER_CAPABILITIES, onSaved, onReferenceAdd: vi.fn(), onReferenceRemove: vi.fn(), onReferenceUploaded: vi.fn(), onClose: vi.fn() };
    const view = render(<CommerceWizard {...props} />);
    fireEvent.change(screen.getByLabelText('商品描述'), { target: { value: '米白色棉质衬衫。宽松版型，适合日常通勤。' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await screen.findByText('response lost');
    const savedInput = create.mock.calls[0]![0];
    expect(loadCommerceDraft(props.draftKey)?.creation?.requestId).toBe(savedInput.requestId);
    view.unmount();
    render(<CommerceWizard {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[1]![0]).toEqual(savedInput);
    expect(ensure).toHaveBeenCalledTimes(1);
    expect((await gateway.commerce.list(savedInput.sessionId))).toHaveLength(1);
    expect(savedInput.plan.brief).toMatchObject({ name: '米白色棉质衬衫', description: '米白色棉质衬衫。宽松版型，适合日常通勤。' });
    expect(savedInput.plan.slots.map(slot => slot.textMode)).toEqual(['none', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto']);
  });

  it('restores the global instruction baseline without overwriting individually edited slots', async () => {
    const gateway = createTestGateway();
    const session = await gateway.createSession();
    const referenceId = crypto.randomUUID();
    const brief = { name: '衬衫', description: '米白色棉质衬衫', facts: '', sellingPoints: '', platform: 'taobao' as const,
      placement: '商品展示', productReferenceIds: [referenceId], styleReferenceIds: [] };
    const slots = buildCommerceSlots(brief, 'product-set', 2, settings).map((slot, index) => ({ ...slot, instruction: index ? '保留独立要求' : '旧整套要求' }));
    saveCommerceDraft('instruction-recovery', { scene: 'product-set', brief, count: 2, templateId: 'soft-studio', instruction: '新整套要求', lastBuiltInstruction: '旧整套要求', roles: {},
      plan: { scene: 'product-set', brief, templateId: 'soft-studio', slots } });
    const onSaved = vi.fn();
    render(<CommerceWizard scene="product-set" sessionId={session.id} draftKey="instruction-recovery" gateway={gateway.commerce}
      references={[{ id: referenceId, name: 'shirt.png', size: 1, mimeType: 'image/png', status: 'ready' }]} settings={settings}
      capabilities={IMAGE_PROVIDER_CAPABILITIES} onSaved={onSaved} onReferenceAdd={vi.fn()} onReferenceRemove={vi.fn()} onReferenceUploaded={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect((await gateway.commerce.list(session.id))[0]?.slots.map(slot => slot.instruction)).toEqual(['新整套要求', '保留独立要求']);
  });
});

describe('one-click submission recovery', () => {
  it('coalesces concurrent submits and only reads after an unknown response', async () => {
    const task = { id: crypto.randomUUID(), revision: 1, slots: [{ id: crypto.randomUUID() }], runs: [] } as unknown as CommerceTask;
    let reject!: (reason: Error) => void;
    const submit = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const get = vi.fn().mockResolvedValueOnce(task);
    const gateway = { submit, get } as unknown as CommerceGateway;
    const first = submitCommerceOnce(gateway, task);
    expect(submitCommerceOnce(gateway, task)).toBe(first);
    const expected = submit.mock.calls[0]![1];
    await act(async () => { reject(new Error('unknown')); await expect(first).rejects.toThrow('unknown'); });
    expect(readPending(submissionStorageKey(task.id))?.requestId).toBe(expected.requestId);
    get.mockResolvedValueOnce({ ...task, runs: [{ revision: task.revision, requestId: expected.requestId }] });
    await expect(submitCommerceOnce(gateway, task)).rejects.toMatchObject({safe:{apiCode:'billing_pending',requestId:expected.requestId}});
    const recovered = await submitCommerceOnce(gateway, task);
    await submitCommerceOnce(gateway, recovered);
    expect(get).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(readPending(submissionStorageKey(task.id))).toBeUndefined();
  });
});
