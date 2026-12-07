import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * One tooltip layer for the whole app (D-33). Any element with a `title` gets a styled bubble:
 * it appears after a short pause with the mouse, at once with keyboard focus, wraps long
 * explanations and respects line breaks. The native tooltip is suppressed while ours shows by
 * lifting the `title` off the element and putting it back when it hides, so the accessible
 * description and React's own updates are untouched. SVG marks use `data-tip` instead (browsers
 * ignore `title` on SVG elements, and a `<title>` child would add a native tooltip of its own).
 */

const SHOW_DELAY = 450;
/** moving from one tooltip to the next within this time shows the next at once */
const WARM_MS = 700;

interface Tip {
  text: string;
  x: number;
  y: number;
  above: boolean;
}

export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const current = useRef<{ el: Element; title: string; lifted: boolean } | null>(null);
  const timer = useRef<number | null>(null);
  const lastHidden = useRef(0);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timer.current != null) window.clearTimeout(timer.current);
      timer.current = null;
    };
    const hide = () => {
      clearTimer();
      const c = current.current;
      if (c?.lifted && !c.el.hasAttribute('title')) c.el.setAttribute('title', c.title);
      if (c) lastHidden.current = Date.now();
      current.current = null;
      setTip(null);
    };
    const place = (el: Element, text: string): Tip => {
      const r = el.getBoundingClientRect();
      const above = r.bottom + 90 > window.innerHeight && r.top > 90;
      return { text, x: r.left + r.width / 2, y: above ? r.top - 8 : r.bottom + 8, above };
    };
    const show = (el: Element, immediate: boolean) => {
      if (current.current?.el === el) return;
      hide();
      const lifted = el.hasAttribute('title');
      const title = lifted ? el.getAttribute('title') : el.getAttribute('data-tip');
      if (!title || !title.trim()) return;
      current.current = { el, title, lifted };
      if (lifted) el.removeAttribute('title'); // no native tooltip on top of ours
      const go = () => {
        timer.current = null;
        if (current.current?.el === el && el.isConnected) setTip(place(el, title));
      };
      if (immediate || Date.now() - lastHidden.current < WARM_MS) go();
      else timer.current = window.setTimeout(go, SHOW_DELAY);
    };
    const target = (e: Event) => (e.target instanceof Element ? e.target.closest('[title], [data-tip]') : null);

    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = target(e);
      if (el && !(el instanceof SVGElement && el.tagName === 'title')) show(el, false);
    };
    const out = (e: PointerEvent) => {
      const c = current.current;
      if (!c) return;
      const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (to && c.el.contains(to)) return;
      hide();
    };
    const focus = (e: FocusEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.hasAttribute('title') && el.matches(':focus-visible')) show(el, true);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && current.current && hide();

    document.addEventListener('pointerover', over);
    document.addEventListener('pointerout', out);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerout', out);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // centred on the element, kept inside the window (measured before paint)
  useLayoutEffect(() => {
    const b = bubble.current;
    if (!tip || !b) return;
    const margin = 8;
    const w = b.offsetWidth;
    b.style.left = `${Math.max(margin, Math.min(window.innerWidth - margin - w, tip.x - w / 2))}px`;
    b.style.top = `${tip.above ? tip.y - b.offsetHeight : tip.y}px`;
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={bubble} className="tooltip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </div>
  );
}
