export interface CopyTexPayload {
  plain: string;
  html: string;
}

const DOUBLE_BREAK_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'TABLE',
  'UL',
  'OL',
  'SECTION',
  'ARTICLE',
]);

const SINGLE_BREAK_TAGS = new Set(['DIV', 'LI', 'TR', 'DT', 'DD', 'HEADER', 'FOOTER']);

export function formatTexWithDelimiters(tex: string, display: boolean): string {
  const clean = tex.trim();
  if (!display) return `$${clean}$`;
  return clean.includes('\n') ? `$$\n${clean}\n$$` : `$$${clean}$$`;
}

export function extractKatexAnnotation(katexRoot: Element): string | null {
  const ann =
    katexRoot.querySelector('annotation[encoding="application/x-tex"]') ??
    katexRoot.querySelector('.katex-mathml annotation');
  return ann?.textContent ?? null;
}

export function closestKatexRoot(node: Node | null): Element | null {
  if (!node) return null;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return null;
  return el.closest('.katex-display') ?? el.closest('.katex');
}

function closestElement(node: Node | null, selector: string): Element | null {
  if (!node) return null;
  const el = node instanceof Element ? node : node.parentElement;
  return el ? el.closest(selector) : null;
}

function hasTextAfterOffset(root: Element, container: Node, offset: number): boolean {
  const probe = root.ownerDocument.createRange();
  probe.selectNodeContents(root);
  probe.setStart(container, offset);
  return probe.toString().length > 0;
}

function hasTextBeforeOffset(root: Element, container: Node, offset: number): boolean {
  const probe = root.ownerDocument.createRange();
  probe.selectNodeContents(root);
  probe.setEnd(container, offset);
  return probe.toString().length > 0;
}

/**
 * Clones a DOM Range and expands start/end boundaries that land inside a
 * rendered KaTeX element so the full enclosing `.katex-display` or `.katex`
 * (including its `<annotation>` TeX source) is captured without mutating the
 * user's live selection.
 */
export function expandRangeToKatex(range: Range): Range {
  const cloned = range.cloneRange();
  const startRoot = closestKatexRoot(cloned.startContainer);
  const endRoot = closestKatexRoot(cloned.endContainer);

  if (startRoot) {
    if (
      startRoot === endRoot ||
      hasTextAfterOffset(startRoot, cloned.startContainer, cloned.startOffset)
    ) {
      cloned.setStartBefore(startRoot);
    } else {
      cloned.setStartAfter(startRoot);
    }
  }

  if (endRoot) {
    if (
      startRoot === endRoot ||
      hasTextBeforeOffset(endRoot, cloned.endContainer, cloned.endOffset)
    ) {
      cloned.setEndAfter(endRoot);
    } else {
      cloned.setEndBefore(endRoot);
    }
  }

  return cloned;
}

function replaceKatexWithTex(fragment: DocumentFragment): boolean {
  let replaced = false;

  // Replace display equations first so they keep $$...$$ delimiters and block spacing.
  for (const displayEl of Array.from(fragment.querySelectorAll('.katex-display'))) {
    const tex = extractKatexAnnotation(displayEl);
    if (tex === null) continue;
    const marker = fragment.ownerDocument.createElement('span');
    marker.setAttribute('data-copy-tex-block', 'true');
    marker.textContent = formatTexWithDelimiters(tex, true);
    displayEl.replaceWith(marker);
    replaced = true;
  }

  // Replace remaining inline .katex elements.
  for (const inlineEl of Array.from(fragment.querySelectorAll('.katex'))) {
    const tex = extractKatexAnnotation(inlineEl);
    if (tex === null) continue;
    inlineEl.replaceWith(
      fragment.ownerDocument.createTextNode(formatTexWithDelimiters(tex, false))
    );
    replaced = true;
  }

  return replaced;
}

