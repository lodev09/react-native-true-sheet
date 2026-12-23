import { TrueSheetActions, type TrueSheetActionType } from './actions';
import type {
  TrueSheetRouter,
  TrueSheetRouterFactory,
  TrueSheetRouterOptions,
  TrueSheetRouterState,
} from './types';

const uid = () => Math.random().toString(36).slice(2, 10);

const ensureBaseRoute = <T extends { routes: { name: string }[] }>(
  state: T,
  baseRouteName: string | undefined,
  routeParamList: Record<string, object | undefined> | undefined
): T & { index: number; routes: T['routes'] } => {
  if (!baseRouteName) {
    return state as T & { index: number; routes: T['routes'] };
  }

  const hasBaseRoute = state.routes.some((r) => r.name === baseRouteName);

  if (!hasBaseRoute) {
    const baseRoute = {
      key: `${baseRouteName}-${uid()}`,
      name: baseRouteName,
      params: routeParamList?.[baseRouteName],
    };

    return {
      ...state,
      index: state.routes.length,
      routes: [baseRoute, ...state.routes],
    } as T & { index: number; routes: T['routes'] };
  }

  return state as T & { index: number; routes: T['routes'] };
};

type SheetRoute = {
  key: string;
  name: string;
  closing?: boolean;
  dismissing?: boolean;
  resizeIndex?: number;
  resizeKey?: number;
};
type SheetState = { key: string; index: number; routes: SheetRoute[] };

const isActiveRoute = (route: SheetRoute) => !route.closing && !route.dismissing;

/**
 * Index of the route a `RESIZE` targets: the dispatching screen, else the focused route.
 */
export const getResizeRouteIndex = (
  state: SheetState,
  action: { source?: string; target?: string }
): number =>
  action.target === state.key && action.source
    ? state.routes.findIndex((r) => r.key === action.source)
    : state.index;

/**
 * Reduces the sheet-specific actions shared by every router flavour.
 * Returns `undefined` for actions the base `StackRouter` should handle.
 */
export const getTrueSheetStateForAction = <State extends SheetState>(
  state: State,
  action: TrueSheetActionType
): State | null | undefined => {
  switch (action.type) {
    case 'RESIZE': {
      const routeIndex = getResizeRouteIndex(state, action);

      return {
        ...state,
        routes: state.routes.map((route, i) =>
          i === routeIndex
            ? {
                ...route,
                resizeIndex: action.index,
                resizeKey: (route.resizeKey ?? 0) + 1,
              }
            : route
        ),
      };
    }

    case 'GO_BACK':
    case 'DISMISS': {
      return getTrueSheetStateForAction(state, TrueSheetActions.pop(1));
    }

    case 'WILL_DISMISS': {
      const index = state.routes.findIndex(
        (route) => route.key === action.source && isActiveRoute(route)
      );
      if (index <= 0) return state;

      // A sheet above this one may have just been pushed by a sheetWillBlur listener.
      const routes = state.routes.slice();
      routes[index] = { ...routes[index]!, closing: true };
      return { ...state, routes };
    }

    case 'POP': {
      // Only base screen remains - let parent navigator handle it
      if (state.routes.length <= 1) {
        return null;
      }

      const count =
        'payload' in action && typeof action.payload?.count === 'number' ? action.payload.count : 1;

      // Calculate how many routes we can actually pop (don't pop base screen)
      const maxPopCount = state.routes.length - 1;
      const actualCount = Math.min(count, maxPopCount);

      // Base screen - let parent navigator handle it
      if (actualCount <= 0) {
        return null;
      }

      // A dismiss already in progress won't take sheets pushed after it started.
      const firstPoppedIndex = state.routes.length - actualCount;
      const closingIndex = state.routes.findIndex(
        (route, i) => i >= firstPoppedIndex && isActiveRoute(route)
      );
      if (closingIndex === -1) {
        return state;
      }

      // Mark only the bottom-most route to pop as closing
      // The sheet's dismiss() will handle dismissing sheets above it first.
      // The index stays on the top sheet until REMOVE: Expo Router 58 treats the routes
      // after `index` as preloaded.
      return {
        ...state,
        routes: state.routes.map((route, i) => {
          if (i === closingIndex) return { ...route, closing: true };
          if (i > closingIndex) return { ...route, dismissing: true };
          return route;
        }),
      };
    }

    case 'POP_TO_TOP': {
      const popCount = state.routes.length - 1;
      return getTrueSheetStateForAction(state, TrueSheetActions.pop(popCount));
    }

    case 'POP_TO': {
      const targetName =
        'payload' in action && typeof action.payload?.name === 'string'
          ? action.payload.name
          : null;

      if (!targetName) {
        return null;
      }

      const targetIndex = state.routes.findIndex((r) => r.name === targetName && isActiveRoute(r));

      // Target not found or is the current route
      if (targetIndex === -1 || targetIndex >= state.index) {
        return null;
      }

      const popCount = state.routes.length - 1 - targetIndex;
      return getTrueSheetStateForAction(state, TrueSheetActions.pop(popCount));
    }

    case 'REMOVE': {
      // Actually remove the closing route and all routes above it
      const routeKey = action.source;
      const routeIndex = routeKey
        ? state.routes.findIndex((r) => r.key === routeKey)
        : state.routes.findIndex((r) => r.closing);

      if (routeIndex === -1) {
        return state;
      }

      // Only consecutive dismissing routes belong to this pop. A later pop can
      // have its own closing sheet and sheets stacked above it.
      const removed = state.routes[routeIndex]!;
      let end = isActiveRoute(removed) ? state.routes.length : routeIndex + 1;
      while (state.routes[end]?.dismissing) {
        end++;
      }
      const routes = [...state.routes.slice(0, routeIndex), ...state.routes.slice(end)];

      return {
        ...state,
        index: Math.min(state.index, routes.length - 1),
        routes,
      };
    }

    default:
      return undefined;
  }
};

