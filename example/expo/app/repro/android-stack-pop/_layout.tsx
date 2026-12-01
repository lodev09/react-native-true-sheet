import { Stack } from 'expo-router';
import { useState } from 'react';
import { SearchTransitionContext } from '../../../components/android-stack-pop-state';

export default function AndroidStackPopLayout() {
  const [searchTransitionPending, setSearchTransitionPending] = useState(false);

  return (
    <SearchTransitionContext.Provider value={searchTransitionPending}>
      <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }}>
        <Stack.Screen
          name="(tabs)"
          listeners={{
            transitionEnd: ({ data }) => {
              if (!data.closing) setSearchTransitionPending(false);
            },
          }}
        />
        <Stack.Screen name="search" listeners={{ focus: () => setSearchTransitionPending(true) }} />
      </Stack>
    </SearchTransitionContext.Provider>
  );
}
