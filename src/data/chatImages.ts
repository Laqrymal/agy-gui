export const imageFile = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const imageMime = /^image\/(?:png|jpe?g|gif|webp|avif|svg\+xml|bmp|(?:vnd\.microsoft\.icon|x-icon))$/i;

export function embeddedImage(content: Record<string, unknown>) {
  const resource = content.type === 'resource' ? content.resource as Record<string, unknown> | undefined : undefined;
  const data = resource?.blob ?? (content.type === 'image' ? content.data : undefined);
  const mimeType = resource?.mimeType ?? content.mimeType;
  if (typeof data !== 'string' || !data || typeof mimeType !== 'string' || !imageMime.test(mimeType)) return null;
  const name = typeof content.name === 'string' && content.name ? content.name : 'Image';
  return { name, mimeType, base64: data, src: `data:${mimeType};base64,${data}` };
}

// Markdown destinations are URLs; workspace file picks are already plain paths.
export function markdownFilePath(target: string): string | null {
  if (!target || /^(?:[?#]|\/\/)/.test(target)) return null;
  try {
    if (/^file:/i.test(target)) {
      const url = new URL(target);
      return url.hostname && url.hostname !== 'localhost' ? null : decodeURIComponent(url.pathname);
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(target)) return null;
    return decodeURIComponent(target.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
}

export function workspaceImageUrl(path: string, cwd: string) {
  return '/api/workspace/image?' + new URLSearchParams({ path, cwd });
}

export function markdownImageUrl(target: string, cwd: string) {
  if (/^(?:https?:)?\/\//i.test(target)) return target;
  const data = /^data:([^;,]+);base64,/i.exec(target);
  if (data && imageMime.test(data[1])) return target;
  const path = markdownFilePath(target);
  return path ? workspaceImageUrl(path, cwd) : null;
}