const BASE_ROUTE_ACTIONS = new Set([
  'NAVIGATE',
  'NAVIGATE_DEPRECATED',
  'PUSH',
  'REPLACE',
  'POP_TO',
]);

/**
 * Reduces an action that targets the base route by name. React Navigation 7 adds another base
 * route for a `PUSH`, a `REPLACE` or a `NAVIGATE` without `pop`, which presents the base screen
 * as a sheet, and this router's `POP_TO` drops the params and nested state. This goes back to it
 * instead: `getPoppedState` reduces the action as a `NAVIGATE` with `pop` (a `PUSH` ignores
 * `pop`) to update the base route (params, nested state), then the sheets above it are dismissed.
 * Returns `undefined` for other actions, a `REPLACE` with no sheet (it swaps the base route), or
 * when the base router doesn't land on the base route.
 */
export const getStateForNavigateToBase = <State extends SheetState>(
  state: State,
  action: TrueSheetActionType,
  getPoppedState: (action: TrueSheetActionType) => State | null | undefined
): State | undefined => {
  const { type, payload } = action as { type: string; payload?: { name?: string } };
  const baseRoute = state.routes[0]!;
  const hasSheets = state.routes.length > 1;

  if (
    !BASE_ROUTE_ACTIONS.has(type) ||
    payload?.name !== baseRoute.name ||
    (type === 'REPLACE' && !hasSheets)
  ) {
    return undefined;
  }

  const popped = getPoppedState({
    ...action,
    type: 'NAVIGATE',
    payload: { ...payload, pop: true },
  } as unknown as TrueSheetActionType);
  const base = popped?.routes[popped.index];

  if (base?.key !== baseRoute.key) {
    return undefined;
  }

  if (!hasSheets) {
    return popped!;
  }

  return getTrueSheetStateForAction(
    { ...state, routes: [base, ...state.routes.slice(1)] },
    TrueSheetActions.pop(state.routes.length - 1)
  )!;
};

const isPopToAction = (action: TrueSheetActionType) => {
  const { type, payload } = action as { type: string; payload?: { pop?: boolean } };
  return (
    type === 'POP_TO' || type === 'NAVIGATE_DEPRECATED' || (type === 'NAVIGATE' && !!payload?.pop)
  );
};

