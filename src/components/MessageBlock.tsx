import katex from 'katex';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { trackOffscreen } from './transcriptVisibility';
import { HistoryContent } from './HistoryContent';
import { ChatImage, InsideImageLink } from './ChatImage';
import { imageFile, markdownFilePath } from '../data/chatImages';
import {
  classifySlashCommand,
  extractLeadingSlashCommands,
  slashCommandBadgeMeta,
} from '../data/commands';
import { splitUserPromptQuotes } from '../data/quotes';
import { splitMarkdown, type MarkdownChunks } from './markdownChunks';
import rehypeHighlight from 'rehype-highlight';
import {
  formatVerbDuration,
  resolveVerbForTheme,
  type ThinkingVerb,
} from '../data/thinkingVerbs';
import { useI18n } from '../i18n';
import type { AttachmentItem, SlashCommandItem, ThemeId, TurnUsage } from '../types/acp';

function normalizeMathDelimiters(md: string): string {
  const segments = md.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, i) => {
      if (i % 2 === 1) return seg;
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n\n$$\n${inner.trim()}\n$$\n\n`)
        .replace(/^\$\$([^\n]+?)\$\$\s*$/gm, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\((.+?)\\\)/g, (_m, inner) => `$${inner}$`);
    })
    .join('');
}

function formatCompactNum(n?: number): string {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatTs(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

interface UserMessageProps {
  id: string;
  deferHistory?: boolean;
  text: string;
  attachments?: AttachmentItem[];
  commands?: SlashCommandItem[];
  timestamp: number;
  isStreaming?: boolean;
  /** True for one short window right after the user sends this prompt. */
  landing?: boolean;
  onEditPrompt?: (text: string, attachments?: AttachmentItem[]) => void;
  onResendPrompt?: (text: string, attachments?: AttachmentItem[]) => void;
}

interface PromptSegment {
  kind: 'text' | 'inline-math' | 'display-math';
  value: string;
}

/**
 * Splits a user prompt into plain text and TeX segments ($...$, $$...$$, \(...\), \[...\]),
 * preserving code spans (`...` / ```...```) and escaped dollars (\$) untouched.
 */
function parseUserPromptTex(input: string): PromptSegment[] {
  const out: PromptSegment[] = [];
  const codeParts = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);

  // Matches: $$...$$ | \[...\] | \(...\) | $...$ (single/multi-word, non-empty, not currency like $5 and $10)
  const mathRe =
    /(?<!\\)(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$(?!\s)([^\n$]+?)(?<!\s)\$(?![0-9]))/g;

  for (let i = 0; i < codeParts.length; i++) {
    const part = codeParts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      out.push({ kind: 'text', value: part });
      continue;
    }

    let lastIdx = 0;
    mathRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = mathRe.exec(part)) !== null) {
      const displayExpr = m[1] ?? m[2];
      const inlineExpr = m[3] ?? m[4];

      // Avoid matching currency spans like "$5 and $10" when using single-$ delimiters
      if (m[4] !== undefined && /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(m[4])) {
        continue;
      }

      if (m.index > lastIdx) {
        out.push({
          kind: 'text',
          value: part.slice(lastIdx, m.index).replace(/\\\$/g, '$'),
        });
      }

      if (displayExpr !== undefined) {
        out.push({ kind: 'display-math', value: displayExpr.trim() });
      } else if (inlineExpr !== undefined) {
        out.push({ kind: 'inline-math', value: inlineExpr.trim() });
      }
      lastIdx = m.index + m[0].length;
    }

    if (lastIdx < part.length) {
      out.push({
        kind: 'text',
        value: part.slice(lastIdx).replace(/\\\$/g, '$'),
      });
    }
  }

  return out;
}

// KaTeX already produces safe HTML and MathML. Let the browser parse that
// markup once instead of expanding every glyph into a React element.
const formulaCache = new Map<string, string>();
const formulaCacheLimit = 4_000_000; // UTF-16 code units, not a count of equations
let cacheSize = 0;

function formulaHtml(tex: string, display: boolean, prompt: boolean) {
  const key = String(Number(display)) + String(Number(prompt)) + tex;
  const hit = formulaCache.get(key);
  if (hit !== undefined) {
    formulaCache.delete(key);
    formulaCache.set(key, hit);
    return hit;
  }
  const html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: prompt ? 'ignore' : 'warn' });
  const size = key.length + html.length;
  if (size <= formulaCacheLimit) {
    while (cacheSize + size > formulaCacheLimit) {
      const oldest = formulaCache.keys().next().value!;
      cacheSize -= oldest.length + formulaCache.get(oldest)!.length;
      formulaCache.delete(oldest);
    }
    formulaCache.set(key, html);
    cacheSize += size;
  }
  return html;
}

const TrackIndividualPlates = React.createContext(false);
const Formula = React.memo(({ tex, display, prompt = false }: { tex: string; display: boolean; prompt?: boolean }) => {
  const trackPlate = React.useContext(TrackIndividualPlates) && display && !prompt;
  return (
    <span ref={trackPlate ? el => trackOffscreen(el?.firstElementChild ?? null) : undefined}
      className={prompt ? (display ? 'user-tex-display' : 'user-tex-inline') : 'math-fragment'}
      dangerouslySetInnerHTML={{ __html: formulaHtml(tex, display, prompt) }} />
  );
});

export const TexInlineText = React.memo(({ text }: { text: string }) => {
  const segments = useMemo(() => parseUserPromptTex(text), [text]);
  return (
    <>
      {segments.map((seg, idx) => seg.kind === 'text'
        ? <React.Fragment key={idx}>{seg.value}</React.Fragment>
        : <Formula key={idx} tex={seg.value} display={seg.kind === 'display-math'} prompt />)}
    </>
  );
});

const UserPromptText = React.memo(({ text }: { text: string }) => {
  const blocks = useMemo(() => splitUserPromptQuotes(text), [text]);
  if (blocks.length === 1 && blocks[0].kind === 'text') {
    return (
      <div className="tui-user-text">
        <TexInlineText text={text} />
      </div>
    );
  }
  return (
    <div className="tui-user-text tui-user-text-quoted">
      {blocks.map((block, idx) =>
        block.kind === 'quote' ? (
          <blockquote key={idx} className="user-quote-block">
            <TexInlineText text={block.value} />
          </blockquote>
        ) : (
          <div key={idx} className="user-quote-comment">
            <TexInlineText text={block.value.replace(/^\n+|\n+$/g, '')} />
          </div>
        )
      )}
    </div>
  );
});

export const UserMessageBlock = React.memo(({
  id,
  deferHistory = false,
  text,
  attachments,
  commands = [],
  timestamp,
  isStreaming = false,
  landing = false,
  onEditPrompt,
  onResendPrompt,
}: UserMessageProps) => {
  const { tr } = useI18n();
  const { extracted: promptCommands, remainder: bodyText } = useMemo(
    () => extractLeadingSlashCommands(text, commands, { allowEndOfText: true }),
    [text, commands],
  );

  return (
    <div
      className="tui-user-turn tty-entry"
      data-prompt-id={id}
      data-landing={landing || undefined}
      tabIndex={-1}
      ref={text.length > 600 && /[$\\]/.test(text) ? trackOffscreen : undefined}
    >
      <span className="tui-prompt-glyph" aria-hidden="true">
        ❯
      </span>
      <div className="tui-user-body">
        {attachments && attachments.length > 0 && (
          <div className="tui-user-attachments">
            {attachments.map((att) =>
              att.kind === 'image' && att.previewUrl ? (
                <ChatImage key={att.id} source={att.previewUrl} name={att.name} showName={att.name !== 'Image'} />
              ) : (
                <div key={att.id} className="user-attachment-thumb">
                  <span>@{att.name}</span>
                </div>
              )
            )}
          </div>
        )}
        <div className="tui-user-head-line">
          {promptCommands.length > 0 ? (
            <div className="tui-user-content">
              <div className="user-command-pills" role="list" aria-label="Prompt commands and skills">
                {promptCommands.map((cmd, idx) => {
                  const kind = classifySlashCommand(cmd);
                  const badge = slashCommandBadgeMeta(kind);
                  return (
                    <span
                      key={`${cmd.name}-${idx}`}
                      role="listitem"
                      className="user-cmd-chip"
                      data-kind={kind}
                      title={cmd.description ? `/${cmd.name} — ${cmd.description}` : `/${cmd.name}`}
                    >
                      <span className="dock-cmd-tag" aria-hidden="true">
                        <span className="dock-cmd-glyph">{badge.glyph}</span>
                        <span>{badge.label}</span>
                      </span>
                      <span className="dock-cmd-name">/{cmd.name}</span>
                    </span>
                  );
                })}
              </div>
              {bodyText && (
                <HistoryContent defer={deferHistory && /[$\\]/.test(bodyText)} source={bodyText}>
                  <UserPromptText text={bodyText} />
                </HistoryContent>
              )}
            </div>
          ) : (
            text && <HistoryContent defer={deferHistory && /[$\\]/.test(text)} source={text}><UserPromptText text={text} /></HistoryContent>
          )}
          <span className="user-turn-meta">
            {(onEditPrompt || onResendPrompt) && (
              <span className="user-turn-actions">
                {onEditPrompt && (
                  <button
                    type="button"
                    className="user-turn-action-btn"
                    onClick={() => onEditPrompt(text, attachments)}
                    title={tr('Load into prompt to edit', '载入输入框重新编辑')}
                  >
                    {tr('[edit]', '[编辑]')}
                  </button>
                )}
                {onResendPrompt && (
                  <button
                    type="button"
                    className="user-turn-action-btn"
                    disabled={isStreaming}
                    onClick={() => onResendPrompt(text, attachments)}
                    title={isStreaming ? tr('Wait for current turn to finish', '请等待当前回复完成') : tr('Resend this prompt', '重新发送此消息')}
                  >
                    [↻]
                  </button>
                )}
              </span>
            )}
            <span className="tui-turn-ts tabular">[{formatTs(timestamp)}]</span>
          </span>
        </div>
      </div>
    </div>
  );
});

interface CodeBlockWrapperProps {
  children?: React.ReactNode;
}

const CodePre: React.FC<CodeBlockWrapperProps> = ({ children }) => {
  const { tr } = useI18n();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const codeEl = React.Children.toArray(children)[0] as React.ReactElement<{
    className?: string;
    children?: React.ReactNode;
  }> | undefined;

  const className = codeEl?.props?.className || '';
  const match = /language-([a-zA-Z0-9_+-]+)/.exec(className);
  const lang = match?.[1] || 'text';

  const extractText = (node: React.ReactNode): string => {
    if (typeof node === 'string') return node;
    if (typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(extractText).join('');
    if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
      return extractText(node.props.children);
    }
    return '';
  };

  const handleCopy = () => {
    const raw = extractText(codeEl?.props?.children ?? children);
    void navigator.clipboard
      ?.writeText(raw)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopied(false);
        }, 1500);
      })
      .catch(() => {});
  };

  return (
    <div className="tui-code-block">
      <div className="tui-code-header">
        <span className="tui-code-lang">─── {lang}</span>
        <span className="tui-code-rule" aria-hidden="true" />
        <button
          type="button"
          className="tui-copy-btn"
          data-copied={copied}
          onClick={handleCopy}
        >
          <span>{copied ? tr('[copied]', '[已复制]') : tr('[copy]', '[复制]')}</span>
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
};

// Keep the original local destination for copying, not for navigation.
// ReactMarkdown deliberately removes file: URLs from the actual href.
const transcriptUrl: UrlTransform = (url, key, node) => {
  if (node.tagName === 'img' && key === 'src') node.properties['data-image-source'] = url;
  if (node.tagName === 'a' && key === 'href' && url && !/^(?:[?#]|\/\/)/.test(url)) {
    const hasScheme = /^[a-z][a-z\d+.\-]*:/i.test(url);
    if (!hasScheme || /^file:\/(?!\/)|^file:\/\/(?:localhost)?\//i.test(url)) {
      node.properties['data-file-target'] = url;
    }
  }
  return defaultUrlTransform(url);
};

const markdownComponents: Components = {
  pre: ({ node, children }) => {
    const code = node?.children[0];
    if (code?.type === 'element' && Array.isArray(code.properties.className) && code.properties.className.includes('language-math')) {
      const text = code.children[0];
      return <Formula tex={text?.type === 'text' ? text.value : ''} display />;
    }
    return <CodePre>{children}</CodePre>;
  },
  code: ({ node: _node, className, children, ...props }) => className?.split(' ').includes('math-inline')
    ? <Formula tex={String(children)} display={false} />
    : <code className={className} {...props}>{children}</code>,
  img: ({ node, alt }) => {
    const source = String(node?.properties['data-image-source'] ?? '');
    return <ChatImage source={source} name={alt || 'Image'} fileTarget={markdownFilePath(source) ? source : undefined} />;
  },
  a: ({ href, node, children }) => {
    const target = node?.properties['data-file-target'] as string | undefined;
    const path = target && markdownFilePath(target);
    const link = <a href={href} target="_blank" rel="noreferrer" data-file-target={target}>{children}</a>;
    return <>
      <InsideImageLink.Provider value={true}>{link}</InsideImageLink.Provider>
      {target && path && imageFile.test(path) && !node?.children.some(child => child.type === 'element' && child.tagName === 'img') &&
        <ChatImage source={target} name={path.split('/').pop() || 'Image'} fileTarget={target} />}
    </>;
  },
  table: ({ node: _node, children, ...props }) => (
    <div className="markdown-table-wrap">
      <table {...props}>{children}</table>
    </div>
  ),
};

const remarkPlugins = [remarkGfm, remarkMath];
const highlight = rehypeHighlight({ detect: true, plainText: ['math'] });
const rehypePlugins = [() => highlight];
const MarkdownSlice = React.memo(({ source }: { source: string }) => (
  <ReactMarkdown urlTransform={transcriptUrl} remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={markdownComponents}>
    {source}
  </ReactMarkdown>
));

// Both the live slice and its frozen successor use the same parent, key and
// component type. Committing a block must not remount its existing KaTeX DOM.
const MessageSlice = React.memo(({ source, defer = false, track }: { source: string; defer?: boolean; track: boolean }) => (
  <div className={track ? 'markdown-slice' : 'markdown-slice markdown-flow'} ref={track ? trackOffscreen : undefined}>
    <HistoryContent defer={defer} source={source}>
      <TrackIndividualPlates.Provider value={source.length > 6000}>
        <MarkdownSlice source={source} />
      </TrackIndividualPlates.Provider>
    </HistoryContent>
  </div>
));

export const MessageMarkdown = React.memo(({ text }: { text: string }) => {
  const processed = useMemo(() => normalizeMathDelimiters(text), [text]);
  const cache = useRef<MarkdownChunks | undefined>(undefined);
  const chunks = useMemo(() => splitMarkdown(processed, cache.current), [processed]);
  cache.current = chunks;
  const fixed = useMemo(() => chunks.blocks.map((source, i) => (
    <MessageSlice key={i} source={source} track defer={chunks.blocks.length > 4 && i < chunks.blocks.length - 1} />
  )), [chunks.blocks]);
  return [...fixed, <MessageSlice key={fixed.length} track={fixed.length > 0} source={processed.slice(chunks.prefix.length)} />];
});

interface AssistantMessageProps {
  deferHistory?: boolean;
  id: string;
  text: string;
  streaming?: boolean;
  startedAt: number;
  completedAt?: number;
  usage?: TurnUsage;
  verb?: ThinkingVerb;
  theme?: ThemeId;
}

export const AssistantMessageBlock = React.memo(({
  deferHistory = false,
  id,
  text,
  streaming = false,
  startedAt,
  completedAt,
  usage,
  verb,
  theme,
}: AssistantMessageProps) => {
  const [copiedAll, setCopiedAll] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const resolvedVerb = useMemo(() => resolveVerbForTheme(verb, id, theme), [verb, id, theme]);
  const durationLabel = completedAt ? formatVerbDuration(completedAt - startedAt) : null;

  const handleCopyMarkdown = () => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedAll(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedAll(false);
        }, 1500);
      })
      .catch(() => {});
  };

  return (
    <div className="tui-assistant-turn tty-entry" ref={trackOffscreen}>
      <span className="assistant-bullet" data-streaming={streaming} aria-hidden="true">
        ●
      </span>
      <div className="assistant-body">
        <div className="assistant-markdown">
          <HistoryContent defer={deferHistory} source={text}><MessageMarkdown text={text} /></HistoryContent>
          {streaming && <span className="stream-cursor" aria-hidden="true" />}
        </div>

        {!streaming && (durationLabel || usage) && (
          <div className="turn-telemetry tabular">
            {durationLabel && (
              <span style={{ color: 'var(--fg-secondary)' }}>
                ✦ {resolvedVerb.past} for {durationLabel}
              </span>
            )}
            {usage?.inputTokens !== undefined && (
              <span>│ ↑{formatCompactNum(usage.inputTokens)} in</span>
            )}
            {usage?.cachedReadTokens ? (
              <span style={{ color: 'var(--ansi-green)' }}>
                │ ⚡{formatCompactNum(usage.cachedReadTokens)} cache
              </span>
            ) : null}
            {usage?.thoughtTokens ? (
              <span style={{ color: 'var(--ansi-violet)' }}>
                │ ◈{formatCompactNum(usage.thoughtTokens)} think
              </span>
            ) : null}
            {usage?.outputTokens !== undefined && (
              <span>│ ↓{formatCompactNum(usage.outputTokens)} out</span>
            )}
            <button
              type="button"
              className="tui-copy-btn"
              data-copied={copiedAll}
              onClick={handleCopyMarkdown}
              style={{ marginLeft: 'auto' }}
            >
              <span>{copiedAll ? '[COPIED]' : '[COPY MD]'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
