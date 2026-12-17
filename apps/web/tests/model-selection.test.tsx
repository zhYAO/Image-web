import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UnifiedWorkspace } from '@/features/workspace/UnifiedWorkspace';
import { HttpWorkspaceGateway } from '@/gateways/http-workspace-gateway';
import { CapturingGateway, createTestGateway, setupWorkspaceTest } from './workspace-test-fixtures';

describe('automatic model configuration', () => {
  setupWorkspaceTest();
  it('uses the configured provider without a model picker and sends its ID through the existing chat request', async () => {
    const gateway = createTestGateway(CapturingGateway);
    render(<UnifiedWorkspace gateway={gateway} />);
    await screen.findByText('你好，想创作什么？');
    expect(screen.queryByRole('combobox', { name: /模型/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开移动端生成配置' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name:'创作输入' }), { target:{ value:'解释构图' } });
    fireEvent.click(screen.getByRole('button', { name:'发送创作请求' }));
    await waitFor(() => expect(gateway.lastChatRequest?.chatModel).toBe('gpt-6.1-sol'));
    let body: Record<string, unknown> = {};
    const http = new HttpWorkspaceGateway({ fetcher: async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return new Response(`data: ${JSON.stringify({ type:'message.completed', messageId:crypto.randomUUID(), content:'完成' })}\n\n`);
    } });
    const events = [];
    for await (const event of http.streamChat(gateway.lastChatRequest!)) events.push(event);
    expect(body.chatModel).toBe('gpt-6.1-sol');
    expect(body.tools).toBeUndefined();
    expect(events[0]?.type).toBe('message.completed');
  });
});
