import { useCallback, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { TrueSheet } from '@lodev09/react-native-true-sheet';

import { Button } from '@example/shared/components';
import { DARK, DARK_GRAY, GAP, SPACING } from '@example/shared/utils';

import { ReproScreen } from '../../components/ReproScreen';

// Long enough for the modal to finish presenting over the sheet.
const RESIZE_DELAY = 1000;
const CLOSE_DELAY = 100;

type ModalRoute = '/repro/modal' | '/repro/page-sheet' | '/repro/transparent-modal';

export default function ReproModalResize() {
  const router = useRouter();
  const { height } = useWindowDimensions();
  const sheet = useRef<TrueSheet>(null);
  const scrollable = useRef<ScrollViewInstance>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [rows, setRows] = useState(2);
  const [position, setPosition] = useState<number>();

  // Closing the modal by hand refocuses this screen, and a pending router.back() would then pop it.
  useFocusEffect(
    useCallback(() => {
      timers.current.forEach((timer) => clearTimeout(timer));
    }, [])
  );

  const resizeUnder = (modal: ModalRoute) => {
    router.push(modal);
    timers.current = [
      setTimeout(() => setRows((count) => (count === 2 ? 6 : 2)), RESIZE_DELAY),
      setTimeout(() => router.back(), RESIZE_DELAY + CLOSE_DELAY),
    ];
  };

  return (
    <ReproScreen
      title="Repro modal resize"
      description="iOS: open the sheet, then a modal from it. The rows change under the modal, which closes on its own. The footer should sit on the sheet's bottom edge, and the position label just above its top edge."
    >
      <Button testID="present" text="Open sheet" onPress={() => sheet.current?.present()} />
      {position !== undefined && (
        <View style={[styles.position, { bottom: height - position + GAP }]}>
          <Text style={styles.text}>onPositionChange: {Math.round(position)}</Text>
        </View>
      )}
      <TrueSheet
        ref={sheet}
        detents={['auto']}
        dimmed={false}
        backgroundColor={DARK}
        scrollableRef={scrollable}
        onPositionChange={(event) => setPosition(event.nativeEvent.position)}
        onDidDismiss={() => setPosition(undefined)}
        footer={
          <View style={styles.footer}>
            <Text style={styles.text}>FOOTER ({rows} rows)</Text>
          </View>
        }
        footerOptions={{ position: 'absolute' }}
        footerStyle={styles.footerContainer}
      >
        <ScrollView ref={scrollable} contentContainerStyle={styles.content}>
          <Button
            testID="page-sheet"
            text="Resize under page sheet"
            onPress={() => resizeUnder('/repro/page-sheet')}
          />
          <Button
            testID="transparent"
            text="Resize under transparent modal"
            onPress={() => resizeUnder('/repro/transparent-modal')}
          />
          <Button
            testID="full-screen"
            text="Resize under full-screen modal"
            onPress={() => resizeUnder('/repro/modal')}
          />
          {Array.from({ length: rows }, (_, index) => (
            <View key={index} style={styles.row}>
              <Text style={styles.text}>Row {index + 1}</Text>
            </View>
          ))}
        </ScrollView>
      </TrueSheet>
    </ReproScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: SPACING,
    paddingTop: SPACING * 2,
    gap: GAP,
  },
  row: {
    height: 48,
    justifyContent: 'center',
    paddingHorizontal: SPACING,
    borderRadius: SPACING,
    backgroundColor: DARK_GRAY,
  },
  footerContainer: {
    backgroundColor: 'crimson',
  },
  footer: {
    padding: SPACING,
  },
  position: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: SPACING,
    paddingVertical: SPACING / 2,
    borderRadius: SPACING,
    backgroundColor: 'black',
    pointerEvents: 'none',
  },
  text: {
    color: 'white',
  },
});
