import type { ParamListBase } from '@react-navigation/native';

import type { TrueSheetNavigationProp } from '../navigation/types';

/**
 * Mock createTrueSheetNavigator for testing.
 * Import from '@lodev09/react-native-true-sheet/navigation/mock' in your test setup.
 */
export const createTrueSheetNavigator = jest.fn(() => ({
  Navigator: jest.fn(({ children }: { children: React.ReactNode }) => children),
  Screen: jest.fn(() => null),
  Group: jest.fn(() => null),
}));

/**
 * Mock createTrueSheetScreen for testing the static API.
 */
export const createTrueSheetScreen = jest.fn((config: object) => config);

/**
 * The real router: it only builds navigation state, with no native code to mock.
 */
export { createTrueSheetRouter } from '../navigation/createTrueSheetRouter';

/**
 * Mock TrueSheetActions for testing.
 */
export const TrueSheetActions = {
  push: jest.fn((name: string, params?: object) => ({ type: 'PUSH', payload: { name, params } })),
  pop: jest.fn((count: number = 1) => ({ type: 'POP', payload: { count } })),
  popTo: jest.fn((name: string, params?: object, options?: { merge?: boolean }) => ({
    type: 'POP_TO',
    payload: { name, params, merge: options?.merge },
  })),
  popToTop: jest.fn(() => ({ type: 'POP_TO_TOP' })),
  replace: jest.fn((name: string, params?: object) => ({
    type: 'REPLACE',
    payload: { name, params },
  })),
  resize: jest.fn((index: number) => ({ type: 'RESIZE', index })),
  dismiss: jest.fn(() => ({ type: 'DISMISS' })),
  remove: jest.fn(() => ({ type: 'REMOVE' })),
};

/**
 * Mock useTrueSheetNavigation hook for testing.
 */
export const useTrueSheetNavigation = jest.fn(<T extends ParamListBase = ParamListBase>() => {
  // Partial drops react-navigation's private-brand member (PrivateValueStore),
  // which no mock can implement — the members themselves stay type-checked.
  const navigation: Partial<TrueSheetNavigationProp<T>> = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    reset: jest.fn(),
    setParams: jest.fn(),
    dispatch: jest.fn(),
    isFocused: jest.fn(() => true),
    canGoBack: jest.fn(() => true),
    getId: jest.fn(),
    getParent: jest.fn(),
    getState: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    removeListener: jest.fn(),
    setOptions: jest.fn(),
    push: jest.fn(),
    pop: jest.fn(),
    popTo: jest.fn(),
    popToTop: jest.fn(),
    replace: jest.fn(),
    resize: jest.fn(),
  };
  return navigation as TrueSheetNavigationProp<T>;
});

export type { TrueSheetActionType } from '../navigation/actions';
export type { DetentInfoEventPayload, PositionChangeEventPayload } from '../TrueSheet.types';
export type {
  StackRouterFactory,
  TrueSheetNavigationEventMap,
  TrueSheetNavigationHelpers,
  TrueSheetNavigationOptions,
  TrueSheetNavigationProp,
  TrueSheetNavigationState,
  TrueSheetRouterOptions,
  TrueSheetScreenProps,
} from '../navigation/types';
