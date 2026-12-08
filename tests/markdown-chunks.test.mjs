import assert from 'node:assert/strict';
import test from 'node:test';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import { splitMarkdown } from '../src/components/markdownChunks.ts';

const parse = unified().use(remarkParse).use(remarkMath).use(remarkGfm);
const tree = source => parse.parse(source).children;
const withoutPositions = nodes => JSON.parse(JSON.stringify(nodes, (key, value) => key === 'position' ? undefined : value));

test('streamed slices preserve whole-document Markdown semantics, including late definitions', () => {
  const stages = Array.from({ length: 12 }, (_, i) => [
    '## Part ' + i, 'A paragraph with $v$ and a [source] for the calculation.',
    '> A quotation.\n>\n> - item with detail\n>   - nested item',
    '1. first\n\n   continuation\n\n2. next',
    '    indented code\n\n    continued code',
    '````md\n\n```\n$$\nnot a math fence\n$$\n\n```\n````',
    '$$$\n\\begin{aligned}\nx &= 2 \\\\\n  y &= x^2\n\\end{aligned}\n$$$',
    '| score | note |\n| --- | --- |\n| 3 | inline `x` |',
    'A setext title\n--------------',
  ].join('\n\n')).join('\n\n');
  let cached, sawSplit = false;
  for (const source of [stages.slice(0, 3100), stages, stages + '\n\nUnclosed\n\n```js\n',
    stages + '\n\nUnclosed\n\n```js\nconst n = 3;\n```',
    stages + '\n\n[source]: https://example.test/paper\n\nFootnote[^1].\n\n[^1]: Resolved.',
    'Replaced.\n\n' + stages]) {
    cached = splitMarkdown(source, cached);
    sawSplit ||= cached.blocks.length > 0;
    const blocks = [...cached.blocks, source.slice(cached.prefix.length)];
    assert.equal(blocks.join(''), source);
    assert.deepEqual(withoutPositions(blocks.flatMap(tree)), withoutPositions(tree(source)));
  }
  assert.ok(sawSplit, 'exercised the incremental rather than only the fallback path');
});
