const fs = require('node:fs/promises');
const path = require('node:path');
const { dialog } = require('electron');

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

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

function sizeLimitError(maxBytes) {
  return new Error(`Image exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
}

async function readResponseBytes(response, maxBytes) {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw sizeLimitError(maxBytes);
    }
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) throw sizeLimitError(maxBytes);
    return buf;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw sizeLimitError(maxBytes);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

async function saveImageAs(win, source, name, origin) {
  try {
    let bytes, declaredType;
    if (source.startsWith('data:')) {
      const header = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(source);
      if (!header) throw new Error('Unsupported embedded image.');
      declaredType = header[1].toLowerCase();
      const encoded = source.slice(header[0].length);
      if (Math.floor((encoded.length * 3) / 4) > MAX_IMAGE_BYTES) {
        throw sizeLimitError(MAX_IMAGE_BYTES);
      }
      bytes = Buffer.from(encoded, 'base64');
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw sizeLimitError(MAX_IMAGE_BYTES);
    } else {
      // Use the app session for workspace previews, never its credential for a remote image.
      const local = new URL(source).origin === origin;
      const response = await win.webContents.session.fetch(source, {
        credentials: local ? 'include' : 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'force-cache',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`The image source returned HTTP ${response.status}.`);
      declaredType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      bytes = await readResponseBytes(response, MAX_IMAGE_BYTES);
    }
    const { imageContentType } = await import('../dist-server/server/workspace-api.js');
    const type = imageContentType(bytes, declaredType === 'image/svg+xml' ? 'image.svg' : name);
    const suffixes = extensions[type];
    if (!suffixes) throw new Error('Unsupported image format.');
    if (win.isDestroyed()) return;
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
