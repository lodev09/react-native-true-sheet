/// <reference lib="dom" />
import type { HostInstance } from 'react-native';

/**
 * Resolves a React Native web `View` ref value to its underlying DOM element —
 * RN-web refs expose the host DOM node directly.
 */
export const getDOMElement = (view: HostInstance | null): HTMLElement | null =>
  view instanceof HTMLElement ? view : null;
