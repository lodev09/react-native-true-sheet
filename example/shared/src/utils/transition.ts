import { useWindowDimensions } from 'react-native';

import { INPUT_HEIGHT, SPACING } from './constants';

// Lines a transition source up with a full-width input at `y` in a window-wide sheet.
// Tablet sheets are narrower than the window, so they zoom without one.
export const useInputAlignmentRect = () => {
  const { width, height } = useWindowDimensions();
  const isTablet = Math.min(width, height) >= 600;

  return (y: number) =>
    isTablet ? undefined : { x: SPACING, y, width: width - SPACING * 2, height: INPUT_HEIGHT };
};
