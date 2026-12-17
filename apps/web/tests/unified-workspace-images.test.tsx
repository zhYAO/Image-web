import type { GenerationBatch, TimelineItem } from '@zimage/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnifiedWorkspace } from '@/features/workspace/UnifiedWorkspace';
import { setupWorkspaceTest, CapturingGateway, OpenAiDegradedGateway, UnavailableImageGateway, PlanOnlyGateway, ControlledImageGateway, FailOnceImageGateway, createTestGateway } from './workspace-test-fixtures';

describe('UnifiedWorkspace', () => {
  setupWorkspaceTest();

  it('keeps the apparel handoff editable if creating a session fails before submission', async () => {
    const gateway = createTestGateway(CapturingGateway);
    const create = vi.spyOn(gateway, 'createSession').mockRejectedValueOnce(new Error('创建会话失败'));
    const submitImage = vi.spyOn(gateway, 'submitImage');
    const props = { gateway, ownerKey: 'apparel-handoff', onNavigate: vi.fn() };
    const view = render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    fireEvent.change(await screen.findByLabelText('商品名称'), { target: { value: '针织衫' } });
    const handoff = screen.getByRole('button', { name: '带入生图工作台' });
    await waitFor(() => expect(handoff).toBeEnabled());
    fireEvent.click(handoff);
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'home' }} />);
    const original = (await screen.findByLabelText('创作输入') as HTMLTextAreaElement).value;
    expect(original).toContain('针织衫');
    const send = screen.getByRole('button', { name: '发送创作请求' });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText('创作输入')).toHaveValue(original));
    expect(screen.getByRole('link', { name: '返回服装方案' })).toHaveAttribute('href', '/create/apparel-catalog');
    expect(submitImage).not.toHaveBeenCalled();
  });

  it('pairs a completed apparel request with its source and restores the exact inputs for edits without resubmitting', async () => {
    const gateway = createTestGateway(CapturingGateway);
    const props = { gateway, ownerKey: 'result-test', onNavigate: vi.fn() };
    let batch: GenerationBatch | undefined;
    const submit = vi.spyOn(gateway, 'submitImage').mockImplementation(async request => {
      batch = {
        id: 'apparel-result', createdAt: new Date().toISOString(), source: 'direct', sessionId: request.sessionId!,
        config: { aspectRatio: request.aspectRatio, resolution: request.resolution, count: 1 },
        prompt: request.prompt, model: request.model!, provider: request.provider!, status: 'succeeded',
        assets: [{ id: 'apparel-asset', url: '/demo.png', status: 'succeeded' }],
      };
      return batch;
    });
    vi.spyOn(gateway, 'getTimeline').mockImplementation(async sessionId => batch && batch.sessionId === sessionId
      ? [{ id: 'turn', type: 'generation', createdAt: batch.createdAt, sequence: 1, sessionId, batch }] : []);
    const view = render(<UnifiedWorkspace {...props} route={{ kind: 'commerce', scene: 'apparel-catalog' }} />);
    fireEvent.change(await screen.findByLabelText('商品名称'), { target: { value: '米色衬衫外套' } });
    fireEvent.change(screen.getByLabelText('陈列与拍摄'), { target: { value: '保留领口，米白背景。' } });
    const photos = Array.from({ length: 10 }, (_, i) => new File(['shirt'], `shirt-${i + 1}.jpg`, { type: 'image/jpeg' }));
    const upload = screen.getByLabelText('主图');
    await waitFor(() => expect(upload).toBeEnabled());
    fireEvent.change(upload, { target: { files: photos } });
    expect(screen.getByText('10 张参考图')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '带入生图工作台' }));
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'home' }} />);
    const input = await screen.findByLabelText('创作输入');
    const original = (input as HTMLTextAreaElement).value;
    expect(original).toContain('米色衬衫外套');
    expect(original).toContain('参考图 10：商品主视觉');
    expect(screen.getAllByRole('button', { name: /移除 shirt-/ })).toHaveLength(10);
    expect(screen.queryByLabelText('上传参考图')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));
    await waitFor(() => expect(batch).toBeDefined());
    expect(submit.mock.calls[0]![0].scene).toBe('apparel-catalog');
    expect(submit.mock.calls[0]![0].references?.map(ref => ref.file)).toEqual(photos);
    view.rerender(<UnifiedWorkspace {...props} route={{ kind: 'session', sessionId: batch!.sessionId }} />);
    const result = await screen.findByRole('region', { name: '服装图片生成结果' });
    expect(result).toHaveTextContent('保留领口，米白背景。');
    expect(screen.getByRole('img', { name: '服装成图' })).toHaveAttribute('src', '/demo.png');
    expect(screen.getByRole('link', { name: '返回服装方案' })).toHaveAttribute('href', '/create/apparel-catalog');
    expect(await screen.findByRole('img', { name: '商品原图' })).toHaveAttribute('src', expect.stringMatching(/^blob:/));
    fireEvent.click(screen.getByRole('button', { name: '查看原图 10' }));
    expect(screen.getByRole('button', { name: '查看原图 10' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '修改描述' }));
    expect(await screen.findByLabelText('创作输入')).toHaveValue(original);
    expect(screen.getAllByRole('button', { name: /移除 shirt-/ })).toHaveLength(10);
    expect(screen.getByRole('img', { name: '参考图 shirt-10.jpg' })).toBeVisible();
    const edited = screen.getByLabelText('创作输入');
    fireEvent.change(edited, { target: { value: original + '\n我的补充要求' } });
    fireEvent.click(screen.getByRole('button', { name: '移除 shirt-2.jpg' }));
    expect(edited).toHaveValue(original.replace('\n参考图 10：商品主视觉', '') + '\n我的补充要求');
    fireEvent.click(screen.getByRole('button', { name: '添加参考图' }));
    expect(await screen.findByText('最多 10 张参考图，还可添加 1 张')).toBeVisible();
    fireEvent.change(screen.getByLabelText('选择本地图片'), { target: { files: [photos[1]!] } });
    expect(edited).toHaveValue(original.replace('参考图 10：商品主视觉', '参考图 10：补充参考') + '\n我的补充要求');
    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect(edited).toHaveValue('');
    expect(screen.getByText(/最多上传 4 张参考图/)).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('applies a two-image choice to just one submission and leaves the model implicit', async () => {
    const gateway = createTestGateway(PlanOnlyGateway);
    render(<UnifiedWorkspace gateway={gateway} route={{ kind: 'home', view: 'image' }} onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '生成参数 1:1 1K 1 张' }));
    expect(screen.getByRole('dialog', { name: '生图规格' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /模型|GPT Image/ })).toBeNull();
    const pair = await screen.findByRole('button', { name: '一次生成 2 张' });
    expect(pair).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: '比例 3:4' }));
    fireEvent.click(pair);
    expect(pair).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(screen.getByRole('button', { name: '生成参数 3:4 1K 2 张' })).toBeVisible();
    expect(gateway.lastImageRequest).toBeUndefined();
    fireEvent.change(screen.getByRole('textbox', { name: '创作输入' }), { target: { value: '海边的风景照片' } });
    fireEvent.click(screen.getByRole('button', { name: '发送创作请求' }));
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
