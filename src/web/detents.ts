import { PixelRatio } from 'react-native';
import type { SheetDetent } from '../TrueSheet.types';
import type { KeyboardViewport } from './keyboard';
import { DEFAULT_PEEK_HEIGHT } from './constants';

// UIScrollView's rubber band: the sheet moves less the farther it is dragged past a bound.
export function rubberBand(distance: number, dimension: number) {
  return (1 - 1 / ((distance * 0.55) / dimension + 1)) * dimension;
}

interface DetentOptions {
  gap: number;
  maxContentHeight?: number;
  keyboardViewport?: KeyboardViewport;
  contentHeight: number;
  peekHeight: number;
}

export function getDetentGeometry(
  detents: SheetDetent[],
  height: number,
  { gap, maxContentHeight, keyboardViewport, contentHeight, peekHeight }: DetentOptions
) {
  const windowH = keyboardViewport?.height ?? height;
  const effectiveH = Math.max(0, windowH - gap);
  // Fractions retain their full size above a keyboard, capped at the visible area.
  const fractionH = keyboardViewport ? keyboardViewport.layoutHeight - gap : effectiveH;
  const ceiling = Math.min(effectiveH, maxContentHeight ?? effectiveH);
  const ratio = PixelRatio.get();
  const heights = detents.map((point) => {
    const size =
      point === 'auto'
        ? contentHeight || effectiveH / 2
        : point === 'peek'
          ? peekHeight || DEFAULT_PEEK_HEIGHT
          : point * fractionH;
    return Math.min(size, ceiling);
  });
  // Round toward more visible content. Absorb float error at device pixel boundaries.
  const positions = heights.map((h) => Math.floor((effectiveH - h) * ratio + 0.01) / ratio);
  const values = heights.map((h) => (effectiveH > 0 ? h / effectiveH : 0));
  return { windowH, effectiveH, ceiling, positions, values };
}

export function getServerHeight(point: SheetDetent, gap: number, maxHeight?: number) {
  const available = `(var(--sheet-viewport, 100vh) - ${gap}px)`;
  const size =
    point === 'peek'
      ? `${DEFAULT_PEEK_HEIGHT}px`
      : `${available} * ${point === 'auto' ? 0.5 : point}`;
  return `min(${size}, ${available}${maxHeight == null ? '' : `, ${maxHeight}px`})`;
}

export function closestIndex(points: number[], offset: number, active: number) {
  // Multiple detents can coincide at the height ceiling.
  let nearest = active;
  for (let i = 0; i < points.length; i++) {
    if (Math.abs(points[i]! - offset) < Math.abs(points[nearest]! - offset)) nearest = i;
  }
  return nearest;
}

export function adjacentStops(points: number[], offset: number) {
  let lower = 0;
  let upper = Infinity;
  for (const point of points) {
    if (point < offset - 1) lower = Math.max(lower, point);
    if (point > offset + 1) upper = Math.min(upper, point);
  }
  return { lower, upper };
}
