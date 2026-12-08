interface ReadingPosition {
  scrollTop: number;
  anchor?: { page: number; row: number; offset: number };
  promptId?: string;
}

// Transcript entries are appended in order. Use a row's position on screen,
// not distance from the bottom, which changes as background output arrives.
export function captureReadingPosition(port: HTMLElement, promptId?: string): ReadingPosition {
  const position: ReadingPosition = { scrollTop: port.scrollTop, promptId };
  const pages = port.getElementsByClassName('transcript-page');
  const { top, bottom } = port.getBoundingClientRect();
  let first = 0, end = pages.length;
  while (first < end) {
    const mid = Math.floor((first + end) / 2);
    if (pages[mid].getBoundingClientRect().bottom <= top) first = mid + 1;
    else end = mid;
  }
  // Prefer a visible row boundary. If one long reply fills the viewport,
  // keep the pixel offset inside that reply instead.
  for (let p = first; p < Math.min(first + 2, pages.length); p++) {
    for (const [row, element] of Array.from(pages[p].children).entries()) {
      const rect = element.getBoundingClientRect();
      if (rect.top >= bottom) return position;
      if (rect.bottom <= top) continue;
      position.anchor = { page: p, row, offset: rect.top - top };
      if (rect.top >= top) return position;
    }
  }
  return position;
}

export function restoreReadingPosition(port: HTMLElement, position: ReadingPosition) {
  const anchor = position.anchor;
  const row = anchor && port.getElementsByClassName('transcript-page')[anchor.page]?.children[anchor.row];
  if (row && anchor) {
    const rect = row.getBoundingClientRect();
    // A long reply may still be a short placeholder. Keep it in view until
    // its contents materialize instead of landing several messages beyond it.
    const offset = Math.max(anchor.offset, 1 - rect.height);
    const delta = rect.top - port.getBoundingClientRect().top - offset;
    if (Math.abs(delta) > 1) port.scrollTop += delta;
  } else {
    port.scrollTop = position.scrollTop;
  }
}

export type { ReadingPosition };
