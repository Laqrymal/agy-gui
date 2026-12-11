const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function isSafePathValue(value) {
  return typeof value === 'string' && value.length > 0 && !CONTROL_CHARS.test(value) && !value.startsWith('//');
}

function isSafeAbsolutePath(value) {
  return isSafePathValue(value) && path.isAbsolute(value);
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
  const isAppFrame = ({ senderFrame: frame }) =>
    frame && frame === win.webContents.mainFrame && frame.origin === origin;
  const revealItem = (target) => ({
    label: process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Manager',
    click: () => shell.showItemInFolder(target),
  });
  const fileItems = file => [
    { label: 'Copy File Path', click: () => clipboard.writeText(file) },
    { label: 'Copy Enclosing Folder Path', click: () => clipboard.writeText(path.dirname(file)) },
    { type: 'separator' },
    revealItem(file),
  ];

  win.webContents.ipc.on('agy:copy-image-at', (event, x, y) => {
    if (!isAppFrame(event) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const zoom = win.webContents.getZoomFactor();
    win.webContents.copyImageAt(Math.round(x * zoom), Math.round(y * zoom));
  });

  win.webContents.ipc.on('agy:image-menu', (event, source, alt) => {
    if (!isAppFrame(event) || typeof source !== 'string' || typeof alt !== 'string') return;
    let file, name = alt || 'image';
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(source)) {
      if (!URL.canParse(source)) return;
      const url = new URL(source);
      if (!['https:', 'http:'].includes(url.protocol)) return;
      if (url.origin === origin && url.pathname === '/api/workspace/image') {
        const target = url.searchParams.get('path'), cwd = url.searchParams.get('cwd');
        if (isSafePathValue(target) && isSafeAbsolutePath(cwd)) {
          file = target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(cwd, target);
          name = path.basename(file);
        }
      } else if (path.extname(url.pathname)) {
        try { name = decodeURIComponent(path.basename(url.pathname)); } catch { /* keep alt text */ }
      }
    }
    Menu.buildFromTemplate([
      { label: 'Copy Image', click: () => event.reply('agy:copy-chat-image', source) },
      { label: 'Save Image As…', click: () => saveImageAs(win, source, name, origin) },
      ...(file ? [{ type: 'separator' }, ...fileItems(file)] : []),
    ]).popup({ window: win });
  });

  win.webContents.ipc.on('agy:file-link-menu', (event, target, cwd) => {
    if (!isAppFrame(event)) return;
    const file = resolveFileLink(target, cwd);
    if (!file) return;
    Menu.buildFromTemplate(fileItems(file)).popup({ window: win });
  });

  win.webContents.ipc.on('agy:workspace-menu', (event, workspace) => {
    if (!isAppFrame(event)) return;
    // Workspace paths are already plain filesystem paths, not Markdown URLs.
    if (!isSafeAbsolutePath(workspace)) return;
    Menu.buildFromTemplate([
      { label: 'Copy Workspace Path', click: () => clipboard.writeText(workspace) },
      { type: 'separator' },
      revealItem(workspace),
    ]).popup({ window: win });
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
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.ipc.on('agy:selection-menu', (event) => {
    if (!isAppFrame(event)) return;
    Menu.buildFromTemplate([
      { label: 'Copy', click: () => win.webContents.copy() },
      { label: 'Quote Selection', click: () => event.reply('agy:quote-selection') },
    ]).popup({ window: win });
  });
}

module.exports = { installPathContextMenus, resolveFileLink };
