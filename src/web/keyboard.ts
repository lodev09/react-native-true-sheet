/// <reference lib="dom" />
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

import { FOOTER_INSET, getVisibleHeight } from './layout';

export interface KeyboardViewport {
  top: number;
  height: number;
  layoutHeight: number;
}

// What can hold the keyboard open. An iframe can have a field inside.
const FIELD = 'input,textarea,select,iframe,[contenteditable]:not([contenteditable="false"])';

const getFocusedField = () => {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && focused.matches(FIELD) ? focused : null;
};

const isIOS = () => Boolean(window.CSS?.supports('-webkit-touch-callout', 'none'));

// Subpixel tolerance between the visual and layout viewport heights
const VIEWPORT_EPSILON = 1;

const readKeyboardViewport = (): KeyboardViewport | undefined => {
  const vv = window.visualViewport;
  if (!vv) return undefined;
  const layoutHeight = document.documentElement.clientHeight;
  // Pinch-zoom shrinks the visual viewport too — scaling it back out leaves
  // only what the keyboard covers.
  if (vv.height * vv.scale >= layoutHeight - VIEWPORT_EPSILON) return undefined;
  return { top: vv.offsetTop, height: vv.height, layoutHeight };
};

const isSameViewport = (a: KeyboardViewport | undefined, b: KeyboardViewport | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.top === b.top &&
    a.height === b.height &&
    a.layoutHeight === b.layoutHeight);

const focusTapped = (event: MouseEvent) => {
  // Otherwise the tap focuses the field again after this, which scrolls the page
  if (!event.defaultPrevented && focusInPlace(event.target)) event.preventDefault();
};

// Covers a field focused from code or with the keyboard's arrows
const focusNext = ({ relatedTarget }: FocusEvent) => {
  focusInPlace(relatedTarget);
};

const focusInPlace = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement) || !target.matches(FIELD)) return false;
  const drawer = target.closest<HTMLElement>('[data-truesheet-drawer]');
  if (!drawer || target === document.activeElement) return false;
  target.focus({ preventScroll: true });
  revealFocusedElement(drawer);
  return true;
};

/**
 * iOS scrolls the page to center a field when it gets focus, even a page with nothing to scroll, and
 * takes the sheet along.
 */
const keepPageStill = () => {
  if (!isIOS()) return;
  // The same listeners are only added once
  document.addEventListener('mousedown', focusTapped);
  document.addEventListener('focusout', focusNext);
};

/**
 * Tracks the visual viewport while a soft keyboard shrinks it for a field in the sheet. iOS Safari
 * and Chrome (default `interactive-widget`) keep the layout viewport — and every fixed element —
 * full height under the keyboard, so the sheet has to be laid out against the visual viewport
 * instead.
 */
export function useKeyboardViewport(
  enabled: boolean,
  sheet: RefObject<HTMLElement | null>
): KeyboardViewport | undefined {
  const [viewport, setViewport] = useState<KeyboardViewport | undefined>();

  useEffect(() => {
    if (window.visualViewport) keepPageStill();
  }, []);

  useLayoutEffect(() => {
    const vv = window.visualViewport;
    // A dismissed sheet leaves from where it is
    if (!enabled || !vv) return undefined;

    // After a swipe hides Chrome's toolbar, focusing an input brings it back.
    // Chrome can include the toolbar in both visualViewport.height and 100svh
    // while the keyboard is up. The growth of 100svh is the occluded strip.
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;height:100svh;pointer-events:none';
    document.body.appendChild(probe);
    let smallHeight = probe.offsetHeight;
    let width = window.innerWidth;
    let frame = 0;
    const update = () => {
      let next = readKeyboardViewport();
      if (!next || width !== window.innerWidth) {
        smallHeight = probe.offsetHeight;
        width = window.innerWidth;
      } else {
        next.height -= Math.max(0, probe.offsetHeight - smallHeight);
      }
      if (!sheet.current?.contains(getFocusedField())) next = undefined;
      setViewport((current) => (isSameViewport(current, next) ? current : next));
    };
    // The viewport only grows back once the keyboard is gone. Leave with it instead, unless
    // another field takes the focus.
    const onBlur = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', onBlur);
    return () => {
      probe.remove();
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', onBlur);
      const field = getFocusedField();
      if (sheet.current?.contains(field)) field!.blur();
    };
  }, [enabled, sheet]);

  return viewport;
}

/** Hides the keyboard of a field behind a sheet that dims it, like native. */
export function blurFieldBehind(sheet: HTMLElement | null) {
  const field = typeof document === 'undefined' ? null : getFocusedField();
  if (!sheet?.contains(field)) field?.blur();
}

/**
 * Scrolls the focused field in `container` back into its scroll parent, clearing a floating footer.
 * The browser only reveals it on focus — before the sheet fits above the keyboard.
 */
export function revealFocusedElement(container: HTMLElement) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !container.contains(focused)) return;
  let scroller = focused.parentElement;
  // A locked scrollable has overflow hidden but can still be scrolled programmatically.
  while (
    scroller &&
    scroller !== container &&
    !scroller.hasAttribute('data-truesheet-scrollable') &&
    !/auto|scroll/.test(getComputedStyle(scroller).overflowY)
  ) {
    scroller = scroller.parentElement;
  }
  if (!scroller || scroller === container) return;
  const footerInset = parseFloat(getComputedStyle(scroller).getPropertyValue(FOOTER_INSET)) || 0;
  const height = getVisibleHeight(scroller) - footerInset;
  const { top, bottom } = focused.getBoundingClientRect();
  const { top: start } = scroller.getBoundingClientRect();
  if (bottom > start + height) scroller.scrollTop += bottom - start - height;
  else if (top < start && bottom - top < height) scroller.scrollTop += top - start;
}

/**
 * Chrome pans the page if the focused field is still under the keyboard shortly after it opens.
 * Returns how much of a slide can stay for the field in `container` to start above `ground`.
 */
export function getVisibleSlide(container: HTMLElement, ground: number, distance: number) {
  const field = getFocusedField();
  if (isIOS() || !field || !container.contains(field)) return 1;
  // The viewport can be rounded
  const hidden = field.getBoundingClientRect().bottom + 1 - ground;
  return hidden <= 0 ? 1 : Math.max(0, 1 - hidden / Math.max(1, distance));
}
