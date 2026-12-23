import { app, BrowserWindow, dialog, Menu, nativeImage, session, shell, Tray } from 'electron';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pathContextMenu from './path-context-menu.cjs';
import electronI18n from './i18n.cjs';
import { installWindowAppearance, windowAppearanceOptions } from './window-appearance.mjs';
import { startAgyServer } from '../dist-server/server/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const ALLOWED_WEB_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);
const MAX_PENDING_TRAY_ACTIONS = 32;

const authToken = randomBytes(32).toString('hex');
let openingWindow = null;
let quitting = false;
let mainWindow = null;
let runningServer = null;
let tray = null;
let trayRendererReady = false;
let pendingTrayActions = [];
const hidingFromFullscreen = new WeakSet();

function runGuarded(label, promise) {
  void Promise.resolve(promise).catch((err) => {
    console.error(`[AGY] ${label}:`, err);
  });
}

function installSessionPermissions() {
  const isAllowedOrigin = (originOrUrl) => {
    if (!runningServer || !originOrUrl) return false;
    try {
      return new URL(originOrUrl).origin === new URL(runningServer.url).origin;
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingOrigin = details?.requestingUrl || webContents.getURL();
    callback(ALLOWED_WEB_PERMISSIONS.has(permission) && isAllowedOrigin(requestingOrigin));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const origin = requestingOrigin || webContents?.getURL();
    return ALLOWED_WEB_PERMISSIONS.has(permission) && isAllowedOrigin(origin);
  });
}

function hideWindow(win) {
  if (!win || win.isDestroyed()) return;
  if (process.platform === 'darwin' && win.isFullScreen()) {
    if (hidingFromFullscreen.has(win)) return;
    hidingFromFullscreen.add(win);
    win.once('leave-full-screen', () => {
      hidingFromFullscreen.delete(win);
      if (!quitting && !win.isDestroyed()) win.hide();
    });
    win.setFullScreen(false);
  } else {
    win.hide();
  }
}

function flushPendingTrayActions(win) {
  if (!win || win.isDestroyed() || !trayRendererReady || pendingTrayActions.length === 0) return;
  const queued = pendingTrayActions.splice(0);
  for (const action of queued) {
    if (win.isDestroyed()) break;
    win.webContents.send('agy:tray-action', action);
  }
}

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
                label: electronI18n.t('menu.settings'),
                accelerator: 'Cmd+,',
                click: () => {
                  runGuarded('menu open-settings', dispatchTrayAction('open-settings'));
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
      label: electronI18n.t('menu.edit'),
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
      label: electronI18n.t('menu.view'),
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
      label: electronI18n.t('menu.window'),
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
  if (quitting) return Promise.resolve(null);
  if (!openingWindow) {
    openingWindow = openWindow().finally(() => {
      openingWindow = null;
    });
  }
  return openingWindow;
}

async function focusMainWindow() {
  if (quitting) return null;
  if (!mainWindow || mainWindow.isDestroyed()) {
    await createWindow();
  }
  if (quitting || !mainWindow || mainWindow.isDestroyed()) return null;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  if (process.platform === 'darwin') {
    app.focus({ steal: true });
  }
  mainWindow.focus();
  return mainWindow;
}

async function toggleMainWindowFromTray() {
  if (quitting) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    await focusMainWindow();
    return;
  }
  if (!mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused()) {
    await focusMainWindow();
  } else {
    hideWindow(mainWindow);
  }
}

async function dispatchTrayAction(action) {
  if (quitting) return;
  if (pendingTrayActions.length >= MAX_PENDING_TRAY_ACTIONS) {
    pendingTrayActions.shift();
  }
  pendingTrayActions.push(action);
  const win = await focusMainWindow();
  if (!win || win.isDestroyed()) return;
  if (trayRendererReady && !win.webContents.isLoading()) {
    flushPendingTrayActions(win);
  }
}

