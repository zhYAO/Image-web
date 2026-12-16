import type { GenerationBatch, TimelineItem } from '@zimage/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UnifiedWorkspace } from '@/features/workspace/UnifiedWorkspace';
import { setupWorkspaceTest, CapturingGateway, OpenAiDegradedGateway, UnavailableImageGateway, PlanOnlyGateway, ControlledImageGateway, FailOnceImageGateway, createTestGateway } from './workspace-test-fixtures';

describe('UnifiedWorkspace', () => {
  setupWorkspaceTest();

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
    ['尚无近期运行样本，请在提交前确认。', '已启用'],
    ['近期错误率升高，提交前请确认。', '服务降级'],
  ])('presents image health for %s', async (message, label) => {
    const gateway = createTestGateway(OpenAiDegradedGateway);
    const health = await gateway.getProviderHealth();
    gateway.getProviderHealth = async () => health.map(item => ({ ...item, message }));
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));
    fireEvent.click(screen.getByRole('combobox', { name: /^生成模型/ }));
    expect(screen.getByRole('option', { name: /GPT Image 2\.6 Flare/ })).toHaveTextContent(label);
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

  it('uses the selected provider, model and generation parameters in the image request', async () => {
    const gateway = createTestGateway(PlanOnlyGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    fireEvent.click(screen.getByRole('button', { name: '创建图片' }));

    fireEvent.click(screen.getByRole('button', { name: '生成参数 1:1 1K' }));
    fireEvent.click(screen.getByRole('button', { name: '比例 16:9' }));
    fireEvent.click(screen.getByRole('combobox', { name: /^生成模型/ }));
    fireEvent.click(screen.getByRole('option', { name: /GPT Image 2\.6 Flare/ }));
    expect(screen.getByRole('button', { name: '生成参数 16:9 1K' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '生成参数 16:9 1K' }));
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
