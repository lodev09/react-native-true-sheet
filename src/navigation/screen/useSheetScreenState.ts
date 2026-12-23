import { useCallback, useEffect, useMemo, useRef } from 'react';

import { TrueSheet } from '../../TrueSheet';
import type {
  DetentChangeEvent,
  DetentInfoEventPayload,
  DidBlurEvent,
  DidFocusEvent,
  DidPresentEvent,
  DragBeginEvent,
  DragChangeEvent,
  DragEndEvent,
  PositionChangeEvent,
  PositionChangeEventPayload,
  WillBlurEvent,
  DismissAttemptEvent,
  WillFocusEvent,
  WillPresentEvent,
} from '../../TrueSheet.types';
import type { TrueSheetDispatch, TrueSheetEmitFn, TrueSheetNavigationEventMap } from '../types';
import { TrueSheetActions } from '../actions';

interface UseSheetScreenStateProps {
  detentIndex: number;
  resizeKey?: number;
  closing?: boolean;
  dispatch: TrueSheetDispatch;
  routeKey: string;
  emit: TrueSheetEmitFn;
}

export const useSheetScreenState = (props: UseSheetScreenStateProps) => {
  const { detentIndex, resizeKey, closing, dispatch, routeKey, emit } = props;

  const ref = useRef<TrueSheet>(null);
  const isDismissedRef = useRef(false);
  const isPresentingRef = useRef(false);
  const isFirstRenderRef = useRef(true);
  const initialDetentIndexRef = useRef(detentIndex);

  useEffect(() => {
    if (closing && !isDismissedRef.current) {
      isDismissedRef.current = true;

      // Dismissing a sheet that hasn't started presenting cancels the present without a
      // didDismiss, so remove the route here or it stays in state, swallowing back actions
      const removeIfNeverPresented = () => {
        if (!isPresentingRef.current) {
          dispatch({ ...TrueSheetActions.remove(), source: routeKey });
        }
      };
      Promise.resolve(ref.current?.dismiss()).then(removeIfNeverPresented, removeIfNeverPresented);
    }
  }, [closing, dispatch, routeKey]);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    ref.current?.resize(detentIndex);
  }, [detentIndex, resizeKey]);

  const emitEvent = useCallback(
    (
      type: keyof TrueSheetNavigationEventMap,
      data: DetentInfoEventPayload | PositionChangeEventPayload | undefined
    ) => {
      emit({
        type,
        target: routeKey,
        data,
      } as Parameters<TrueSheetEmitFn>[0]);
    },
    [emit, routeKey]
  );

  const onWillDismiss = useCallback(() => {
    // A swipe or back press starts outside the router. Mark it before a listener pushes another sheet.
    if (!isDismissedRef.current) {
      isDismissedRef.current = true;
      dispatch({ type: 'WILL_DISMISS', source: routeKey });
    }
    emitEvent('sheetWillDismiss', undefined);
  }, [dispatch, routeKey, emitEvent]);

  const onDidDismiss = useCallback(() => {
    emitEvent('sheetDidDismiss', undefined);
    isDismissedRef.current = true;
    dispatch({ ...TrueSheetActions.remove(), source: routeKey });
  }, [emitEvent, dispatch, routeKey]);

  const onWillPresent = useCallback(
    (e: WillPresentEvent) => {
      isPresentingRef.current = true;
      emitEvent('sheetWillPresent', e.nativeEvent);
    },
    [emitEvent]
  );

  const eventHandlers = useMemo(
    () => ({
      onWillPresent,
      onDidPresent: (e: DidPresentEvent) => emitEvent('sheetDidPresent', e.nativeEvent),
      onWillDismiss,
      onDidDismiss,
      onDismissAttempt: (_e: DismissAttemptEvent) => emitEvent('sheetDismissAttempt', undefined),
      onDetentChange: (e: DetentChangeEvent) => emitEvent('sheetDetentChange', e.nativeEvent),
      onDragBegin: (e: DragBeginEvent) => emitEvent('sheetDragBegin', e.nativeEvent),
      onDragChange: (e: DragChangeEvent) => emitEvent('sheetDragChange', e.nativeEvent),
      onDragEnd: (e: DragEndEvent) => emitEvent('sheetDragEnd', e.nativeEvent),
      onPositionChange: (e: PositionChangeEvent) => emitEvent('sheetPositionChange', e.nativeEvent),
      onWillFocus: (_e: WillFocusEvent) => emitEvent('sheetWillFocus', undefined),
      onDidFocus: (_e: DidFocusEvent) => emitEvent('sheetDidFocus', undefined),
      onWillBlur: (_e: WillBlurEvent) => emitEvent('sheetWillBlur', undefined),
      onDidBlur: (_e: DidBlurEvent) => emitEvent('sheetDidBlur', undefined),
    }),
    [emitEvent, onWillPresent, onWillDismiss, onDidDismiss]
  );

  return {
    ref,
    // Closed before presenting: hold the auto-present back so the sheet never shows
    initialDetentIndex: closing && !isPresentingRef.current ? -1 : initialDetentIndexRef.current,
    emitEvent,
    eventHandlers,
  };
};
