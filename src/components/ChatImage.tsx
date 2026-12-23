import React, { useContext, useRef, useState } from 'react';
import { markdownImageUrl } from '../data/chatImages';
import { useI18n } from '../i18n';
import { revealPendingHistory } from './HistoryContent';

export const ChatImageContext = React.createContext({ cwd: '', preview: (_image: HTMLImageElement) => {} });
export const InsideImageLink = React.createContext(false);

export function adjacentChatImage(current: HTMLImageElement, step: -1 | 1) {
  const port = current.closest('.transcript-scroll');
  if (!port || !current.isConnected) return;
  // Ask the rendered transcript for occurrences, not unique URLs. A reply can
  // repeat a prompt attachment, and new images can arrive while the viewer is open.
  for (;;) {
    const items = Array.from(port.querySelectorAll('img.chat-image, .assistant-markdown [data-may-have-images]'));
    const index = items.indexOf(current);
    if (index < 0) return;
    const next = items[index + step];
    if (next instanceof HTMLImageElement) return next;
    if (!next || !revealPendingHistory(port, next)) return;
    // Rendering an old reply can introduce several images or nested deferred slices.
  }
}

export function ChatImage({ source, name, fileTarget, showName }: {
  source: string; name: string; fileTarget?: string; showName?: boolean;
}) {
  const { cwd, preview } = useContext(ChatImageContext);
  const { tr } = useI18n();
  const linked = useContext(InsideImageLink);
  const thumbnail = useRef<HTMLImageElement>(null);
  const src = markdownImageUrl(source, cwd);
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <span className="chat-image-unavailable">{name} · {tr('Preview unavailable', '无法预览')}</span>;
  const image = <img ref={thumbnail} className="chat-image" src={src} alt={name} loading="lazy" decoding="async"
    referrerPolicy="no-referrer" onError={() => setFailed(src)} />;
  if (linked) return image;
  return (
    <button type="button" className="chat-image-button" data-file-target={fileTarget}
      aria-label={`Enlarge ${name}`} onClick={() => { if (thumbnail.current) preview(thumbnail.current); }}>
      {image}
      {showName && <span className="chat-image-caption">{name}</span>}
    </button>
  );
}
