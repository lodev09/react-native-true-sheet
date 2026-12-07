import { StyleSheet, useWindowDimensions, type ViewProps } from 'react-native';

import TrueSheetOverlayViewNativeComponent from './fabric/TrueSheetOverlayViewNativeComponent';

/**
 * Renders its children in a native layer above every presented sheet — for
 * toasts, dialogs, and other content a sheet must not cover.
 * Fills the window; touches that miss its children pass through to the views beneath.
 */
export const TrueSheetOverlay = ({ style, ...rest }: ViewProps) => {
  // Native reports the real size only after mount. Starting at the window size
  // keeps the children from laying out at 0×0 first.
  const { width, height } = useWindowDimensions();

  return (
    <TrueSheetOverlayViewNativeComponent
      {...rest}
      style={[styles.overlay, { width, height }, style]}
    />
  );
};

const styles = StyleSheet.create({
  // Sized to the window from native — absolute so it takes no layout space.
  // Children render in a native container, so the host itself must never
  // catch touches (Android forces it visible on layout).
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    pointerEvents: 'none',
  },
});
