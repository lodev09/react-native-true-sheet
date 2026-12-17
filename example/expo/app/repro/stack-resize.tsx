import { useRef } from 'react';
import { StyleSheet } from 'react-native';
import { TrueSheet } from '@lodev09/react-native-true-sheet';

import { Button } from '@example/shared/components';
import { DARK, DARK_GRAY, SPACING } from '@example/shared/utils';

import { ReproScreen } from '../../components/ReproScreen';

export default function ReproStackResize() {
  const parent = useRef<TrueSheet>(null);
  const child = useRef<TrueSheet>(null);

  return (
    <ReproScreen
      title="Repro stack resize"
      description="iPhone Duo: open both sheets, fold or unfold, then dismiss the child. The parent button should stay centered under the grabber with equal margins."
    >
      <Button
        testID="present-parent"
        text="Open parent"
        onPress={() => parent.current?.present()}
      />
      <TrueSheet ref={parent} detents={[0.4]} backgroundColor={DARK} style={styles.content}>
        <Button testID="present-child" text="Open child" onPress={() => child.current?.present()} />
      </TrueSheet>
      <TrueSheet ref={child} detents={[0.6]} backgroundColor={DARK_GRAY} style={styles.content}>
        <Button
          testID="dismiss-child"
          text="Dismiss child"
          hint="Fold or unfold first"
          onPress={() => child.current?.dismiss()}
        />
      </TrueSheet>
    </ReproScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: SPACING,
    paddingTop: SPACING * 2,
  },
});
