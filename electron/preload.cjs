const { contextBridge, ipcRenderer } = require('electron');

let imageContext;
ipcRenderer.on('agy:copy-chat-image', (_event, source) => {
  const img = imageContext?.image.deref();
  if (!img?.isConnected || img.currentSrc !== source) return;
  // The image can move while its menu is open, for example during streaming.
  let { x, y } = imageContext;
  if (document.elementFromPoint(x, y) !== img) {
    img.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const r = img.getBoundingClientRect();
    const clip = img.closest('.lightbox-stage, .transcript-scroll')?.getBoundingClientRect();
    x = (Math.max(0, clip?.left ?? 0, r.left) + Math.min(innerWidth, clip?.right ?? innerWidth, r.right)) / 2;
    y = (Math.max(0, clip?.top ?? 0, r.top) + Math.min(innerHeight, clip?.bottom ?? innerHeight, r.bottom)) / 2;
  }
  if (document.elementFromPoint(x, y) === img) ipcRenderer.send('agy:copy-image-at', x, y);
});

ipcRenderer.on('agy:quote-selection', () => {
  window.dispatchEvent(new CustomEvent('agy:quote-selection'));
});

function findHttpUrlAtPoint(x, y) {
  const range = document.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent || '';
  const re = /https?:\/\/[^\s<>"'`)\]]+/gi;
  let match;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0].replace(/[.,;:!?]+$/, '');
    const end = start + raw.length;
    if (range.startOffset >= start && range.startOffset <= end) {
      return raw;
    }
  }
  return null;
}

document.addEventListener('contextmenu', event => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  imageContext = undefined;
  const img = event.target;
  if (img instanceof HTMLImageElement && img.matches('.transcript-scroll .chat-image, .lightbox-img, .attachment-chip img, .swarm-reader-markdown .chat-image') &&
      img.complete && img.naturalWidth) {
    event.preventDefault();
    // Native context-menu events omit the source of large embedded images.
    imageContext = { image: new WeakRef(img), x: event.clientX, y: event.clientY };
    ipcRenderer.send('agy:image-menu', img.currentSrc, img.alt);
    return;
  }
  const row = event.target.closest('.sidebar-ws-list .ws-item[data-workspace-path]');
  if (row) {
    event.preventDefault();
    ipcRenderer.send('agy:workspace-menu', row.dataset.workspacePath);
    return;
  }
  const link = event.target.closest('.assistant-markdown :is(a, .chat-image-button)[data-file-target], .turn-diff-file-btn[data-file-target]');
  const workspace = link?.closest('.transcript-scroll')?.dataset.workspacePath;
  if (link && workspace) {
    event.preventDefault();
    ipcRenderer.send('agy:file-link-menu', link.dataset.fileTarget, workspace);
    return;
  }
  const anchor = event.target.closest('.transcript-scroll a[href], .swarm-reader-markdown a[href]');
  if (anchor && !anchor.dataset.fileTarget && /^https?:\/\//i.test(anchor.href)) {
    event.preventDefault();
    ipcRenderer.send('agy:url-menu', anchor.href, anchor.textContent?.trim() || '');
    return;
  }
  const texRoot = event.target.closest('.transcript-scroll .katex-display') ??
    event.target.closest('.transcript-scroll .katex');
  if (texRoot) {
    const ann = texRoot.querySelector('annotation[encoding="application/x-tex"]') ??
      texRoot.querySelector('.katex-mathml annotation');
    const tex = ann?.textContent?.trim();
    if (tex) {
      event.preventDefault();
      const sel = window.getSelection();
      const hasSelection = Boolean(sel && !sel.isCollapsed);
      const source = texRoot.closest('.tui-user-turn') ? 'user' : 'assistant';
      ipcRenderer.send('agy:tex-menu', tex, texRoot.classList.contains('katex-display'), hasSelection, source);
      return;
    }
  }
  const inTranscript = event.target.closest('.transcript-scroll, .swarm-reader-markdown');
  const sel = window.getSelection();
  const hasSelection = Boolean(sel && !sel.isCollapsed && sel.rangeCount > 0 &&
    inTranscript?.contains(sel.getRangeAt(0).startContainer) &&
    inTranscript?.contains(sel.getRangeAt(0).endContainer));
  if (inTranscript && !hasSelection && !event.target.closest('a')) {
    const bareUrl = findHttpUrlAtPoint(event.clientX, event.clientY);
    if (bareUrl) {
      event.preventDefault();
      ipcRenderer.send('agy:url-menu', bareUrl, bareUrl);
      return;
    }
  }
  if (inTranscript && !event.target.closest('a') && hasSelection) {
    event.preventDefault();
    ipcRenderer.send('agy:selection-menu');
  }
});

const trayListeners = new Set();
const pendingTrayActions = [];
ipcRenderer.on('agy:tray-action', (_event, action) => {
  if (trayListeners.size === 0) {
    if (pendingTrayActions.length >= 32) pendingTrayActions.shift();
    pendingTrayActions.push(action);
    return;
  }
  for (const listener of trayListeners) {
    listener(action);
  }
});

contextBridge.exposeInMainWorld('agyDesktop', {
  isDesktop: true,
  platform: process.platform,
  ...(process.platform === 'darwin' && {
    setWindowAppearance: (opacity, blur) => ipcRenderer.send('agy:window-appearance', opacity, blur),
  }),
  setLocale: (locale) => ipcRenderer.send('agy:set-locale', locale),
  onTrayAction: (cb) => {
    trayListeners.add(cb);
    if (pendingTrayActions.length > 0) {
      const queued = pendingTrayActions.splice(0);
      for (const action of queued) cb(action);
    }
    ipcRenderer.send('agy:tray-ready');
    return () => {
      trayListeners.delete(cb);
    };
  },
  onQuoteText: (cb) => {
    const handler = (_event, text, source) => cb(text, source);
    ipcRenderer.on('agy:quote-text', handler);
    return () => ipcRenderer.removeListener('agy:quote-text', handler);
  },
});
