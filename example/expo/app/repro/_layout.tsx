import { Stack } from 'expo-router';

import { DARK_BLUE } from '@example/shared/utils';

// Deep link repros — nothing in the app links here. Open with e.g.
// `yarn expo open repro/modal` after terminating the app for a cold start, or
// `repro/dismiss-stack` on a running app.
export const unstable_settings = {
  anchor: 'index',
};

export default function ReproLayout() {
  return (
    <Stack
      screenOptions={{
        headerTintColor: 'white',
        headerStyle: { backgroundColor: DARK_BLUE },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Repro' }} />
      <Stack.Screen
        name="modal"
        options={{ presentation: 'fullScreenModal', headerShown: false }}
      />
      <Stack.Screen name="page-sheet" options={{ presentation: 'modal', headerShown: false }} />
      <Stack.Screen
        name="transparent-modal"
        options={{ presentation: 'transparentModal', headerShown: false }}
      />
      <Stack.Screen name="sheet" options={{ headerShown: false }} />
      <Stack.Screen name="dismiss-stack" options={{ title: 'dismissStack' }} />
      <Stack.Screen name="stack-resume" options={{ title: 'Stack resume' }} />
      <Stack.Screen name="stack-resize" options={{ title: 'Stack resize' }} />
      <Stack.Screen name="modal-resize" options={{ title: 'Modal resize' }} />
      <Stack.Screen name="stack-keyboard" options={{ title: 'Stack keyboard' }} />
      <Stack.Screen name="footer-accessibility" options={{ title: 'Footer accessibility' }} />
      <Stack.Screen
        name="dismiss-stack-modal"
        options={{ presentation: 'fullScreenModal', headerShown: false }}
      />
    </Stack>
  );
}
