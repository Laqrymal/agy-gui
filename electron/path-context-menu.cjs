const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { buildOpenWithSubmenu, listOpenWithApps } = require('./open-with.cjs');

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function isSafePathValue(value) {
  return typeof value === 'string' && value.length > 0 && !CONTROL_CHARS.test(value) && !value.startsWith('//');
}

function isSafeAbsolutePath(value) {
  return isSafePathValue(value) && path.isAbsolute(value);
}

function parseHttpUrl(value) {
  if (typeof value !== 'string' || !value || CONTROL_CHARS.test(value) || !URL.canParse(value)) return null;
  const parsed = new URL(value);
  return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
}

function pathExists(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

function resolveFileLink(target, cwd) {
  if (typeof target !== 'string' || !isSafeAbsolutePath(cwd)) return null;
  if (!target || CONTROL_CHARS.test(target) || /^(?:[?#]|\/\/)/.test(target)) return null;
  let local;
  try {
    if (/^file:\//i.test(target)) {
      local = fileURLToPath(target);
    } else {
      if (/^[a-z][a-z\d+.\-]*:/i.test(target)) return null;
      local = decodeURIComponent(target.split(/[?#]/, 1)[0]);
    }
  } catch {
    return null;
  }
  if (!isSafePathValue(local)) return null;
  if (local.startsWith('~/')) return path.join(os.homedir(), local.slice(2));
  return path.resolve(cwd, local);
}

function installPathContextMenus(win, origin) {
  const { clipboard, Menu, shell } = require('electron');
  const { saveImageAs } = require('./save-image.cjs');
  let popupSeq = 0;

  const isAppFrame = ({ senderFrame: frame }) =>
    frame && frame === win.webContents.mainFrame && frame.origin === origin;
  const revealItem = (target, enabled = true) => ({
    label: process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Manager',
    enabled,
    click: () => shell.showItemInFolder(target),
  });
  const openExternal = (href) => {
    void shell.openExternal(href).catch(() => {});
  };
  const openLocal = (target) => {
    void shell.openPath(target).catch(() => {});
  };
  const fileItems = (file, apps, exists) => [
    { label: 'Open', enabled: exists, click: () => openLocal(file) },
    ...(process.platform === 'darwin'
      ? [{ label: 'Open With', enabled: exists, submenu: buildOpenWithSubmenu(win, file, apps, exists) }]
      : []),
    { type: 'separator' },
    { label: 'Copy File Path', click: () => clipboard.writeText(file) },
    { label: 'Copy Enclosing Folder Path', click: () => clipboard.writeText(path.dirname(file)) },
    { label: 'Copy File Name', click: () => clipboard.writeText(path.basename(file)) },
    { type: 'separator' },
    revealItem(file, exists),
  ];

  async function popupWithApps(target, buildTemplate) {
    const seq = ++popupSeq;
    const exists = pathExists(target);
    const apps = exists && process.platform === 'darwin' ? await listOpenWithApps(target) : [];
    if (seq !== popupSeq || win.isDestroyed()) return;
    Menu.buildFromTemplate(buildTemplate(apps, exists)).popup({ window: win });
  }

  win.webContents.ipc.on('agy:copy-image-at', (event, x, y) => {
    if (!isAppFrame(event) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const zoom = win.webContents.getZoomFactor();
    win.webContents.copyImageAt(Math.round(x * zoom), Math.round(y * zoom));
  });

  win.webContents.ipc.on('agy:url-menu', (event, rawUrl, linkText) => {
    if (!isAppFrame(event)) return;
    const parsed = parseHttpUrl(rawUrl);
    if (!parsed || parsed.origin === origin) return;
    const label = typeof linkText === 'string' ? linkText.trim() : '';
    const items = [
      { label: 'Open in Browser', click: () => openExternal(parsed.href) },
      { type: 'separator' },
      { label: 'Copy URL', click: () => clipboard.writeText(parsed.href) },
      ...(label && label !== parsed.href
        ? [{ label: 'Copy Link Text', click: () => clipboard.writeText(label) }]
        : []),
    ];
    ++popupSeq;
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.ipc.on('agy:image-menu', (event, source, alt) => {
    if (!isAppFrame(event) || typeof source !== 'string' || typeof alt !== 'string') return;
    let file, remoteUrl = null, name = alt || 'image';
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(source)) {
      const url = parseHttpUrl(source);
      if (!url) return;
      if (url.origin === origin && url.pathname === '/api/workspace/image') {
        const target = url.searchParams.get('path'), cwd = url.searchParams.get('cwd');
        if (isSafePathValue(target) && isSafeAbsolutePath(cwd)) {
          file = target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(cwd, target);
          name = path.basename(file);
        }
      } else {
        remoteUrl = url.href;
        if (path.extname(url.pathname)) {
          try { name = decodeURIComponent(path.basename(url.pathname)); } catch { /* keep alt text */ }
        }
      }
    }
    const baseItems = [
      { label: 'Copy Image', click: () => event.reply('agy:copy-chat-image', source) },
      { label: 'Save Image As…', click: () => saveImageAs(win, source, name, origin) },
    ];
    if (file) {
      void popupWithApps(file, (apps, exists) => [
        ...baseItems,
        { type: 'separator' },
        ...fileItems(file, apps, exists),
      ]);
      return;
    }
    if (remoteUrl) {
      ++popupSeq;
      Menu.buildFromTemplate([
        ...baseItems,
        { type: 'separator' },
        { label: 'Open Image in Browser', click: () => openExternal(remoteUrl) },
        { label: 'Copy Image URL', click: () => clipboard.writeText(remoteUrl) },
      ]).popup({ window: win });
      return;
    }
    ++popupSeq;
    Menu.buildFromTemplate(baseItems).popup({ window: win });
  });

  win.webContents.ipc.on('agy:file-link-menu', (event, target, cwd) => {
    if (!isAppFrame(event)) return;
    const file = resolveFileLink(target, cwd);
    if (!file) return;
    void popupWithApps(file, (apps, exists) => fileItems(file, apps, exists));
  });

  win.webContents.ipc.on('agy:workspace-menu', (event, workspace) => {
    if (!isAppFrame(event)) return;
    // Workspace paths are already plain filesystem paths, not Markdown URLs.
    if (!isSafeAbsolutePath(workspace)) return;
    void popupWithApps(workspace, (apps, exists) => [
      { label: 'Open Folder', enabled: exists, click: () => openLocal(workspace) },
      ...(process.platform === 'darwin'
        ? [{ label: 'Open With', enabled: exists, submenu: buildOpenWithSubmenu(win, workspace, apps, exists) }]
        : []),
      { type: 'separator' },
      { label: 'Copy Workspace Path', click: () => clipboard.writeText(workspace) },
      { type: 'separator' },
      revealItem(workspace, exists),
    ]);
  });

  win.webContents.ipc.on('agy:tex-menu', (event, tex, isDisplay, hasSelection, source) => {
    if (!isAppFrame(event)) return;
    if (typeof tex !== 'string' || !tex || tex.length > 200_000) return;
    const display = Boolean(isDisplay);
    const role = source === 'user' || source === 'assistant' ? source : undefined;
    const delimited = display
      ? (tex.includes('\n') ? `$$\n${tex}\n$$` : `$$${tex}$$`)
      : `$${tex}$`;
    const items = [
      ...(hasSelection ? [
        { label: 'Copy Selection', click: () => win.webContents.copy() },
        { label: 'Quote Selection', click: () => event.reply('agy:quote-selection') },
        { type: 'separator' },
      ] : []),
      { label: 'Copy TeX', click: () => clipboard.writeText(tex) },
      { label: display ? 'Copy TeX ($$…$$)' : 'Copy TeX ($…$)', click: () => clipboard.writeText(delimited) },
      { type: 'separator' },
      { label: 'Quote Formula', click: () => event.reply('agy:quote-text', delimited, role) },
    ];
    ++popupSeq;
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.ipc.on('agy:selection-menu', (event) => {
    if (!isAppFrame(event)) return;
    ++popupSeq;
    Menu.buildFromTemplate([
      { label: 'Copy', click: () => win.webContents.copy() },
      { label: 'Quote Selection', click: () => event.reply('agy:quote-selection') },
    ]).popup({ window: win });
  });
}

module.exports = { installPathContextMenus, resolveFileLink, parseHttpUrl };
