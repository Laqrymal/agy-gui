// Chromium's paint containment rounds text to a different subpixel origin.
// Contain distant content only and release it before it reaches the viewport.
const rowObservers = new WeakMap<Element, IntersectionObserver>();
const pageObservers = new WeakMap<Element, IntersectionObserver>();

function observe(el: Element | null, observers: WeakMap<Element, IntersectionObserver>, rootMargin: string) {
  const port = el?.closest('.transcript-scroll');
  if (!el || !port || typeof IntersectionObserver !== 'function') return;
  let observer = observers.get(port);
  if (!observer) {
    observer = new IntersectionObserver(records => {
      for (const record of records) record.target.toggleAttribute('data-offscreen', !record.isIntersecting);
    }, { root: port, rootMargin });
    observers.set(port, observer);
  }
  observer.observe(el);
  return () => observer.unobserve(el);
}

export function trackOffscreen(el: Element | null) {
  return observe(el, rowObservers, '600px 0px');
}

// Apply a layout/paint boundary to historical pages from the first frame.
// Release it farther ahead than a single row as the reader scrolls.
export function trackHistoryPage(el: Element | null) {
  const unobserve = observe(el, pageObservers, '1800px 0px');
  if (!el || !unobserve) return;
  el.setAttribute('data-offscreen', '');
  return () => { unobserve(); el.removeAttribute('data-offscreen'); };
}
