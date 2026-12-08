import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatPromptWithQuotes, splitUserPromptQuotes } from '../src/data/quotes.ts';

describe('formatPromptWithQuotes', () => {
  it('returns plain trimmed message when there are no quotes', () => {
    assert.equal(formatPromptWithQuotes([], '  hello world  '), 'hello world');
  });

  it('formats multiple quotes with individual comments and an overall message', () => {
    const out = formatPromptWithQuotes(
      [
        {
          id: 'q1',
          text: '$$\\omega(k) = \\sqrt{c^2 k^2 + \\omega_p^2}$$',
          comment: 'Check the sign here.',
        },
        {
          id: 'q2',
          text: 'Line 1\n\nLine 2 with $x_i$',
          comment: 'Clarify the limit as $x_i \\to 0$.',
        },
        {
          id: 'q3',
          text: 'Third quote without comment',
          comment: '   ',
        },
      ],
      'Please revise both.'
    );

    assert.equal(
      out,
      [
        '> $$\\omega(k) = \\sqrt{c^2 k^2 + \\omega_p^2}$$\nCheck the sign here.',
        '> Line 1\n>\n> Line 2 with $x_i$\nClarify the limit as $x_i \\to 0$.',
        '> Third quote without comment',
        'Please revise both.',
      ].join('\n\n')
    );
  });

  it('supports sending quotes alone without an overall message', () => {
    const out = formatPromptWithQuotes(
      [{ id: 'q1', text: '$E = mc^2$', comment: 'Derive this.' }],
      ''
    );
    assert.equal(out, '> $E = mc^2$\nDerive this.');
  });
});

describe('splitUserPromptQuotes', () => {
  it('keeps unquoted prompts as a single text block', () => {
    assert.deepEqual(splitUserPromptQuotes('Plain $x^2$ prompt'), [
      { kind: 'text', value: 'Plain $x^2$ prompt' },
    ]);
  });

  it('splits contiguous blockquote lines and comments cleanly', () => {
    const prompt = '> $a^2 + b^2 = c^2$\nFirst comment\n\n> Second quote\nSecond comment';
    assert.deepEqual(splitUserPromptQuotes(prompt), [
      { kind: 'quote', value: '$a^2 + b^2 = c^2$' },
      { kind: 'text', value: 'First comment\n' },
      { kind: 'quote', value: 'Second quote' },
      { kind: 'text', value: 'Second comment' },
    ]);
  });
});
