import { PixelRatio } from 'react-native';
import type { SheetDetent } from '../TrueSheet.types';
import type { KeyboardViewport } from './keyboard';
import { DEFAULT_PEEK_HEIGHT } from './constants';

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

// Mirror Android: interpolate fractional index and detent from the drawer's
// top-Y so continuous position updates (drag, animation) carry smooth values
// between detent boundaries.
export function interpolateDetent(
  { windowH, positions, values }: ReturnType<typeof getDetentGeometry>,
  position: number
): { index: number; detent: number } {
  const count = positions.length;
  if (count === 0) return { index: -1, detent: 0 };

  // Absorb subpixel drift so a sheet at rest reports its exact detent. Browsers round
  // `innerHeight`, so the drawer can rest a fraction of a pixel off its detent.
  const resting = positions.findIndex((pos) => Math.abs(pos - position) < 1);
  if (resting >= 0) return { index: resting, detent: values[resting]! };

  const firstPos = positions[0]!;
  const lastPos = positions[count - 1]!;

  if (position > firstPos) {
    // Two ranges: index spans the full animation (windowH of wrapper
    // travel) so it's smooth for driving dependent animations end-to-end;
    // detent tracks the sheet's visible-height ratio (windowH - firstPos)
    // so its 0–values[0] fade has fine resolution while the sheet is still
    // in view. Both clamp to keep outputs in [-1, 0].
    const indexRaw = (position - firstPos) / windowH;
    const detentRaw = (position - firstPos) / Math.max(1, windowH - firstPos);
    const indexProgress = Math.max(0, Math.min(1, indexRaw));
    const detentProgress = Math.max(0, Math.min(1, detentRaw));
    return {
      index: -indexProgress,
      detent: Math.max(0, values[0]! * (1 - detentProgress)),
    };
  }

  if (count === 1) return { index: 0, detent: values[0]! };

  // Clamp into the segment range so subpixel drift at the boundaries
  // resolves cleanly to the nearest segment edge (index 0 or count-1).
  const clamped = Math.max(lastPos, Math.min(firstPos, position));

  for (let i = 0; i < count - 1; i++) {
    const pos = positions[i]!;
    const nextPos = positions[i + 1]!;
    if (clamped >= nextPos && clamped <= pos) {
      const range = pos - nextPos;
      const progress = range > 0 ? (pos - clamped) / range : 0;
      const clampedProgress = Math.max(0, Math.min(1, progress));
      return {
        index: i + clampedProgress,
        detent: values[i]! + clampedProgress * (values[i + 1]! - values[i]!),
      };
    }
  }

  return { index: count - 1, detent: values[count - 1]! };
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

// The nearest stop above or below the active one, or the active one if it's the last.
export function nextIndex(points: number[], active: number, direction: number) {
  let next = active;
  let nearest = Infinity;
  points.forEach((point, i) => {
    const distance = (point - points[active]!) * direction;
    if (distance > 1 && distance < nearest) {
      nearest = distance;
      next = i;
    }
  });
  return next;
}
