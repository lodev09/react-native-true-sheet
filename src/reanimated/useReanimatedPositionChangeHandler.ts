import { useEvent, useHandler, type EventHandlerProcessed } from 'react-native-reanimated';
import type { PositionChangeEvent, PositionChangeEventPayload } from '../TrueSheet.types';
import type { DependencyList } from 'react-native-reanimated/lib/typescript/hook/commonTypes';

type PositionChangeHandler = (
  payload: PositionChangeEventPayload,
  context: Record<string, unknown>
) => void;

export const useReanimatedPositionChangeHandler = (
  handler: PositionChangeHandler,
  dependencies?: DependencyList
  // Explicit so the build emits the alias, not the event type of the React Native it builds against
): EventHandlerProcessed<PositionChangeEvent, never> => {
  const { context, doDependenciesDiffer } = useHandler({ onPositionChange: handler }, dependencies);

  return useEvent<PositionChangeEvent>(
    (event) => {
      'worklet';
      if (handler && event.eventName.endsWith('onPositionChange')) {
        handler(event, context);
      }
    },
    ['onPositionChange'],
    doDependenciesDiffer
  );
};
