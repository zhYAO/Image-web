import { commerceTaskSchema, type CommerceTask, type GenerationBatch, type TimelineItem } from '@zimage/domain';
import * as reference from '@/gateways/reference-upload-file';
import { initialDraft, refPhoto } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnifiedWorkspace } from '@/features/workspace/UnifiedWorkspace';
import { setupWorkspaceTest, CapturingGateway, OpenAiDegradedGateway, UnavailableImageGateway, PlanOnlyGateway, ControlledImageGateway, FailOnceImageGateway, createTestGateway } from './workspace-test-fixtures';

describe('UnifiedWorkspace', () => {
  setupWorkspaceTest();

  it('keeps apparel editable after session creation fails and retries only the affected photo', async () => {
    const gateway = createTestGateway(CapturingGateway);
    vi.spyOn(reference, 'normalizeReferenceUploadFile').mockImplementation(async file => file);
    const create = vi.spyOn(gateway, 'createSession').mockRejectedValueOnce(new Error('创建会话失败'));
    const submitImage = vi.spyOn(gateway, 'submitImage');
    const submit = vi.spyOn(gateway.commerce, 'submit');
    const upload = vi.spyOn(gateway.commerce, 'upload').mockResolvedValue(crypto.randomUUID());
    const props = { gateway, ownerKey: 'apparel-upload', onNavigate: vi.fn() };
    render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    fireEvent.change(await screen.findByLabelText('商品名称'), { target: { value: '针织衫' } });
    fireEvent.change(screen.getByLabelText('上传服装照片'), { target: { files: [new File(['photo'], 'knit.png', { type: 'image/png' })] } });
    expect(await screen.findByText('创建会话失败')).toBeVisible();
    expect(screen.getByLabelText('商品名称')).toHaveValue('针织衫');
    expect(upload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重试这张' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]).toEqual(create.mock.calls[1]);
    expect(screen.queryByText('创建会话失败')).toBeNull();
    expect(submitImage).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(props.onNavigate).not.toHaveBeenCalled();
  });

  it('restores apparel inputs and the correct server revision without a new image or task', async () => {
    const gateway = createTestGateway(CapturingGateway);
    const { id: sessionId } = await gateway.createSession('测试服装');
    const form = initialDraft('apparel-catalog', { provider: 'openai', model: 'gpt-image-2.6-flare', resolution: '1K', aspectRatio: '3:4' });
    form.photos = [refPhoto(crypto.randomUUID(), 'product')];
    Object.assign(form.apparel, {
      productName: '亚麻外套', color: '烟灰色', sku: 'SK019', fabric: '100% 亚麻',
      sizeRows: [{ c0: 'L', c1: '71' }], selected: ['fabric', 'size'], edits: { fabric: '突出细密织纹' },
    });
    const task = commerceTaskSchema.parse({
      ...buildPlan(form), sessionId, id: crypto.randomUUID(), revision: 4, status: 'draft',
      selections: [], runs: [], slotHashes: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }) as CommerceTask;
    const get = vi.spyOn(gateway.commerce, 'get').mockResolvedValue(task);
    const create = vi.spyOn(gateway.commerce, 'create');
    const submit = vi.spyOn(gateway.commerce, 'submit');
    const submitImage = vi.spyOn(gateway, 'submitImage');
    render(<UnifiedWorkspace gateway={gateway} ownerKey="apparel-adjust" onNavigate={vi.fn()}
      route={{ kind: 'session', sessionId, taskId: task.id, view: 'plan' }} />);
    expect(await screen.findByLabelText('商品名称')).toHaveValue('亚麻外套');
    expect(get).toHaveBeenCalledWith(task.id, undefined);
    expect(screen.getByLabelText('颜色（选填）')).toHaveValue('烟灰色');
    fireEvent.click(screen.getByText('款号、面料与洗护'));
    expect(screen.getByLabelText('款号')).toHaveValue('SK019');
    expect(screen.getByLabelText('面料')).toHaveValue('100% 亚麻');
    fireEvent.click(screen.getByText('尺码表（选填）'));
    expect(screen.getByLabelText('第1行衣长')).toHaveValue('71');
    expect(screen.getByRole('button', { name: /确认生成 1 张 AI 图/ })).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(submitImage).not.toHaveBeenCalled();
  });

  it('applies a two-image choice to just one submission and leaves the model implicit', async () => {
    const gateway = createTestGateway(PlanOnlyGateway);
    render(<UnifiedWorkspace gateway={gateway} route={{ kind: 'home', view: 'image' }} onNavigate={vi.fn()} />);
    const count = await screen.findByLabelText('生成张数');
    await waitFor(() => expect(count).toBeEnabled());
    expect(screen.queryByRole('button', { name: /模型|GPT Image/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('画面比例'), { target: { value: '3:4' } });
    fireEvent.change(count, { target: { value: '2' } });
    expect(count).toHaveValue('2');
    expect(gateway.lastImageRequest).toBeUndefined();
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), { target: { value: '海边的风景照片' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    await waitFor(() => expect(gateway.lastImageRequest).toMatchObject({ count: 2, aspectRatio: '3:4' }));
    expect(gateway.lastChatRequest).toBeUndefined();
  });

  it('polls active generation without polling a batch waiting for reconciliation', async () => {
    class ReconciliationGateway extends CapturingGateway {
      readonly polledBatchIds: string[] = [];
      private batches: GenerationBatch[] = [];

      setBatches(sessionId: string) {
        const base = {
          sessionId,
          source: 'direct' as const,
          prompt: '商品图',
          provider: 'openai',
          model: 'gpt-image-2.6-flare',
          config: { aspectRatio: '1:1' as const, count: 2, resolution: '1K' as const },
          createdAt: new Date().toISOString(),
        };
        this.batches = [
          {
            ...base,
            id: '30000000-0000-4000-8000-0000000000a1',
            status: 'processing',
            assets: [
              { id: '40000000-0000-4000-8000-0000000000a1', status: 'succeeded', url: 'https://example.invalid/image.jpg' },
              { id: '40000000-0000-4000-8000-0000000000a2', status: 'processing', error: { code: 'CONFLICT', message: '生成结果待核对', retryable: false } },
            ],
          },
          {
            ...base,
            id: '30000000-0000-4000-8000-0000000000a2',
            status: 'processing',
            assets: [{ id: '40000000-0000-4000-8000-0000000000a3', status: 'processing' }],
          },
        ];
      }

      override async getTimeline(sessionId: string): Promise<TimelineItem[]> {
        return this.batches.map((batch, index) => ({
          id: `50000000-0000-4000-8000-0000000000a${index + 1}`,
          sessionId,
          sequence: index + 1,
          createdAt: batch.createdAt,
          type: 'generation' as const,
          batch,
        }));
      }

      override async getGenerationBatch(batchId: string): Promise<GenerationBatch> {
        this.polledBatchIds.push(batchId);
        return this.batches.find((batch) => batch.id === batchId)!;
      }
    }

    const gateway = createTestGateway(ReconciliationGateway);
    const session = await gateway.createSession('轮询检测');
    gateway.setBatches(session.id);
    render(<UnifiedWorkspace gateway={gateway} />);

    await screen.findAllByText('待核对');
    fireEvent.focus(window);
    await waitFor(() => expect(gateway.polledBatchIds).toContain('30000000-0000-4000-8000-0000000000a2'));
    expect(gateway.polledBatchIds).not.toContain('30000000-0000-4000-8000-0000000000a1');
  });

  it('keeps the create-image tool enabled after a queued request', async () => {
    const gateway = createTestGateway(CapturingGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');

    const imageTool = screen.getByRole('button', { name: '创建图片' });
    fireEvent.click(imageTool);
    expect(imageTool).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '生成商品图' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));
    await waitFor(() => expect(gateway.lastImageRequest).toBeDefined());
    expect(gateway.lastChatRequest).toBeUndefined();
    expect(imageTool).toHaveAttribute('aria-pressed', 'true');
  });

  it('renders an image conversation turn immediately while queue admission is pending', async () => {
    const gateway = createTestGateway(ControlledImageGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '生成一只在海边奔跑的白猫' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    expect(screen.getByTestId('optimistic-image-turn')).toHaveTextContent('生成一只在海边奔跑的白猫');
    expect(screen.getAllByText('等待队列处理')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: '创作输入' })).toHaveValue('');
    expect(screen.getByRole('button', { name: '创建图片' })).toHaveAttribute('aria-pressed', 'true');

    gateway.releaseImageAdmission();
    await waitFor(() => expect(screen.queryByTestId('optimistic-image-turn')).not.toBeInTheDocument());
  });

  it('retries a failed image admission in the same conversation turn', async () => {
    const gateway = createTestGateway(FailOnceImageGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '生成需要重试的商品图' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    const retry = await screen.findByRole('button', { name: '重试生成' });
    expect(screen.getAllByText('生成需要重试的商品图')).toHaveLength(1);
    fireEvent.click(retry);

    await waitFor(() => expect(gateway.attempts).toBe(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: '重试生成' })).not.toBeInTheDocument());
    expect(screen.getAllByText('生成需要重试的商品图')).toHaveLength(1);
  });

  it.each([
    ['尚无近期运行样本，请在提交前确认。', false],
    ['近期错误率升高，提交前请确认。', true],
  ])('presents image health for %s', async (message, warn) => {
    const gateway = createTestGateway(OpenAiDegradedGateway);
    const health = await gateway.getProviderHealth();
    gateway.getProviderHealth = async () => health.map(item => ({ ...item, message }));
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
    expect(Boolean(screen.queryByText(/生图服务近期不稳定/))).toBe(warn);
  });

  it('uses the first available image provider for the initial image request', async () => {
    const gateway = createTestGateway(OpenAiDegradedGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');

    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '请生成一张白底马克杯商品图' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    await waitFor(() => expect(gateway.lastImageRequest).toBeDefined());
    expect(gateway.lastImageRequest?.provider).toBe('openai');
  });

  it('blocks a direct image request for an unavailable image provider', async () => {
    const gateway = createTestGateway(UnavailableImageGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');

    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '请生成一张白底马克杯商品图' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    expect(await screen.findByText('生图服务暂未启用，已保留你的输入。')).toBeInTheDocument();
    expect(gateway.lastImageRequest).toBeUndefined();
    gateway.getProviderHealth = () => createTestGateway(OpenAiDegradedGateway).getProviderHealth();
    fireEvent.click(screen.getByRole('button', { name: '刷新模型状态' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '发送创作请求' })).toBeEnabled());
    expect(screen.getByRole('textbox', { name: '创作输入' })).toHaveValue('请生成一张白底马克杯商品图');
    expect(gateway.lastImageRequest).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));
    await waitFor(() => expect(gateway.lastImageRequest?.provider).toBe('openai'));
  });

  it('allows ordinary chat when only the selected image provider is unavailable', async () => {
    const gateway = createTestGateway(UnavailableImageGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');

    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '只讨论白底商品图的构图原则' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    await waitFor(() => expect(gateway.lastChatRequest).toBeDefined());
    expect(gateway.lastImageRequest).toBeUndefined();
  });

  it('forwards the generation id from a failed asset into single recreation', async () => {
    const gateway = createTestGateway(CapturingGateway);
    const session = await gateway.createSession('失败批次');
    const pending = await gateway.submitImage({
      aspectRatio: '1:1',
      count: 1,
      model: 'gpt-image-2.6-flare',
      prompt: '失败图片',
      provider: 'openai',
      resolution: '1K',
      scenario: 'provider-unavailable',
      sessionId: session.id,
    });
    await waitFor(async () => expect((await gateway.getGenerationBatch(pending.id)).status).toBe('failed'));
    const failed = await gateway.getGenerationBatch(pending.id);
    const generationId = failed.assets[0]!.id;

    render(<UnifiedWorkspace gateway={gateway} />);
    fireEvent.click(await screen.findByRole('button', { name: '失败批次' }));
    await screen.findByText('失败图片');
    fireEvent.click(screen.getByRole('button', { name: '重新生成第 1 张' }));

    await waitFor(() => expect(gateway.lastRecreateRequest).toBeDefined());
    expect(gateway.lastRecreateRequest).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      billing: undefined,
      batchId: failed.id,
      generationId,
      scope: 'single',
    });
  });

  it('uses the automatic provider and chosen generation parameters in the image request', async () => {
    const gateway = createTestGateway(PlanOnlyGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));

    fireEvent.click(screen.getByRole('button', { name: '生成参数 1:1 1K' }));
    fireEvent.click(screen.getByRole('button', { name: '比例 16:9' }));
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
    expect(screen.getByRole('button', { name: '生成参数 16:9 1K' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '比例 3:4' }));
    expect(screen.queryByRole('button', { name: /生成数量/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), {
      target: { value: '生成一张秋日产品海报' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));

    await waitFor(() => expect(gateway.lastImageRequest).toBeDefined());
    expect(gateway.lastImageRequest).toMatchObject({
      aspectRatio: '3:4',
      count: 1,
      model: 'gpt-image-2.6-flare',
      provider: 'openai',
      resolution: '1K',
    });
  }, 60_000);


});