function buildTrayMenu() {
  const winVisible = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  );
  return Menu.buildFromTemplate([
    {
      label: winVisible ? electronI18n.t('tray.hide') : electronI18n.t('tray.show'),
      click: () => {
        if (winVisible && mainWindow && !mainWindow.isDestroyed()) {
          hideWindow(mainWindow);
        } else {
          runGuarded('tray show', focusMainWindow());
        }
      },
    },
    { type: 'separator' },
    {
      label: electronI18n.t('tray.newSession'),
      click: () => runGuarded('tray new-session', dispatchTrayAction('new-session')),
    },
    {
      label: electronI18n.t('tray.commandPalette'),
      click: () => runGuarded('tray command-palette', dispatchTrayAction('command-palette')),
    },
    {
      label: electronI18n.t('tray.inspector'),
      submenu: [
        { label: electronI18n.t('tray.scope'), click: () => runGuarded('tray inspector:scope', dispatchTrayAction('inspector:scope')) },
        { label: electronI18n.t('tray.diff'), click: () => runGuarded('tray inspector:diff', dispatchTrayAction('inspector:diff')) },
        { label: electronI18n.t('tray.context'), click: () => runGuarded('tray inspector:context', dispatchTrayAction('inspector:context')) },
        { label: electronI18n.t('tray.usage'), click: () => runGuarded('tray inspector:usage', dispatchTrayAction('inspector:usage')) },
        { label: electronI18n.t('tray.shortcuts'), click: () => runGuarded('tray inspector:shortcuts', dispatchTrayAction('inspector:shortcuts')) },
      ],
    },
    {
      label: electronI18n.t('tray.toggleLeft'),
      click: () => runGuarded('tray toggle-left-sidebar', dispatchTrayAction('toggle-left-sidebar')),
    },
    {
      label: electronI18n.t('tray.toggleRight'),
      click: () => runGuarded('tray toggle-right-sidebar', dispatchTrayAction('toggle-right-sidebar')),
    },
    { type: 'separator' },
    {
      label: electronI18n.t('menu.settings'),
      click: () => runGuarded('tray open-settings', dispatchTrayAction('open-settings')),
    },
    { type: 'separator' },
    {
      label: electronI18n.t('tray.quit'),
      click: () => app.quit(),
    },
  ]);
}

function createTray() {
  if (tray || quitting) return;
  const iconPath = path.join(__dirname, 'trayTemplate.png');
  const icon = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }
  tray = new Tray(icon);
  tray.setToolTip(electronI18n.t('tray.tooltip'));
  tray.on('right-click', () => {
    tray?.popUpContextMenu(buildTrayMenu());
  });
  tray.on('click', (event) => {
    if (event.ctrlKey) {
      tray?.popUpContextMenu(buildTrayMenu());
      return;
    }
    runGuarded('tray toggle', toggleMainWindowFromTray());
  });
}

