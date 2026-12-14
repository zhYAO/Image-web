export type AssistantMessageSegment = MarkdownSegment | StructuredSegment;

export interface MarkdownSegment {
  content: string;
  type: 'markdown';
}

export interface StructuredSegment {
  children: AssistantMessageSegment[];
  complete: boolean;
  metadata: {
    name?: string;
    status?: string;
    tool?: string;
  };
  tag: SupportedTag;
  type: 'reasoning' | 'tool_call' | 'tool_result';
}

type SupportedTag = 'observation' | 'reasoning' | 'think' | 'tool' | 'tool_call' | 'tool_result';

interface OpenSegment {
  segment: StructuredSegment;
  startIndex: number;
  target: AssistantMessageSegment[];
}

const tagTypes: Record<SupportedTag, StructuredSegment['type']> = {
  observation: 'tool_result',
  reasoning: 'reasoning',
  think: 'reasoning',
  tool: 'tool_call',
  tool_call: 'tool_call',
  tool_result: 'tool_result',
};

const supportedTags = Object.keys(tagTypes) as SupportedTag[];
const tagPattern = /<\s*(\/)?\s*(think|reasoning|tool|tool_call|tool_result|observation)\b([^<>]*)>/gi;
const attributePattern = /\b(name|tool|status)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function createCodeMask(content: string) {
  const mask = new Uint8Array(content.length);
  let fence: string | undefined;
  let inline = 0;

  for (const { 0: line, index: start } of content.matchAll(/[^\r\n]+/g)) {
    // Fences are line-oriented. A longer run may close one, but an info string may not.
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence || marker) {
      const run = marker?.[1];
      const tail = marker ? line.slice(marker[0].length) : '';
      if (fence) {
        if (run?.startsWith(fence) && /^[ \t]*$/.test(tail)) fence = undefined;
        mask.fill(1, start, start + line.length);
        continue;
      }
      if (run && !(run[0] === '`' && tail.includes('`'))) {
        inline = 0;
        fence = run;
        mask.fill(1, start, start + line.length);
        continue;
      }
    }

    let cursor = start;
    for (const { 0: run, index } of line.matchAll(/`+/g)) {
      const end = start + index + run.length;
      if (inline) mask.fill(1, cursor, end);
      if (!inline) inline = run.length;
      else if (run.length >= inline) inline = 0;
      cursor = end;
    }
    if (inline) mask.fill(1, cursor, start + line.length);
  }
  return mask;
}

function appendMarkdown(target: AssistantMessageSegment[], content: string) {
  if (!content) return;
  const last = target.at(-1);
  if (last?.type === 'markdown') last.content += content;
  else target.push({ content, type: 'markdown' });
}

function safeMetadata(attributes: string): StructuredSegment['metadata'] {
  const metadata: StructuredSegment['metadata'] = {};
  attributePattern.lastIndex = 0;
  for (const match of attributes.matchAll(attributePattern)) {
    const key = match[1]?.toLowerCase() as keyof StructuredSegment['metadata'] | undefined;
    const rawValue = match[2] ?? match[3] ?? match[4];
    if (!key || rawValue === undefined) continue;
    const value = rawValue.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (value) metadata[key] = value;
  }
  return metadata;
}

function visibleEnd(content: string, code: Uint8Array) {
  const start = content.lastIndexOf('<');
  if (start < 0 || code[start]) return content.length;
  const match = /^<\s*\/?\s*([a-z_]*)$/i.exec(content.slice(start));
  if (!match) return content.length;
  const prefix = match[1].toLowerCase();
  return supportedTags.some(tag => tag.startsWith(prefix)) ? start : content.length;
}

export function parseAssistantMessageSegments(
  content: string,
  streaming: boolean,
): AssistantMessageSegment[] {
  const root: AssistantMessageSegment[] = [];
  const stack: OpenSegment[] = [];
  const codeMask = createCodeMask(content);
  let cursor = 0;

  const currentTarget = () => stack.at(-1)?.segment.children ?? root;
  tagPattern.lastIndex = 0;
  for (const match of content.matchAll(tagPattern)) {
    const index = match.index ?? 0;
    const rawTag = match[0];
    if (codeMask[index] || codeMask.subarray(index, index + rawTag.length).includes(1)) continue;
    appendMarkdown(currentTarget(), content.slice(cursor, index));

    const closing = Boolean(match[1]);
    const tag = match[2]?.toLowerCase() as SupportedTag;
    if (closing) {
      const active = stack.at(-1);
      if (!active || active.segment.tag !== tag) appendMarkdown(currentTarget(), rawTag);
      else {
        active.segment.complete = true;
        stack.pop();
      }
    } else {
      const target = currentTarget();
      const segment: StructuredSegment = {
        children: [],
        complete: false,
        metadata: safeMetadata(match[3] ?? ''),
        tag,
        type: tagTypes[tag],
      };
      target.push(segment);
      stack.push({ segment, startIndex: index, target });
    }
    cursor = index + rawTag.length;
  }

  const end = streaming ? visibleEnd(content, codeMask) : content.length;
  appendMarkdown(currentTarget(), content.slice(cursor, end));

  const firstOpen = stack.at(0);
  if (!streaming && firstOpen) {
    const segmentIndex = firstOpen.target.indexOf(firstOpen.segment);
    if (segmentIndex >= 0) {
      firstOpen.target.splice(segmentIndex);
      appendMarkdown(firstOpen.target, content.slice(firstOpen.startIndex));
    }
  }
  return root;
}
