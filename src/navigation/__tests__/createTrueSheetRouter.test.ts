import {
  CommonActions,
  StackActions,
  StackRouter,
  type ParamListBase,
} from '@react-navigation/core';

import { TrueSheetActions } from '../actions';
import { createTrueSheetRouter } from '../createTrueSheetRouter';
import type { StackRouterFactory } from '../types';
import type { TrueSheetNavigationState } from '../types';

type State = TrueSheetNavigationState<ParamListBase>;
type Route = State['routes'][number];

const ROUTE_NAMES = ['Home', 'Details', 'Settings', 'Profile'];

const configOptions = {
  routeNames: ROUTE_NAMES,
  routeParamList: {},
  routeGetIdList: {},
};

const makeRoute = (name: string, extra?: Partial<Route>): Route => ({
  key: `${name}-test`,
  name,
  ...extra,
});

// StackRouter reads `preloadedRoutes` at runtime; TrueSheetNavigationState doesn't model it
const makeState = (
  routes: Route[],
  index = routes.length - 1
): State & { preloadedRoutes: Route[] } => ({
  stale: false,
  type: 'true-sheet',
  key: 'true-sheet-test',
  index,
  routeNames: ROUTE_NAMES,
  routes,
  preloadedRoutes: [],
});

const createRouter = (initialRouteName?: string) =>
  createTrueSheetRouter(StackRouter as StackRouterFactory)({ initialRouteName });