async function openWindow() {
  const distDir = path.join(APP_ROOT, 'dist');
  const defaultCwd = process.env.AGY_GUI_CWD || os.homedir();
  let win = null;

  try {
    if (quitting) return null;

    if (!runningServer) {
      runningServer = await startAgyServer({
        port: 0, // Bind to a free ephemeral loopback port automatically
        authToken,
        distDir,
        defaultCwd,
        pickFolder: async () => {
          const dialogOptions = {
            title: electronI18n.t('dialog.addWorkspace'),
            properties: ['openDirectory', 'createDirectory'],
          };
          const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
          const result = parent
            ? await dialog.showOpenDialog(parent, dialogOptions)
            : await dialog.showOpenDialog(dialogOptions);
          if (result.canceled || result.filePaths.length === 0) return null;
          return result.filePaths[0];
        },
      });
    }

    if (quitting) return null;

    trayRendererReady = false;
    win = new BrowserWindow({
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

    let readyToShow = false;
    win.once('ready-to-show', () => {
      readyToShow = true;
      if (!quitting && !win.isDestroyed() && mainWindow === win) {
        win.show();
      }
    });

    const allowedOrigin = new URL(runningServer.url).origin;
    installWindowAppearance(win, allowedOrigin);
    pathContextMenu.installPathContextMenus(win, allowedOrigin, () => {
      buildAppMenu();
      tray?.setToolTip(electronI18n.t('tray.tooltip'));
    });

    win.webContents.ipc.on('agy:tray-ready', (event) => {
      const frame = event.senderFrame;
      if (!frame || frame !== win.webContents.mainFrame || frame.origin !== allowedOrigin) return;
      trayRendererReady = true;
      flushPendingTrayActions(win);
    });

    win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        trayRendererReady = false;
      }
    });

    let lastCrashAt = 0;
    let rapidCrashes = 0;
    win.webContents.on('render-process-gone', (_event, details) => {
      if (quitting || win.isDestroyed() || details.reason === 'clean-exit') return;
      trayRendererReady = false;
      console.error('[AGY] Renderer process gone:', details);
      const now = Date.now();
      rapidCrashes = now - lastCrashAt < 30_000 ? rapidCrashes + 1 : 1;
      lastCrashAt = now;
      const reload = () => {
        if (!quitting && !win.isDestroyed() && runningServer) {
          runGuarded('reload after crash', win.loadURL(runningServer.url));
        }
      };
      if (rapidCrashes <= 2) {
        reload();
        return;
      }
      void dialog.showMessageBox(win, {
        type: 'error',
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
        cancelId: 1,
        message: 'The AGY interface crashed unexpectedly.',
        detail: `Reason: ${details.reason} (exit code ${details.exitCode})`,
      }).then(({ response }) => {
        if (response === 0) {
          rapidCrashes = 0;
          reload();
        } else {
          app.quit();
        }
      }).catch(() => {});
    });

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || quitting || win.isDestroyed() || mainWindow !== win) return;
      trayRendererReady = false;
      console.error('[AGY] Main frame failed to load:', { errorCode, errorDescription, validatedURL });
      void dialog.showMessageBox(win, {
        type: 'error',
        buttons: ['Retry', 'Dismiss'],
        defaultId: 0,
        cancelId: 1,
        message: 'AGY could not load its workspace interface.',
        detail: `${errorDescription} (${errorCode})`,
      }).then(({ response }) => {
        if (response === 0 && !quitting && !win.isDestroyed() && runningServer) {
          runGuarded('retry failed load', win.loadURL(runningServer.url));
        }
      }).catch(() => {});
    });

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

    const winSession = win.webContents.session;
    // Cookies are scoped by hostname, not port. A Markdown image on another
    // loopback port must not receive the bridge credential.
    const wsOrigin = allowedOrigin.replace('http:', 'ws:');
    winSession.webRequest.onBeforeSendHeaders((details, callback) => {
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
    await winSession.cookies.set({
      url: runningServer.url, name: 'agy_session', value: authToken,
      httpOnly: true, sameSite: 'strict', path: '/',
    });

    if (quitting || win.isDestroyed()) {
      if (!win.isDestroyed()) win.destroy();
      return null;
    }

    win.on('close', (event) => {
      if (quitting || process.platform !== 'darwin') return;
      event.preventDefault();
      hideWindow(win);
    });

    win.on('closed', () => {
      if (mainWindow === win) {
        mainWindow = null;
        trayRendererReady = false;
      }
    });

    await win.loadURL(runningServer.url);

    if (quitting || win.isDestroyed()) {
      if (!win.isDestroyed()) win.destroy();
      return null;
    }

    mainWindow = win;
    if (readyToShow && !win.isDestroyed()) {
      win.show();
    }
    flushPendingTrayActions(win);
    return win;
  } catch (err) {
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    if (mainWindow === win) {
      mainWindow = null;
      trayRendererReady = false;
    }
    throw err;
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady() && !quitting) {
      runGuarded('second-instance focus', focusMainWindow());
    }
  });

  app.whenReady().then(async () => {
    try {
      app.setName('AGY');
      buildAppMenu();
      installSessionPermissions();

      app.on('activate', () => {
        if (quitting) return;
        const action = BrowserWindow.getAllWindows().length === 0 ? createWindow() : focusMainWindow();
        runGuarded('activate window', action);
      });

      await createWindow();
      if (!quitting) {
        createTray();
      }
    } catch (err) {
      console.error('[AGY] Failed to start:', err);
      if (tray) {
        tray.destroy();
        tray = null;
      }
      if (!quitting) {
        dialog.showErrorBox(
          'AGY Failed to Start',
          err instanceof Error ? err.message : String(err)
        );
        app.quit();
      }
    }
  });

  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    pendingTrayActions = [];
    trayRendererReady = false;
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (!runningServer && !openingWindow) return;
    event.preventDefault();
    const deadline = setTimeout(() => app.exit(0), 3000);
    const shutdown = async () => {
      if (openingWindow) {
        try {
          await openingWindow;
        } catch {
          // Ignore startup failure during shutdown; still stop server if initialized.
        }
      }
      const server = runningServer;
      runningServer = null;
      if (server) {
        await server.stop();
      }
    };
    void shutdown()
      .catch((err) => {
        console.error('[AGY] Error stopping server on quit:', err);
      })
      .finally(() => {
        clearTimeout(deadline);
        app.quit();
      });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