/**
 * Reduces an action that goes back to a sheet below the focused one: a `POP_TO`, a `NAVIGATE`
 * with `pop`, or a `NAVIGATE_DEPRECATED`. The base router picks the target (the nearest route
 * with that name) and its params, as in a plain `Stack` (`merge`, initial params), then the sheets
 * above it are dismissed instead of being removed from the state. Returns `undefined` for other
 * actions, or when the base router doesn't go back to an existing route below the focused one.
 */
export const getStateForPopTo = <State extends SheetState>(
  state: State,
  action: TrueSheetActionType,
  getPoppedState: (action: TrueSheetActionType, state: State) => State | null | undefined
): { state: State; affectedRouteKey: string } | undefined => {
  if (!isPopToAction(action)) {
    return undefined;
  }

  // A sheet stays in the stack until REMOVE, but can't receive another popTo while leaving.
  const routes = state.routes.filter((route, i) => i <= state.index && isActiveRoute(route));
  const popped = getPoppedState(action, { ...state, routes, index: routes.length - 1 });
  const target = popped?.routes[popped.index];
  const targetIndex = state.routes.findIndex((route) => route.key === target?.key);

  if (!target || targetIndex === -1 || targetIndex >= state.index) {
    return undefined;
  }

  return {
    state: getTrueSheetStateForAction(
      { ...state, routes: state.routes.map((route, i) => (i === targetIndex ? target : route)) },
      TrueSheetActions.pop(state.routes.length - 1 - targetIndex)
    )!,
    affectedRouteKey: target.key,
  };
};

/**
 * Reduces a route focus, which a navigator nested in a route asks for when it handles a
 * `NAVIGATE`, e.g. a tab press in the base screen while a sheet is open. `StackRouter` removes the
 * routes above the focused route from the state, so their sheets would unmount while presented.
 * They're dismissed instead. Returns the state as is when the route is focused, already leaving,
 * or not found.
 */
export const getTrueSheetStateForRouteFocus = <State extends SheetState>(
  state: State,
  key: string
): State => {
  const index = state.routes.findIndex((route) => route.key === key);
  const route = state.routes[index];

  if (!route || index >= state.index || !isActiveRoute(route)) {
    return state;
  }

  return getTrueSheetStateForAction(state, TrueSheetActions.pop(state.routes.length - 1 - index))!;
};

export const createTrueSheetRouter =
  (stackRouter: TrueSheetRouterFactory) =>
  (routerOptions: TrueSheetRouterOptions): TrueSheetRouter => {
    const baseRouter = stackRouter(routerOptions);

    return {
      ...baseRouter,
      type: 'true-sheet',

      getInitialState(options) {
        const state = baseRouter.getInitialState(options);
        const baseRouteName = routerOptions.initialRouteName ?? options.routeNames[0];
        const stateWithBaseRoute = ensureBaseRoute(state, baseRouteName, options.routeParamList);

        return {
          ...stateWithBaseRoute,
          stale: false,
          type: 'true-sheet',
          key: `true-sheet-${uid()}`,
        };
      },

      getStateForAction(state, action, options) {
        // NAVIGATE and POP_TO never return a partial state
        const getPoppedState = (popAction: TrueSheetActionType, popState = state) =>
          baseRouter.getStateForAction(popState, popAction, options) as TrueSheetRouterState | null;
        const result =
          getStateForNavigateToBase(state, action, getPoppedState) ??
          getStateForPopTo(state, action, getPoppedState)?.state ??
          getTrueSheetStateForAction(state, action);

        return result === undefined ? baseRouter.getStateForAction(state, action, options) : result;
      },

      getStateForRouteFocus(state, key) {
        return getTrueSheetStateForRouteFocus(state, key);
      },

      getRehydratedState(partialState, { routeNames, routeParamList, routeGetIdList }) {
        if (partialState.stale === false) {
          return partialState;
        }

        const state = baseRouter.getRehydratedState(partialState, {
          routeNames,
          routeParamList,
          routeGetIdList,
        });

        const baseRouteName = routerOptions.initialRouteName ?? routeNames[0];
        const stateWithBaseRoute = ensureBaseRoute(state, baseRouteName, routeParamList);

        return {
          ...stateWithBaseRoute,
          type: 'true-sheet',
          key: `true-sheet-${uid()}`,
        };
      },

      actionCreators: TrueSheetActions,
    };
  };
