const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { t } = require('./i18n.cjs');

const CACHE_TTL_MS = 30_000;
const MAX_APPS = 12;
const appListCache = new Map();

// Use argv[0] so arbitrary filesystem paths (quotes, spaces, #, Unicode) are never interpolated into code.
const MAC_OPEN_WITH_JXA = [
  'ObjC.import("AppKit");',
  'function run(argv) {',
  '  const target = argv[0];',
  '  if (!target) return JSON.stringify({ defPath: "", apps: [] });',
  '  const ws = $.NSWorkspace.sharedWorkspace;',
  '  const url = $.NSURL.fileURLWithPath(target);',
  '  const defUrl = ws.URLForApplicationToOpenURL(url);',
  '  const defPath = defUrl && !defUrl.isNil() ? ObjC.unwrap(defUrl.path) : "";',
  '  const found = ws.URLsForApplicationsToOpenURL(url);',
  '  const apps = [];',
  '  if (found && !found.isNil()) {',
  '    for (let i = 0; i < found.count; i++) {',
  '      const p = ObjC.unwrap(found.objectAtIndex(i).path);',
  '      if (p) apps.push(p);',
  '    }',
  '  }',
  '  return JSON.stringify({ defPath, apps });',
  '}',
].join('\n');

function isCleanAppBundle(appPath) {
  if (typeof appPath !== 'string' || !appPath.endsWith('.app')) return false;
  if (appPath.includes('/Library/Caches/')) return false;
  const base = path.basename(appPath, '.app');
  if (/Helper|Chrome for Testing/i.test(base)) return false;
  return true;
}

function appDisplayName(appPath) {
  return path.basename(appPath, '.app');
}

function cacheKeyForTarget(target, isDir) {
  if (isDir) return '__dir__';
  const ext = path.extname(target).toLowerCase();
  return ext || null;
}

function listOpenWithApps(target) {
  if (process.platform !== 'darwin' || typeof target !== 'string' || !path.isAbsolute(target)) {
    return Promise.resolve([]);
  }
  let isDir = false;
  try {
    isDir = fs.statSync(target).isDirectory();
  } catch {
    return Promise.resolve([]);
  }
  const cacheKey = cacheKeyForTarget(target, isDir);
  if (cacheKey) {
    const cached = appListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.apps);
    }
  }
  return new Promise((resolve) => {
    execFile(
      'osascript',
      ['-l', 'JavaScript', '-e', MAC_OPEN_WITH_JXA, target],
      { timeout: 2500, maxBuffer: 256 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const defPath = typeof parsed.defPath === 'string' && isCleanAppBundle(parsed.defPath) ? parsed.defPath : '';
          const seen = new Set();
          const result = [];
          const push = (appPath, isDefault) => {
            if (!isCleanAppBundle(appPath) || seen.has(appPath)) return;
            seen.add(appPath);
            result.push({ name: appDisplayName(appPath), path: appPath, isDefault });
          };
          if (defPath) push(defPath, true);
          const rest = Array.isArray(parsed.apps) ? parsed.apps.filter(isCleanAppBundle) : [];
          rest.sort((a, b) => appDisplayName(a).localeCompare(appDisplayName(b)));
          for (const appPath of rest) {
            if (result.length >= MAX_APPS) break;
            push(appPath, false);
          }
          if (cacheKey) {
            appListCache.set(cacheKey, { apps: result, expiresAt: Date.now() + CACHE_TTL_MS });
          }
          resolve(result);
        } catch {
          resolve([]);
        }
      },
    );
  });
}

function openWithApp(appPath, target) {
  if (process.platform !== 'darwin') return false;
  if (typeof appPath !== 'string' || !path.isAbsolute(appPath) || !appPath.endsWith('.app')) return false;
  if (typeof target !== 'string' || !path.isAbsolute(target)) return false;
  if (!fs.existsSync(appPath) || !fs.existsSync(target)) return false;
  execFile('open', ['-a', appPath, target], (err) => {
    if (err) console.error('[AGY] Open With failed:', err.message);
  });
  return true;
}

async function chooseAndOpenWith(win, target) {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return false;
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(win, {
    title: t('dialog.openWith'),
    defaultPath: '/Applications',
    properties: ['openFile'],
    filters: [{ name: t('dialog.applications'), extensions: ['app'] }],
  });
  if (result.canceled || !result.filePaths.length) return false;
  return openWithApp(result.filePaths[0], target);
}

function buildOpenWithSubmenu(win, target, apps, exists) {
  if (!exists) return [{ label: t('ctx.fileNotFound'), enabled: false }];
  const items = apps.map((app) => ({
    label: app.isDefault ? `${app.name} ${t('ctx.defaultSuffix')}` : app.name,
    click: () => openWithApp(app.path, target),
  }));
  if (items.length > 0) items.push({ type: 'separator' });
  items.push({
    label: t('ctx.other'),
    click: () => { void chooseAndOpenWith(win, target); },
  });
  return items;
}

module.exports = {
  listOpenWithApps,
  openWithApp,
  chooseAndOpenWith,
  buildOpenWithSubmenu,
};
