// Test-only host for the shipped Electron runtime. No ACP, credentials, live
// backend, or user profile. A hidden window still paints at the display scale.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.whenReady().then(async () => {
  const dir = app.commandLine.getSwitchValue('agy-test-app-dir');
  const windowAppearance = dir ? await import(path.join(dir, 'electron/window-appearance.mjs')) : null;
  const win = new BrowserWindow({
    ...windowAppearance?.windowAppearanceOptions,
    width: 1440, height: 860, useContentSize: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false,
      preload: dir ? path.join(dir, 'electron/preload.cjs') : undefined },
  });
  if (dir) {
    const origin = app.commandLine.getSwitchValue('agy-test-origin');
    require(path.join(dir, 'electron/path-context-menu.cjs')).installPathContextMenus(win, origin);
    windowAppearance.installWindowAppearance(win, origin);
  }
  win.loadURL('about:blank');
});
