import type { QuoteItem } from '../types/acp';

export function createQuoteItem(
  text: string,
  source?: 'assistant' | 'user'
): QuoteItem {
  return {
    id: `qt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text: text.trim(),
    comment: '',
    source,
  };
}

/**
 * Composes one or more quoted excerpts (with optional per-quote comments) and
 * an optional overall prompt message into clean Markdown + TeX.
 */
export function formatPromptWithQuotes(quotes: QuoteItem[], message: string): string {
  const blocks: string[] = [];

  for (const quote of quotes) {
    const excerpt = quote.text.trim();
    if (!excerpt) continue;
    const quotedLines = excerpt
      .split('\n')
      .map((line) => (line.length > 0 ? `> ${line}` : '>'))
      .join('\n');
    const comment = quote.comment.trim();
    blocks.push(comment ? `${quotedLines}\n${comment}` : quotedLines);
  }

  const body = message.trim();
  if (body) blocks.push(body);

  return blocks.join('\n\n');
}

export interface UserPromptBlock {
  kind: 'quote' | 'text';
  value: string;
}

/**
 * Splits a user prompt into contiguous blockquote (`> ...`) blocks and normal
 * text blocks so sent prompts with quotes render with a crisp quote rail while
 * preserving exact plain-text rendering for unquoted prompts.
 */
export function splitUserPromptQuotes(text: string): UserPromptBlock[] {
  if (!/(?:^|\n)>/.test(text)) {
    return [{ kind: 'text', value: text }];
  }

  const lines = text.split('\n');
  const blocks: UserPromptBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (/^>(?: |$)/.test(lines[i])) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>(?: |$)/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^> ?/, ''));
        i++;
      }
      blocks.push({ kind: 'quote', value: quoteLines.join('\n') });
    } else {
      const textLines: string[] = [];
      while (i < lines.length && !/^>(?: |$)/.test(lines[i])) {
        textLines.push(lines[i]);
        i++;
      }
      const chunk = textLines.join('\n');
      if (chunk.length > 0) {
        blocks.push({ kind: 'text', value: chunk });
      }
    }
  }

  return blocks;
}
