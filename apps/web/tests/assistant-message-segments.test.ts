import { describe, expect, it } from 'vitest';

import { parseAssistantMessageSegments } from '@/features/workspace/assistant-message-segments';

describe('parseAssistantMessageSegments', () => {
  it('separates reasoning from the surrounding Markdown', () => {
    expect(parseAssistantMessageSegments('开场\n<think>分析 **重点**</think>\n结论', false)).toEqual([
      { content: '开场\n', type: 'markdown' },
      {
        children: [{ content: '分析 **重点**', type: 'markdown' }],
        complete: true,
        metadata: {},
        tag: 'think',
        type: 'reasoning',
      },
      { content: '\n结论', type: 'markdown' },
    ]);
  });

  it('normalizes aliases, safe metadata and nested supported tags', () => {
    expect(parseAssistantMessageSegments(
      '<reasoning>先判断<tool_call name="search" ignored="secret">查询</tool_call>'
        + '<observation status="ok">结果</observation></reasoning>',
      false,
    )).toEqual([
      {
        children: [
          { content: '先判断', type: 'markdown' },
          {
            children: [{ content: '查询', type: 'markdown' }],
            complete: true,
            metadata: { name: 'search' },
            tag: 'tool_call',
            type: 'tool_call',
          },
          {
            children: [{ content: '结果', type: 'markdown' }],
            complete: true,
            metadata: { status: 'ok' },
            tag: 'observation',
            type: 'tool_result',
          },
        ],
        complete: true,
        metadata: {},
        tag: 'reasoning',
        type: 'reasoning',
      },
    ]);
  });

  it('does not parse supported-looking tags inside Markdown code', () => {
    const content = [
      '`<think>行内示例</think>`',
      '',
      '```xml',
      '<tool name="demo">代码示例</tool>',
      '```',
    ].join('\n');

    expect(parseAssistantMessageSegments(content, false)).toEqual([{ content, type: 'markdown' }]);
  });

  it('keeps unknown and mismatched closing tags as safe Markdown text', () => {
    expect(parseAssistantMessageSegments('<custom>普通</custom><think>分析</tool></think>', false)).toEqual([
      { content: '<custom>普通</custom>', type: 'markdown' },
      {
        children: [{ content: '分析</tool>', type: 'markdown' }],
        complete: true,
        metadata: {},
        tag: 'think',
        type: 'reasoning',
      },
    ]);
  });

  it('keeps an open block live while streaming and renders it literally when the stream ends', () => {
    expect(parseAssistantMessageSegments('<tool tool="generate_image">准备参数', true)).toEqual([
      {
        children: [{ content: '准备参数', type: 'markdown' }],
        complete: false,
        metadata: { tool: 'generate_image' },
        tag: 'tool',
        type: 'tool_call',
      },
    ]);
    expect(parseAssistantMessageSegments('<tool tool="generate_image">准备参数', false)).toEqual([
      { content: '<tool tool="generate_image">准备参数', type: 'markdown' },
    ]);
  });

  it('buffers a possible tag prefix during streaming but renders it literally after completion', () => {
    expect(parseAssistantMessageSegments('答案<thi', true)).toEqual([
      { content: '答案', type: 'markdown' },
    ]);
    expect(parseAssistantMessageSegments('答案<thi', false)).toEqual([
      { content: '答案<thi', type: 'markdown' },
    ]);
  });
});

describe('streamed Markdown in assistant messages', () => {
  function literal(content: string, streaming = true) {
    const segments = parseAssistantMessageSegments(content, streaming);
    expect(segments.length).toBe(1);
    expect(segments[0]).toEqual({ type: 'markdown', content });
  }

  it.each(['~~~', '```'])('keeps %s examples intact at every stream boundary', mark => {
    const other = mark === '~~~' ? '```' : '~~~';
    const example = [
      '示例', mark + 'xml', '<think>示例</think>', other,
      '<tool_call name="x">输入</tool_call>', mark, '',
    ].join('\n');
    for (let length = 1; length <= example.length; length++) literal(example.slice(0, length));
    literal(mark + 'xml\n' + other + '\n<tool>未闭合</tool><obs', false);
    const nested = '<think>解释\n' + example + '结束</think>';
    expect(parseAssistantMessageSegments(nested, false)).toMatchObject([
      { type: 'reasoning', complete: true, children: [{ type: 'markdown', content: '解释\n' + example + '结束' }] },
    ]);
  });

  it.each(['~', '`'])('requires a matching %s closer of sufficient length on its own line', symbol => {
    const fence = symbol.repeat(4);
    const fake = '<tool>样例</tool>';
    for (const indent of ['', ' ', '  ', '   ']) {
      const code = [indent + fence + 'xml', symbol.repeat(3), fake, '    ' + fence, fake,
        'const delimiter = "' + fence + '";', fake, fence + 'extra', fake,
        indent + fence + symbol + ' \t', ''].join('\r\n');
      expect(parseAssistantMessageSegments(code + '<observation>恢复</observation>', true)).toMatchObject([
        { type: 'markdown', content: code },
        { type: 'tool_result', complete: true, children: [{ type: 'markdown', content: '恢复' }] },
      ]);
    }
  });

  it('buffers only unfinished tags outside examples', () => {
    for (const prefix of ['<', '<thi', '</obser', '<tool_']) {
      for (const delimiter of ['~~~xml\n', '```xml\n', '``', '`']) literal(delimiter + prefix);
      expect(parseAssistantMessageSegments('正文' + prefix, true)).toEqual([{ type: 'markdown', content: '正文' }]);
      literal('正文' + prefix, false);
    }
    const text = '行中~~~\n~~删除~~\n    ~~~\n';
    expect(parseAssistantMessageSegments(text + '<tool>运行</tool>', false)).toMatchObject([
      { type: 'markdown', content: text }, { type: 'tool_call', complete: true },
    ]);
  });

  it('does not let an incomplete example consume the next real tag', () => {
    for (const mark of ['~~~', '```']) {
      const code = mark + '\n<tool name="unfinished\n' + mark + '\n';
      for (const streaming of [true, false]) {
        expect(parseAssistantMessageSegments(code + '<think>正文</think>', streaming)).toMatchObject([
          { type: 'markdown', content: code },
          { type: 'reasoning', complete: true, children: [{ content: '正文' }] },
        ]);
        literal('<tool\n' + mark + '\nx => y\n' + mark + '\n', streaming);
      }
    }
  });

  it('keeps long alternating examples and an unfinished tail literal', () => {
    const code = '   ~~~~xml\n~~~\n<think>示例</think>\n~~~~text\n<tool>内文</tool>\n~~~~~\n'.repeat(2400);
    literal(code + '~~~\n' + '<tool_call>示例</tool_call>'.repeat(5000) + '<tool_');
    expect(parseAssistantMessageSegments(code + '<think>正文</think>', false)).toMatchObject([
      { type: 'markdown', content: code }, { type: 'reasoning', complete: true },
    ]);
  });
});
