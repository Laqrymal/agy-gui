import { app, BrowserWindow, dialog, Menu, nativeImage, shell, Tray } from 'electron';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pathContextMenu from './path-context-menu.cjs';
import { installWindowAppearance, windowAppearanceOptions } from './window-appearance.mjs';
import { startAgyServer } from '../dist-server/server/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');

const authToken = randomBytes(32).toString('hex');
let openingWindow = null;
let quitting = false;
let mainWindow = null;
let runningServer = null;
let tray = null;

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              {
                label: 'Settings…',
                accelerator: 'Cmd+,',
                click: () => {
                  void dispatchTrayAction('open-settings');
                },
              },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }, { type: 'separator' }, { role: 'close' }] : [{ role: 'close' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  if (!openingWindow) openingWindow = openWindow().finally(() => { openingWindow = null; });
  return openingWindow;
}

async function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    await createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  if (process.platform === 'darwin') {
    app.focus({ steal: true });
  }
  mainWindow.focus();
  return mainWindow;
}

async function toggleMainWindowFromTray() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    await focusMainWindow();
    return;
  }
  if (!mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused()) {
    await focusMainWindow();
  } else {
    mainWindow.hide();
  }
}

async function dispatchTrayAction(action) {
  const win = await focusMainWindow();
  if (!win || win.isDestroyed()) return;
  const send = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('agy:tray-action', action);
    }
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

function buildTrayMenu() {
  const winVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  return Menu.buildFromTemplate([
    {
      label: winVisible ? 'Hide AGY' : 'Show AGY',
      click: () => {
        if (winVisible && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
        } else {
          void focusMainWindow();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'New Conversation',
      click: () => void dispatchTrayAction('new-session'),
    },
    {
      label: 'Command Palette…',
      click: () => void dispatchTrayAction('command-palette'),
    },
    {
      label: 'Inspector',
      submenu: [
        { label: 'Observatory Scope', click: () => void dispatchTrayAction('inspector:scope') },
        { label: 'Git Diff', click: () => void dispatchTrayAction('inspector:diff') },
        { label: 'Context Window', click: () => void dispatchTrayAction('inspector:context') },
        { label: 'Account Usage', click: () => void dispatchTrayAction('inspector:usage') },
        { label: 'Keyboard Shortcuts', click: () => void dispatchTrayAction('inspector:shortcuts') },
      ],
    },
    {
      label: 'Toggle Left Sidebar',
      click: () => void dispatchTrayAction('toggle-left-sidebar'),
    },
    {
      label: 'Toggle Right Sidebar',
      click: () => void dispatchTrayAction('toggle-right-sidebar'),
    },
    { type: 'separator' },
    {
      label: 'Settings…',
      click: () => void dispatchTrayAction('open-settings'),
    },
    { type: 'separator' },
    {
      label: 'Quit AGY',
      click: () => app.quit(),
    },
  ]);
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, 'trayTemplate.png');
  const icon = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }
  tray = new Tray(icon);
  tray.setToolTip('AGY — Antigravity Terminal');
  tray.on('right-click', () => {
    tray?.popUpContextMenu(buildTrayMenu());
  });
  tray.on('click', (event) => {
    if (event.ctrlKey) {
      tray?.popUpContextMenu(buildTrayMenu());
      return;
    }
    void toggleMainWindowFromTray();
  });
}

async function openWindow() {
  const distDir = path.join(APP_ROOT, 'dist');
  const defaultCwd = process.env.AGY_GUI_CWD || os.homedir();

  if (!runningServer) {
    runningServer = await startAgyServer({
      port: 0, // Bind to a free ephemeral loopback port automatically
      authToken,
      distDir,
      defaultCwd,
      pickFolder: async () => {
        const result = await dialog.showOpenDialog(mainWindow || undefined, {
          title: 'Add Antigravity Workspace Folder',
          properties: ['openDirectory', 'createDirectory'],
        });
        if (result.canceled || result.filePaths.length === 0) return null;
        return result.filePaths[0];
      },
    });
  }

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    title: 'AGY',
    ...windowAppearanceOptions,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 12, y: 9 } : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;

  win.once('ready-to-show', () => {
    win.show();
  });

  const allowedOrigin = new URL(runningServer.url).origin;
  installWindowAppearance(win, allowedOrigin);
  pathContextMenu.installPathContextMenus(win, allowedOrigin);
  function parseUrl(url) {
    try { return new URL(url); } catch { return null; }
  }
  function openExternalHttp(parsed) {
    if (parsed && ['https:', 'http:'].includes(parsed.protocol) && parsed.origin !== allowedOrigin) {
      void shell.openExternal(parsed.href).catch(() => {});
    }
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalHttp(parseUrl(url));
    return { action: 'deny' };
  });
  function guardNavigation(event, url) {
    const parsed = parseUrl(event.url ?? url);
    if (parsed?.origin === allowedOrigin) return;
    event.preventDefault();
    openExternalHttp(parsed);
  }
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);

  const session = win.webContents.session;
  // Cookies are scoped by hostname, not port. A Markdown image on another
  // loopback port must not receive the bridge credential.
  const wsOrigin = allowedOrigin.replace('http:', 'ws:');
  session.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    const origin = parseUrl(details.url)?.origin;
    if (origin !== allowedOrigin && origin !== wsOrigin) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() !== 'cookie') continue;
        const retained = headers[key].split(';').filter((c) => !c.trim().startsWith('agy_session='));
        if (retained.length) headers[key] = retained.join(';');
        else delete headers[key];
      }
    }
    callback({ requestHeaders: headers });
  });
  await session.cookies.set({
    url: runningServer.url, name: 'agy_session', value: authToken,
    httpOnly: true, sameSite: 'strict', path: '/',
  });

  win.on('close', (event) => {
    if (quitting || process.platform !== 'darwin') return;
    event.preventDefault();
    if (win.isFullScreen()) {
      win.once('leave-full-screen', () => {
        if (!quitting && !win.isDestroyed()) win.hide();
      });
      win.setFullScreen(false);
    } else {
      win.hide();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  await win.loadURL(runningServer.url);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady() && !quitting) {
      void focusMainWindow();
    }
  });

  app.whenReady().then(async () => {
    app.setName('AGY');
    buildAppMenu();
    createTray();
    await createWindow();

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow();
      } else {
        await focusMainWindow();
      }
    });
  });

  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (!runningServer) return;
    event.preventDefault();
    const deadline = setTimeout(() => app.exit(0), 3000);
    void runningServer.stop().finally(() => {
      clearTimeout(deadline);
      app.exit(0);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
