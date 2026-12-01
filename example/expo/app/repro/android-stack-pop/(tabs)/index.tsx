import { TrueSheet } from '@lodev09/react-native-true-sheet';
import { requireNativeView } from 'expo';
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Button, Platform, StyleSheet, Switch, Text, View, type ViewProps } from 'react-native';
import { useSearchTransitionPending } from '../../../../components/android-stack-pop-state';

const ReproSurface =
  Platform.OS === 'android' ? requireNativeView<ViewProps>('ReproSurface') : null;

export default function Home() {
  const router = useRouter();
  const focused = useIsFocused();
  const searchTransitionPending = useSearchTransitionPending();
  const sheet = useRef<TrueSheet>(null);
  const closingForNavigation = useRef(false);
  const [requested, setRequested] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [waitForTransition, setWaitForTransition] = useState(false);
  const [useSurfaceView, setUseSurfaceView] = useState(false);

  if (requested && !mounted && focused && (!waitForTransition || !searchTransitionPending)) {
    setMounted(true);
  }

  useEffect(() => {
    if (!focused && mounted) {
      closingForNavigation.current = true;
      void sheet.current?.dismiss().catch((error: unknown) => {
        console.warn('Details failed to dismiss on route blur', error);
      });
    }
  }, [focused, mounted]);

  return (
    <View style={styles.home}>
      {useSurfaceView && ReproSurface && (
        <ReproSurface pointerEvents="none" style={StyleSheet.absoluteFill} />
      )}
      <Text style={styles.title}>Home</Text>
      <View style={styles.actions}>
        <Button title="Open sheet" onPress={() => setRequested(true)} />
        <Button
          title="Open search"
          onPress={() => router.navigate('/repro/android-stack-pop/search')}
        />
      </View>
      <View style={styles.setting}>
        <View style={styles.option}>
          <Text>Wait for transitionEnd</Text>
          <Switch
            accessibilityLabel="Wait for transitionEnd"
            value={waitForTransition}
            onValueChange={setWaitForTransition}
          />
        </View>
        {ReproSurface && (
          <View style={styles.option}>
            <Text>SurfaceView</Text>
            <Switch
              accessibilityLabel="Use SurfaceView"
              value={useSurfaceView}
              onValueChange={setUseSurfaceView}
            />
          </View>
        )}
      </View>
      {mounted && (
        <TrueSheet
          ref={sheet}
          detents={[0.25, 0.8]}
          initialDetentIndex={1}
          initialDetentAnimated
          backgroundColor="#F5F5FF"
          dimmed={false}
          onDidDismiss={() => {
            if (!closingForNavigation.current) setRequested(false);
            closingForNavigation.current = false;
            setMounted(false);
          }}
        >
          <Text style={styles.sheetTitle}>Details</Text>
        </TrueSheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  home: { flex: 1, backgroundColor: '#83D8F2', paddingHorizontal: 12, paddingTop: 10, gap: 6 },
  title: { fontSize: 18, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 12 },
  setting: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sheetTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center', marginTop: 24 },
});
