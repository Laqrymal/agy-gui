const fs = require('node:fs/promises');
const path = require('node:path');
const { dialog } = require('electron');

const extensions = {
  'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/gif': ['gif'],
  'image/webp': ['webp'], 'image/avif': ['avif'], 'image/bmp': ['bmp'],
  'image/svg+xml': ['svg'], 'image/x-icon': ['ico'],
};

function imageName(name, allowed) {
  const base = path.basename(name.replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f:]/g, '_')
    .replace(/^[.\s]+/, '').trim().slice(0, 150) || 'image';
  return allowed.includes(path.extname(base).slice(1).toLowerCase()) ? base : base + '.' + allowed[0];
}

async function saveImageAs(win, source, name, origin) {
  try {
    let bytes, declaredType;
    if (source.startsWith('data:')) {
      const header = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(source);
      if (!header) throw new Error('Unsupported embedded image.');
      declaredType = header[1].toLowerCase();
      bytes = Buffer.from(source.slice(header[0].length), 'base64');
    } else {
      // Use the app session for workspace previews, never its credential for a remote image.
      const local = new URL(source).origin === origin;
      const response = await win.webContents.session.fetch(source, {
        credentials: local ? 'include' : 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache',
      });
      if (!response.ok) throw new Error(`The image source returned HTTP ${response.status}.`);
      declaredType = response.headers.get('content-type')?.split(';')[0];
      bytes = Buffer.from(await response.arrayBuffer());
    }
    const { imageContentType } = await import('../dist-server/server/workspace-api.js');
    const type = imageContentType(bytes, declaredType === 'image/svg+xml' ? 'image.svg' : name);
    const suffixes = extensions[type];
    const result = await dialog.showSaveDialog(win, {
      title: 'Save Image As…', defaultPath: imageName(name, suffixes),
      filters: [{ name: suffixes[0].toUpperCase() + ' image', extensions: suffixes }],
    });
    if (!result.canceled && result.filePath) await fs.writeFile(result.filePath, bytes);
  } catch (err) {
    if (!win.isDestroyed()) await dialog.showMessageBox(win, {
      type: 'error', message: 'Could not save the image.', detail: err.message,
    });
  }
}

module.exports = { saveImageAs };