function serializeFragmentToPlainText(root: Node, initialPreserveWs = false): string {
  let out = '';
  let pendingBreak = 0; // 0 = none, 1 = '\n', 2 = '\n\n'
  let hasContent = false;

  const requestBreak = (level: 1 | 2) => {
    if (!hasContent) return;
    if (level > pendingBreak) pendingBreak = level;
  };

  const flushBreak = () => {
    if (pendingBreak > 0 && hasContent) {
      out += pendingBreak === 2 ? '\n\n' : '\n';
    }
    pendingBreak = 0;
  };

  const walk = (node: Node, preserveWs: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let text = node.textContent ?? '';
      if (!text) return;
      if (!preserveWs) {
        text = text.replace(/\s+/g, ' ');
        if (
          text === ' ' &&
          (!hasContent ||
            pendingBreak > 0 ||
            out.endsWith(' ') ||
            out.endsWith('\n') ||
            out.endsWith('\t'))
        ) {
          return;
        }
      }
      flushBreak();
      out += text;
      hasContent = true;
      return;
    }

    if (
      node.nodeType !== Node.ELEMENT_NODE &&
      node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
    ) {
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (
        el.getAttribute('aria-hidden') === 'true' &&
        !el.hasAttribute('data-copy-tex-block')
      ) {
        return;
      }
      const tag = el.tagName;
      if (tag === 'BR') {
        if (preserveWs) {
          flushBreak();
          out += '\n';
          hasContent = true;
        } else {
          requestBreak(1);
        }
        return;
      }

      const isTexBlock = el.hasAttribute('data-copy-tex-block');
      const isDouble = isTexBlock || DOUBLE_BREAK_TAGS.has(tag);
      const isSingle = !isDouble && SINGLE_BREAK_TAGS.has(tag);

      if (isDouble) requestBreak(2);
      else if (isSingle) requestBreak(1);

      const nextPreserveWs =
        preserveWs ||
        isTexBlock ||
        tag === 'PRE' ||
        el.classList.contains('tui-user-text');

      if (tag === 'TR') {
        let firstCell = true;
        for (const child of Array.from(el.childNodes)) {
          if (
            child.nodeType === Node.ELEMENT_NODE &&
            ((child as Element).tagName === 'TD' ||
              (child as Element).tagName === 'TH')
          ) {
            if (!firstCell) {
              flushBreak();
              out += '\t';
            }
            firstCell = false;
            walk(child, nextPreserveWs);
          } else {
            walk(child, nextPreserveWs);
          }
        }
      } else {
        for (const child of Array.from(el.childNodes)) {
          walk(child, nextPreserveWs);
        }
      }

      if (isDouble) requestBreak(2);
      else if (isSingle) requestBreak(1);
      return;
    }

    for (const child of Array.from(node.childNodes)) {
      walk(child, preserveWs);
    }
  };

  walk(root, initialPreserveWs);
  return initialPreserveWs ? out : out.trimEnd();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeFragmentToHtml(fragment: DocumentFragment): string {
  return Array.from(fragment.childNodes)
    .map((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        return escapeHtml(child.textContent ?? '');
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        return (child as Element).outerHTML ?? '';
      }
      return '';
    })
    .join('');
}

/**
 * Extracts a clipboard payload from the active selection when it includes one
 * or more rendered KaTeX formulas. Returns `null` when the selection contains
 * no KaTeX formulas so native browser copy runs untouched.
 */
export function buildCopyTexPayload(selection: Selection | null): CopyTexPayload | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  let anyKatex = false;

  for (let i = 0; i < selection.rangeCount; i++) {
    const rawRange = selection.getRangeAt(i);
    const expanded = expandRangeToKatex(rawRange);
    const fragment = expanded.cloneContents();
    const html = serializeFragmentToHtml(fragment);

    if (!fragment.querySelector('.katex, .katex-display')) {
      htmlParts.push(html);
      plainParts.push(rawRange.toString());
      continue;
    }

    if (replaceKatexWithTex(fragment)) {
      anyKatex = true;
      htmlParts.push(html);
      const preserveWs = Boolean(
        closestElement(expanded.commonAncestorContainer, 'pre, .tui-user-text')
      );
      plainParts.push(serializeFragmentToPlainText(fragment, preserveWs));
    } else {
      htmlParts.push(html);
      plainParts.push(rawRange.toString());
    }
  }

  if (!anyKatex) return null;

  return {
    plain: plainParts.join('\n'),
    html: htmlParts.join(''),
  };
}

/**
 * Extracts clean plain text from the active selection for quoting, replacing
 * any rendered KaTeX formulas with their $...$ / $$...$$ TeX source while
 * preserving paragraphs, lists, tables, and code blocks. Unlike
 * `buildCopyTexPayload`, this also returns plain selections without formulas.
 */
export function extractSelectionTextWithTex(selection: Selection | null): string | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const parts: string[] = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    const rawRange = selection.getRangeAt(i);
    const expanded = expandRangeToKatex(rawRange);
    const fragment = expanded.cloneContents();
    const preserveWs = Boolean(
      closestElement(expanded.commonAncestorContainer, 'pre, .tui-user-text')
    );

    if (fragment.querySelector('.katex, .katex-display')) {
      replaceKatexWithTex(fragment);
      parts.push(serializeFragmentToPlainText(fragment, preserveWs));
    } else {
      const text = serializeFragmentToPlainText(fragment, preserveWs);
      parts.push(text || rawRange.toString());
    }
  }

  const joined = parts.join('\n').trim();
  return joined.length > 0 ? joined : null;
}
