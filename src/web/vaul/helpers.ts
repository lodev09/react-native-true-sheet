import { PixelRatio } from 'react-native';
import type { AnyFunction, DrawerDirection } from './types';

interface Style {
  [key: string]: string;
}

// CSSStyleDeclaration has no string index signature, so dynamic camelCase
// keys are assigned through this writable-record view. Values include
// undefined: originals captured for unknown keys read back as undefined.
type IndexableStyle = CSSStyleDeclaration & Record<string, string | undefined>;

const cache = new WeakMap<HTMLElement, Record<string, string | undefined>>();

export function isInView(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();

  if (!window.visualViewport) return false;

  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    // Need + 40 for safari detection
    rect.bottom <= window.visualViewport.height - 40 &&
    rect.right <= window.visualViewport.width
  );
}

export function set(
  el: Element | HTMLElement | null | undefined,
  styles: Style,
  ignoreCache = false
) {
  if (!el || !(el instanceof HTMLElement)) return;
  let originalStyles: Record<string, string | undefined> = {};
  const style = el.style as IndexableStyle;

  Object.entries(styles).forEach(([key, value]: [string, string]) => {
    if (key.startsWith('--')) {
      el.style.setProperty(key, value);
      return;
    }

    originalStyles[key] = style[key];
    style[key] = value;
  });

  if (ignoreCache) return;

  cache.set(el, originalStyles);
}

export function reset(el: Element | HTMLElement | null, prop?: string) {
  if (!el || !(el instanceof HTMLElement)) return;
  let originalStyles = cache.get(el);

  if (!originalStyles) {
    return;
  }

  const style = el.style as IndexableStyle;
  if (prop) {
    style[prop] = originalStyles[prop];
  } else {
    Object.entries(originalStyles).forEach(([key, value]) => {
      style[key] = value;
    });
  }
}

export const isVertical = (direction: DrawerDirection) => {
  switch (direction) {
    case 'top':
    case 'bottom':
      return true;
    case 'left':
    case 'right':
      return false;
    default:
      return direction satisfies never;
  }
};

export const getSnapPointTransform = (direction: DrawerDirection) =>
  isVertical(direction)
    ? 'translate3d(0, var(--snap-point-height), 0)'
    : 'translate3d(var(--snap-point-height), 0, 0)';

// Whole device pixels: Safari draws a fractional offset between two, blurring the text even
// without `will-change`. Rounded toward the larger visible sheet so a content-fit sheet keeps all
// of its content; the 0.01 absorbs float error (e.g. 285.99999999) that would drop a whole pixel.
export function roundSnapPointOffset(offset: number, direction: DrawerDirection): number {
  const ratio = PixelRatio.get();
  return direction === 'bottom' || direction === 'right'
    ? Math.floor(offset * ratio + 0.01) / ratio
    : Math.ceil(offset * ratio - 0.01) / ratio;
}

export function getSnapPointPixelOffset(offset: number, direction: DrawerDirection): string {
  return `${roundSnapPointOffset(offset, direction)}px`;
}

export function getTranslate(element: HTMLElement, direction: DrawerDirection): number | null {
  if (!element) {
    return null;
  }
  const style = window.getComputedStyle(element);
  const transform =
    // @ts-ignore
    style.transform || style.webkitTransform || style.mozTransform;
  let mat = transform.match(/^matrix3d\((.+)\)$/);
  if (mat) {
    // https://developer.mozilla.org/en-US/docs/Web/CSS/transform-function/matrix3d
    return parseFloat(mat[1].split(', ')[isVertical(direction) ? 13 : 12]);
  }
  // https://developer.mozilla.org/en-US/docs/Web/CSS/transform-function/matrix
  mat = transform.match(/^matrix\((.+)\)$/);
  return mat ? parseFloat(mat[1].split(', ')[isVertical(direction) ? 5 : 4]) : null;
}

export function dampenValue(v: number) {
  return 8 * (Math.log(v + 1) - 2);
}

export function assignStyle(
  element: HTMLElement | null | undefined,
  style: Partial<CSSStyleDeclaration>
) {
  if (!element) return () => {};

  const prevStyle = element.style.cssText;
  Object.assign(element.style, style);

  return () => {
    element.style.cssText = prevStyle;
  };
}

/**
 * Receives functions as arguments and returns a new function that calls all.
 */
export function chain<T>(...fns: T[]) {
  return (...args: T extends AnyFunction ? Parameters<T> : never) => {
    for (const fn of fns) {
      if (typeof fn === 'function') {
        // @ts-ignore
        fn(...args);
      }
    }
  };
}
