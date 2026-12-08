import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const targetLength = 1400;

export interface MarkdownChunks {
  prefix: string;
  blocks: string[];
  seenLength: number;
}

const empty: MarkdownChunks = { prefix: '', blocks: [], seenLength: 0 };

// Commit only parser-confirmed top-level blocks. On an append, cut after all
// previously displayed text, so a new slice never reparents existing math.
export function splitMarkdown(source: string, previous?: MarkdownChunks): MarkdownChunks {
  const base = previous && source.startsWith(previous.prefix) ? previous : empty;
  const offset = base.prefix.length;
  const seen = Math.min(base.seenLength, source.length);
  const next = { ...base, seenLength: source.length };
  // References (including GFM footnotes) can change the meaning of earlier blocks.
  if (/\]\s*:/.test(source)) return { ...empty, seenLength: source.length };
  if (source.length - offset < targetLength) return next;
  // A candidate break can straddle two ACP chunks. Never reparse a growing
  // unbroken list, table or fence just to look for an old boundary.
  const recent = source.slice(Math.max(offset, seen - 8));
  if (!/\n[\t ]*\r?\n/.test(recent)) return next;
  const tail = source.slice(offset);
  const nodes = parser.parse(tail).children;
  const blocks = [...base.blocks];
  let start = 0, lastBoundary = 0;
  for (let i = 1; i < nodes.length; i++) {
    const before = nodes[i - 1], after = nodes[i];
    const pos = after.position?.start, end = before.position?.end;
    if (!pos || pos.offset == null || !end || pos.column !== 1 || pos.line <= end.line + 1) continue;
    if (offset + pos.offset < seen) continue;
    const independent = ['paragraph', 'heading', 'math', 'code'].includes(before.type) ||
      (before.type === 'list' && ['math', 'heading'].includes(after.type));
    if (!independent) continue;
    lastBoundary = pos.offset;
    if (pos.offset - start >= targetLength) {
      blocks.push(tail.slice(start, pos.offset));
      start = pos.offset;
    }
  }
  if (lastBoundary > start) blocks.push(tail.slice(start, lastBoundary));
  return lastBoundary ? { prefix: source.slice(0, offset + lastBoundary), blocks, seenLength: source.length } : next;
}