describe('createTrueSheetRouter', () => {
  describe('getInitialState', () => {
    it('creates state with the base route', () => {
      const router = createRouter();
      const state = router.getInitialState(configOptions);

      expect(state.type).toBe('true-sheet');
      expect(state.key).toMatch(/^true-sheet-/);
      expect(state.routes).toHaveLength(1);
      expect(state.routes[0]?.name).toBe('Home');
    });

    it('respects initialRouteName', () => {
      const router = createRouter('Settings');
      const state = router.getInitialState(configOptions);

      expect(state.routes[0]?.name).toBe('Settings');
    });
  });

  describe('getRehydratedState', () => {
    it('prepends a synthetic base route when missing', () => {
      const router = createRouter();
      const state = router.getRehydratedState(
        { stale: true, routes: [{ name: 'Details' }] },
        configOptions
      );

      expect(state.routes.map((r) => r.name)).toEqual(['Home', 'Details']);
      expect(state.index).toBe(1);
      expect(state.routes[0]?.key).toMatch(/^Home-/);
      expect(state.type).toBe('true-sheet');
    });

    it('does not duplicate an existing base route', () => {
      const router = createRouter();
      const state = router.getRehydratedState(
        { stale: true, routes: [{ name: 'Home' }, { name: 'Details' }] },
        configOptions
      );

      expect(state.routes.map((r) => r.name)).toEqual(['Home', 'Details']);
    });

    it('returns non-stale state as-is', () => {
      const router = createRouter();
      const state = makeState([makeRoute('Home')]);

      expect(router.getRehydratedState(state, configOptions)).toBe(state);
    });
  });

  describe('getStateForAction', () => {
    const router = createRouter();

    // The router never returns partial states for these actions
    const getStateForAction = (
      state: State,
      action: Parameters<typeof router.getStateForAction>[1]
    ) => router.getStateForAction(state, action, configOptions) as State | null;

    it('PUSH appends a sheet route', () => {
      const state = makeState([makeRoute('Home')]);
      const nextState = getStateForAction(state, TrueSheetActions.push('Details'));

      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home', 'Details']);
      expect(nextState?.index).toBe(1);
    });

    it('POP marks the bottom-most popped route as closing without removing it', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, TrueSheetActions.pop());

      expect(nextState?.routes).toHaveLength(3);
      expect(nextState?.index).toBe(2);
      expect(nextState?.routes[2]?.closing).toBe(true);
    });

    it('POP with count marks the correct route as closing and keeps the index on the top sheet', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, TrueSheetActions.pop(2));

      expect(nextState?.index).toBe(2);
      expect(nextState?.routes[1]?.closing).toBe(true);
      expect(nextState?.routes[2]?.closing).toBeUndefined();
      expect(nextState?.routes[2]?.dismissing).toBe(true);
    });

    it('POP clamps count to keep the base route', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);
      const nextState = getStateForAction(state, TrueSheetActions.pop(5));

      expect(nextState?.index).toBe(1);
      expect(nextState?.routes[1]?.closing).toBe(true);
    });

    it('POP returns null when only the base route remains', () => {
      const state = makeState([makeRoute('Home')]);

      expect(getStateForAction(state, TrueSheetActions.pop())).toBeNull();
    });

    it.each(['GO_BACK', 'DISMISS'] as const)('%s behaves like pop(1)', (type) => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);
      const nextState = getStateForAction(state, { type });

      expect(nextState?.routes[1]?.closing).toBe(true);
    });

    it('POP_TO_TOP marks the first sheet as closing', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, TrueSheetActions.popToTop());

      expect(nextState?.index).toBe(2);
      expect(nextState?.routes[1]?.closing).toBe(true);
    });

    it('POP_TO pops down to the target route', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, TrueSheetActions.popTo('Details'));

      expect(nextState?.index).toBe(2);
      expect(nextState?.routes[2]?.closing).toBe(true);
    });

    it('POP_TO passes the params to the target sheet', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { params: { id: '1' } }),
        makeRoute('Settings'),
      ]);
      const nextState = getStateForAction(
        state,
        TrueSheetActions.popTo('Details', { color: 'red' })
      );

      expect(nextState?.routes[1]?.key).toBe('Details-test');
      expect(nextState?.routes[1]?.params).toEqual({ color: 'red' });
      expect(nextState?.index).toBe(2);
      expect(nextState?.routes[2]?.closing).toBe(true);
    });

    it('POP_TO merges the params into the target sheet with merge', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { params: { id: '1' } }),
        makeRoute('Settings'),
      ]);
      const nextState = getStateForAction(
        state,
        TrueSheetActions.popTo('Details', { color: 'red' }, { merge: true })
      );

      expect(nextState?.routes[1]?.params).toEqual({ id: '1', color: 'red' });
      expect(nextState?.routes[2]?.closing).toBe(true);
    });

    it('POP_TO without params resets the target sheet params, as for the base route', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { params: { id: '1' } }),
        makeRoute('Settings'),
      ]);
      const nextState = getStateForAction(state, TrueSheetActions.popTo('Details'));

      expect(nextState?.routes[1]?.params).toBeUndefined();
      expect(nextState?.routes[2]?.closing).toBe(true);
    });

    it('POP_TO goes back to the nearest sheet with the target name', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details'),
        makeRoute('Settings'),
        makeRoute('Details', { key: 'Details-2' }),
        makeRoute('Profile'),
      ]);
      const nextState = getStateForAction(state, TrueSheetActions.popTo('Details'));

      expect(nextState?.index).toBe(4);
      expect(nextState?.routes.map((r) => r.closing)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      ]);
    });

    it.each([2, 3])('POP_TO skips sheets being dismissed by pop(%i)', (count) => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details'),
        makeRoute('Settings'),
        makeRoute('Details', { key: 'Details-2' }),
        makeRoute('Profile'),
      ]);
      const popped = getStateForAction(state, TrueSheetActions.pop(count))!;
      const nextState = getStateForAction(
        popped,
        TrueSheetActions.popTo('Details', { color: 'red' })
      )!;

      expect(nextState.routes[2]?.closing).toBe(true);
      expect(nextState.routes[3]?.params).toBeUndefined();
      const removed = getStateForAction(nextState, {
        ...TrueSheetActions.remove(),
        source: 'Settings-test',
      });
      expect(removed?.routes.map((r) => r.key)).toEqual(['Home-test', 'Details-test']);
      expect(removed?.routes[1]?.params).toEqual({ color: 'red' });
    });

    it('POP_TO ignores a target that is already closing', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const popped = getStateForAction(state, TrueSheetActions.pop(2))!;

      expect(getStateForAction(popped, TrueSheetActions.popTo('Details'))).toBeNull();
    });

    it('POP_TO returns null when the target is not found or not below current', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);

      expect(getStateForAction(state, TrueSheetActions.popTo('Profile'))).toBeNull();
      expect(getStateForAction(state, TrueSheetActions.popTo('Details'))).toBeNull();
    });

    describe('an action that goes back to a sheet', () => {
      type Action = Parameters<typeof getStateForAction>[1];

      it.each([
        ['NAVIGATE with pop', CommonActions.navigate('Details', { color: 'red' }, { pop: true })],
        ['NAVIGATE_DEPRECATED', CommonActions.navigateDeprecated('Details', { color: 'red' })],
      ])('dismisses the sheets above it for a %s', (_, action) => {
        const state = makeState([
          makeRoute('Home'),
          makeRoute('Details', { params: { id: '1' } }),
          makeRoute('Settings'),
          makeRoute('Profile'),
        ]);
        const nextState = getStateForAction(state, action as Action);

        expect(nextState?.routes.map((r) => r.key)).toEqual([
          'Home-test',
          'Details-test',
          'Settings-test',
          'Profile-test',
        ]);
        expect(nextState?.routes[1]?.params).toEqual({ color: 'red' });
        expect(nextState?.index).toBe(3);
        expect(nextState?.routes[2]?.closing).toBe(true);
        expect(nextState?.routes[3]?.dismissing).toBe(true);
      });

      it('skips sheets being dismissed', () => {
        const state = makeState([
          makeRoute('Home'),
          makeRoute('Details'),
          makeRoute('Settings'),
          makeRoute('Details', { key: 'Details-2' }),
          makeRoute('Profile'),
        ]);
        const popped = getStateForAction(state, TrueSheetActions.pop(2))!;
        const nextState = getStateForAction(
          popped,
          CommonActions.navigate('Details', { color: 'red' }, { pop: true }) as Action
        )!;

        expect(nextState.routes).toHaveLength(5);
        expect(nextState.routes[1]?.params).toEqual({ color: 'red' });
        expect(nextState.routes[2]?.closing).toBe(true);
      });

      it('still pushes the sheet again for a NAVIGATE without pop', () => {
        const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
        const nextState = getStateForAction(
          state,
          CommonActions.navigate('Details', { color: 'red' }) as Action
        );

        expect(nextState?.routes.map((r) => r.name)).toEqual([
          'Home',
          'Details',
          'Settings',
          'Details',
        ]);
        expect(nextState?.routes.some((r) => r.closing)).toBe(false);
      });
    });

    describe('an action to the base route', () => {
      type Action = Parameters<typeof getStateForAction>[1];

      const navigateToHome = CommonActions.navigate('Home', { screen: 'Test' }) as Action;

      it('goes back to it and dismisses the sheets instead of pushing it again', () => {
        const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
        const nextState = getStateForAction(state, navigateToHome);

        expect(nextState?.routes.map((r) => r.key)).toEqual([
          'Home-test',
          'Details-test',
          'Settings-test',
        ]);
        expect(nextState?.routes[0]?.params).toEqual({ screen: 'Test' });
        expect(nextState?.index).toBe(2);
        expect(nextState?.routes[1]?.closing).toBe(true);
        expect(nextState?.routes[2]?.dismissing).toBe(true);
      });

      it('updates the base route while the sheets are dismissing', () => {
        const state = makeState([
          makeRoute('Home'),
          makeRoute('Details', { closing: true }),
          makeRoute('Settings', { dismissing: true }),
        ]);
        const nextState = getStateForAction(state, navigateToHome);

        expect(nextState?.routes).toHaveLength(3);
        expect(nextState?.routes[0]?.params).toEqual({ screen: 'Test' });
        expect(nextState?.index).toBe(2);
        expect(nextState?.routes[1]?.closing).toBe(true);
        expect(nextState?.routes[2]?.dismissing).toBe(true);
      });

      it.each([
        ['PUSH', StackActions.push('Home', { screen: 'Test' })],
        ['REPLACE', StackActions.replace('Home', { screen: 'Test' })],
        ['POP_TO', StackActions.popTo('Home', { screen: 'Test' })],
        ['NAVIGATE_DEPRECATED', CommonActions.navigateDeprecated('Home', { screen: 'Test' })],
      ])('handles a %s the same way', (_, action) => {
        const state = makeState([makeRoute('Home'), makeRoute('Details')]);
        const nextState = getStateForAction(state, action as Action);

        expect(nextState?.routes.map((r) => r.key)).toEqual(['Home-test', 'Details-test']);
        expect(nextState?.routes[0]?.params).toEqual({ screen: 'Test' });
        expect(nextState?.index).toBe(1);
        expect(nextState?.routes[1]?.closing).toBe(true);
      });

      it('merges the params of a POP_TO with merge', () => {
        const state = makeState([makeRoute('Home', { params: { id: '1' } }), makeRoute('Details')]);
        const nextState = getStateForAction(
          state,
          StackActions.popTo('Home', { screen: 'Test' }, { merge: true }) as Action
        );

        expect(nextState?.routes[0]?.params).toEqual({ id: '1', screen: 'Test' });
        expect(nextState?.routes[1]?.closing).toBe(true);
      });

      it.each([
        ['PUSH', StackActions.push('Home', { screen: 'Test' })],
        ['POP_TO', StackActions.popTo('Home', { screen: 'Test' })],
      ])('updates the base route for a %s with no sheet', (_, action) => {
        const state = makeState([makeRoute('Home')]);
        const nextState = getStateForAction(state, action as Action);

        expect(nextState?.routes.map((r) => r.key)).toEqual(['Home-test']);
        expect(nextState?.routes[0]?.params).toEqual({ screen: 'Test' });
        expect(nextState?.index).toBe(0);
      });

      it('swaps the base route for a REPLACE with no sheet', () => {
        const state = makeState([makeRoute('Home')]);
        const nextState = getStateForAction(
          state,
          StackActions.replace('Home', { screen: 'Test' }) as Action
        );

        expect(nextState?.routes).toHaveLength(1);
        expect(nextState?.routes[0]?.key).not.toBe('Home-test');
        expect(nextState?.routes[0]?.params).toEqual({ screen: 'Test' });
      });

      it('still pushes the base route when the base router does not land on it', () => {
        const state = makeState([makeRoute('Home', { params: { id: '1' } }), makeRoute('Details')]);
        const nextState = router.getStateForAction(
          state,
          StackActions.push('Home', { id: '2' }) as Parameters<typeof getStateForAction>[1],
          {
            ...configOptions,
            routeGetIdList: { Home: ({ params }) => (params as { id?: string } | undefined)?.id },
          }
        ) as State | null;

        expect(nextState?.routes.map((r) => r.name)).toEqual(['Home', 'Details', 'Home']);
        expect(nextState?.routes[0]?.params).toEqual({ id: '1' });
        expect(nextState?.routes[2]?.params).toEqual({ id: '2' });
        expect(nextState?.index).toBe(2);
      });
    });

    it('REMOVE with source removes the route and the routes dismissed with it', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { closing: true }),
        makeRoute('Settings', { dismissing: true }),
      ]);
      const nextState = getStateForAction(state, {
        ...TrueSheetActions.remove(),
        source: 'Details-test',
      });

      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home']);
      expect(nextState?.index).toBe(0);
    });

    it('REMOVE without source removes the first closing route', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { closing: true }),
        makeRoute('Settings', { dismissing: true }),
      ]);
      const nextState = getStateForAction(state, TrueSheetActions.remove());

      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home']);
    });

    it.each([
      ['pop', TrueSheetActions.pop()],
      ['swipe', { type: 'WILL_DISMISS', source: 'Details-test' } as const],
    ])('REMOVE keeps a route pushed during a %s', (_, action) => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);
      const popped = getStateForAction(state, action)!;
      expect(popped.routes[1]?.closing).toBe(true);
      const pushed = getStateForAction(popped, TrueSheetActions.push('Settings'))!;
      const nextState = getStateForAction(pushed, {
        ...TrueSheetActions.remove(),
        source: 'Details-test',
      });

      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home', 'Settings']);
      expect(nextState?.index).toBe(1);
    });

    it('keeps a sheet pushed by a blur listener before WILL_DISMISS', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const closing = getStateForAction(state, { type: 'WILL_DISMISS', source: 'Details-test' })!;

      expect(closing.routes[1]?.closing).toBe(true);
      expect(closing.routes[2]).toBe(state.routes[2]);
    });

    it('REMOVE of a dismissing route keeps a route pushed during the dismiss', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const popped = getStateForAction(state, TrueSheetActions.pop(2))!;
      const pushed = getStateForAction(popped, TrueSheetActions.push('Profile'))!;
      expect(getStateForAction(pushed, { type: 'WILL_DISMISS', source: 'Settings-test' })).toBe(
        pushed
      );
      const afterSettings = getStateForAction(pushed, {
        ...TrueSheetActions.remove(),
        source: 'Settings-test',
      })!;
      const nextState = getStateForAction(afterSettings, {
        ...TrueSheetActions.remove(),
        source: 'Details-test',
      });

      expect(afterSettings.routes.map((r) => r.name)).toEqual(['Home', 'Details', 'Profile']);
      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home', 'Profile']);
      expect(nextState?.index).toBe(1);
    });

    it('REMOVE of a route that was not popped removes all routes above it', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, {
        ...TrueSheetActions.remove(),
        source: 'Details-test',
      });

      expect(nextState?.routes.map((r) => r.name)).toEqual(['Home']);
      expect(nextState?.index).toBe(0);
    });

    it('REMOVE returns the state unchanged when no route matches', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);
      const nextState = getStateForAction(state, TrueSheetActions.remove());

      expect(nextState).toBe(state);
    });

    it('RESIZE sets resizeIndex and bumps resizeKey on the current route', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);

      const resized = getStateForAction(state, TrueSheetActions.resize(1));
      expect(resized?.routes[1]?.resizeIndex).toBe(1);
      expect(resized?.routes[1]?.resizeKey).toBe(1);

      // Resizing to the same detent again still bumps resizeKey
      const resizedAgain = getStateForAction(resized as State, TrueSheetActions.resize(1));
      expect(resizedAgain?.routes[1]?.resizeKey).toBe(2);
    });

    it('RESIZE targets the source route when target matches the state key', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = getStateForAction(state, {
        ...TrueSheetActions.resize(1),
        source: 'Details-test',
        target: state.key,
      });

      expect(nextState?.routes[1]?.resizeIndex).toBe(1);
      expect(nextState?.routes[2]?.resizeIndex).toBeUndefined();
    });
  });

  // A navigator nested in a route focuses it when it handles a NAVIGATE, e.g. a tab press
  describe('getStateForRouteFocus', () => {
    const router = createRouter();

    const focusRoute = (state: State, key: string) =>
      router.getStateForRouteFocus(state, key) as State;

    const removeRoute = (state: State, source: string) =>
      router.getStateForAction(
        state,
        { ...TrueSheetActions.remove(), source },
        configOptions
      ) as State;

    it('dismisses the sheets above the base route instead of removing them', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = focusRoute(state, 'Home-test');

      expect(nextState.routes.map((r) => r.name)).toEqual(['Home', 'Details', 'Settings']);
      expect(nextState.routes[1]?.closing).toBe(true);
      expect(nextState.routes[2]?.dismissing).toBe(true);
      expect(nextState.index).toBe(2);

      const removed = removeRoute(nextState, 'Details-test');
      expect(removed.routes.map((r) => r.name)).toEqual(['Home']);
    });

    it('dismisses the sheets above a sheet below the focused one', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const nextState = focusRoute(state, 'Details-test');

      expect(nextState.routes.map((r) => r.name)).toEqual(['Home', 'Details', 'Settings']);
      expect(nextState.routes[1]?.closing).toBeUndefined();
      expect(nextState.routes[2]?.closing).toBe(true);
    });

    it('keeps the sheets dismissing when the base route is focused again', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details'), makeRoute('Settings')]);
      const focused = focusRoute(state, 'Home-test');
      const focusedAgain = focusRoute(focused, 'Home-test');

      expect(focusedAgain).toBe(focused);
    });

    it('dismisses a sheet pushed during a previous dismissal when the base is focused again', () => {
      const state = makeState([makeRoute('Home'), makeRoute('Details')]);
      const focused = focusRoute(state, 'Home-test');
      const pushed = router.getStateForAction(
        focused,
        TrueSheetActions.push('Settings'),
        configOptions
      ) as State;
      const refocused = focusRoute(pushed, 'Home-test');

      expect(refocused.routes[2]?.closing).toBe(true);
      const removed = removeRoute(refocused, 'Details-test');
      expect(removed.routes.map((r) => r.name)).toEqual(['Home', 'Settings']);
      expect(removed.index).toBe(1);
    });

    it('keeps the newer stack mounted until its own dismissal finishes', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { closing: true }),
        makeRoute('Settings'),
        makeRoute('Profile'),
      ]);
      const focused = focusRoute(state, 'Home-test');
      const removed = removeRoute(focused, 'Details-test');

      expect(removed.routes.map((r) => r.name)).toEqual(['Home', 'Settings', 'Profile']);
      expect(removed.routes[1]?.closing).toBe(true);
      expect(removed.routes[2]?.dismissing).toBe(true);
      expect(removeRoute(removed, 'Settings-test').routes).toEqual([state.routes[0]]);
    });

    it('returns the state as is for the focused route, a leaving route or an unknown key', () => {
      const state = makeState([
        makeRoute('Home'),
        makeRoute('Details', { closing: true }),
        makeRoute('Settings', { dismissing: true }),
      ]);

      expect(focusRoute(state, 'Settings-test')).toBe(state);
      expect(focusRoute(state, 'Details-test')).toBe(state);
      expect(focusRoute(state, 'Profile-test')).toBe(state);
    });
  });

  describe('TrueSheetActions', () => {
    it('creates plain action objects', () => {
      expect(TrueSheetActions.push('Details', { id: 1 })).toEqual({
        type: 'PUSH',
        payload: { name: 'Details', params: { id: 1 } },
      });
      expect(TrueSheetActions.pop()).toEqual({ type: 'POP', payload: { count: 1 } });
      expect(TrueSheetActions.popTo('Details')).toEqual({
        type: 'POP_TO',
        payload: { name: 'Details', params: undefined, merge: undefined },
      });
      expect(TrueSheetActions.popToTop()).toEqual({ type: 'POP_TO_TOP' });
      expect(TrueSheetActions.replace('Details')).toEqual({
        type: 'REPLACE',
        payload: { name: 'Details', params: undefined },
      });
      expect(TrueSheetActions.resize(1)).toEqual({ type: 'RESIZE', index: 1 });
      expect(TrueSheetActions.dismiss()).toEqual({ type: 'DISMISS' });
      expect(TrueSheetActions.remove()).toEqual({ type: 'REMOVE' });
    });
  });
});
