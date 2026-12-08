import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

// One queue per real scrollport. Nearby replies take priority, and older
// replies are filled in during idle time, not permanently virtualized out.
function historyQueue(port: Element) {
  const pending = new Map<Element, () => void>();
  let idle = 0;
  const observer = new IntersectionObserver(records => {
    const near = records.filter(record => record.isIntersecting);
    if (near.length) flushSync(() => near.forEach(record => reveal(record.target)));
  }, { root: port, rootMargin: '850px 0px' });
  function reveal(el: Element) {
    const show = pending.get(el);
    if (show) { pending.delete(el); observer.unobserve(el); show(); }
  }
  function drain(deadline: IdleDeadline) {
    idle = 0;
    const start = performance.now();
    do {
      const row = pending.keys().next().value;
      if (!row) return;
      flushSync(() => reveal(row));
    } while (deadline.timeRemaining() > 3 && performance.now() - start < 4);
    schedule();
  }
  function schedule() {
    if (pending.size && !idle) idle = requestIdleCallback(drain, { timeout: 250 });
  }
  function revealAll() {
    // Revealing a long reply can register its inner Markdown slices. Finish
    // those too before native selection, find, or print examines the DOM.
    while (pending.size) flushSync(() => { for (const el of pending.keys()) reveal(el); });
  }
  function onKey(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey) || !['a', 'f'].includes(event.key.toLowerCase())) return;
    if (event.key.toLowerCase() === 'a' && event.target instanceof Element &&
        event.target.closest('input,textarea,[contenteditable=true]')) return;
    revealAll();
  }
  function register(el: Element, show: () => void) {
    if (!pending.size) {
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('beforeprint', revealAll);
    }
    pending.set(el, show);
    observer.observe(el);
    schedule();
    return () => {
      observer.unobserve(el);
      pending.delete(el);
      if (!pending.size) {
        observer.disconnect();
        cancelIdleCallback(idle);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('beforeprint', revealAll);
        idle = 0;
      }
    };
  }
  return { register, reveal };
}

const queues = new WeakMap<Element, ReturnType<typeof historyQueue>>();

export function revealPendingHistory(port: Element, placeholder: Element) {
  const queue = queues.get(port);
  if (!queue) return false;
  flushSync(() => queue.reveal(placeholder));
  return !placeholder.isConnected;
}

// Always leave the original text available while markup is pending. Once
// rendered it stays mounted, so normal selection, links and copy still work.
export function HistoryContent({ defer, source, children }: { defer: boolean; source: string; children: ReactNode }) {
  const [ready, setReady] = useState(!defer || typeof requestIdleCallback !== 'function' || typeof IntersectionObserver !== 'function');
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (ready || !defer || !el) return;
    const port = el.closest('.transcript-scroll');
    if (!port) { setReady(true); return; }
    let queue = queues.get(port);
    if (!queue) { queue = historyQueue(port); queues.set(port, queue); }
    return queue.register(el, () => setReady(true));
  }, [defer, ready]);
  return ready || !defer ? <>{children}</> : <div ref={ref} className="pending-history-text"
    data-may-have-images={/!\[|\]\(|\]:|<file:/i.test(source) || undefined}>{source}</div>;
}
