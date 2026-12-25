import { act, render, renderHook } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { Drawer, type DrawerState } from '../web/drawer';
import { closestIndex, getDetentGeometry, interpolateDetent, nextIndex } from '../web/detents';
import { useIsHydrated } from '../web/hydration';
import {
  blurFieldBehind,
  getVisibleSlide,
  revealFocusedElement,
  useKeyboardViewport,
} from '../web/keyboard';
import { useSheetScroll } from '../web/scroll';

jest.mock('../web/hydration', () => ({ useIsHydrated: jest.fn(() => true) }));
jest.mock('../web/keyboard', () => ({
  ...jest.requireActual('../web/keyboard'),
  revealFocusedElement: jest.fn(),
  getVisibleSlide: jest.fn(() => 1),
}));
jest.mock('react-dom', () => ({ createPortal: jest.fn() }), { virtual: true });
jest.mock('@radix-ui/react-dialog', () => ({
  Root: ({ children }: { children: React.ReactNode }) => children,
  Content: 'dialog',
}));
jest.mock('@radix-ui/react-presence', () => ({
  Presence: ({ children }: { children: React.ReactNode }) => children,
}));

const options = { gap: 0, shadowSize: 0, contentHeight: 300, peekHeight: 96 };

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
});

describe('web keyboard viewport', () => {
  type Listener = (event: object) => void;
  class Field {
    blur = jest.fn();
    focus = jest.fn();
    constructor(private inSheet = true) {}
    matches() {
      return true;
    }
    closest() {
      return this.inSheet ? { contains: () => false } : null;
    }
  }
  const originals = { ...window, HTMLElement: global.HTMLElement };
  let unmountHook = () => {};

  function setup({ ios = false } = {}) {
    const listeners: Record<string, Set<Listener>> = {};
    const target = {
      addEventListener: (name: string, handler: Listener) =>
        (listeners[name] ??= new Set()).add(handler),
      removeEventListener: (name: string, handler: Listener) => listeners[name]?.delete(handler),
    };
    const emit = (name: string, event = {}) =>
      act(() => listeners[name]?.forEach((handler) => handler(event)));
    const probe = { style: {}, offsetHeight: 864, remove: jest.fn() };
    const root = { clientHeight: 864 };
    const viewport = { ...target, height: 864, offsetTop: 0, scale: 1 };
    const document = {
      ...target,
      activeElement: null as Field | null,
      body: { appendChild: jest.fn() },
      documentElement: root,
      createElement: () => probe,
    };
    Object.assign(window, {
      ...target,
      document,
      visualViewport: viewport,
      HTMLElement: Field,
      CSS: { supports: () => ios },
    });
    const field = new Field();
    const sheet = { current: { contains: (node: unknown) => node === field } };
    const result = renderHook(
      (enabled: boolean) =>
        useKeyboardViewport(enabled, sheet as unknown as { current: HTMLElement }),
      { initialProps: true }
    );
    unmountHook = result.unmount;
    const openKeyboard = (focused: Field, height = 500) => {
      document.activeElement = focused;
      viewport.height = height;
      emit('resize');
    };
    return { ...result, emit, probe, root, viewport, document, field, openKeyboard };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    unmountHook();
    jest.useRealTimers();
    const { document, visualViewport, addEventListener, removeEventListener } = originals;
    Object.assign(window, { document, visualViewport, addEventListener, removeEventListener });
    Object.assign(global, { HTMLElement: originals.HTMLElement, CSS: undefined });
  });

  it('excludes the returning Chrome toolbar when the keyboard opens after a swipe', () => {
    const { result, emit, probe, root, viewport, field, openKeyboard } = setup();
    root.clientHeight = 944;
    viewport.height = 944;
    emit('resize');
    expect(result.current).toBeUndefined();

    probe.offsetHeight = 944;
    viewport.offsetTop = 376;
    openKeyboard(field, 568);
    expect(result.current).toEqual({ top: 376, height: 488, layoutHeight: 944 });
    unmountHook();
    expect(probe.remove).toHaveBeenCalled();
  });

  it('ignores the keyboard of a field outside the sheet', () => {
    const { result, emit, document, field, openKeyboard } = setup();
    openKeyboard(new Field(false));
    expect(result.current).toBeUndefined();
    document.activeElement = field;
    emit('focusin');
    expect(result.current).toMatchObject({ height: 500 });
  });

  it('leaves with the focus, unless another field in the sheet takes it', () => {
    const { result, emit, document, field, openKeyboard } = setup();
    openKeyboard(field);
    document.activeElement = null;
    emit('focusout');
    document.activeElement = field;
    act(() => jest.advanceTimersByTime(16));
    expect(result.current).toMatchObject({ height: 500 });

    // The viewport is still small at this point
    document.activeElement = null;
    emit('focusout');
    act(() => jest.advanceTimersByTime(16));
    expect(result.current).toBeUndefined();
  });

  it('hides the keyboard with the sheet, which leaves from where it is', () => {
    const { result, rerender, field, openKeyboard } = setup();
    openKeyboard(field);
    rerender(false);
    expect(field.blur).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ height: 500 });
  });

  it('hides the keyboard of a field behind the sheet, not in it', () => {
    const { document, field } = setup();
    const sheet = { contains: (node: unknown) => node === field } as unknown as HTMLElement;
    document.activeElement = field;
    blurFieldBehind(sheet);
    expect(field.blur).not.toHaveBeenCalled();
    const behind = new Field(false);
    document.activeElement = behind;
    blurFieldBehind(sheet);
    expect(behind.blur).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'a tap', ios: true, focuses: 1 },
    { name: 'a tap outside the sheet', ios: true, inSheet: false, focuses: 0 },
    { name: 'a tap in Chrome', ios: false, focuses: 0 },
  ])('focuses without scrolling the page on iOS: $name', ({ ios, inSheet = true, focuses }) => {
    const { emit } = setup({ ios });
    const field = new Field(inSheet);
    const preventDefault = jest.fn();
    emit('mousedown', { target: field, preventDefault });
    expect(field.focus.mock.calls).toEqual(Array(focuses).fill([{ preventScroll: true }]));
    // The tap would focus it again
    expect(preventDefault).toHaveBeenCalledTimes(focuses);
  });
});

describe('web detent geometry', () => {
  it('retains fractional heights above the keyboard and caps the visible sheet', () => {
    const points = [0.4, 1, 'auto', 'peek'] as const;
    expect(getDetentGeometry([...points], 1000, options).positions).toEqual([600, 0, 700, 904]);
    expect(
      getDetentGeometry([...points], 1000, {
        ...options,
        keyboardViewport: { top: 100, height: 600, layoutHeight: 1000 },
      }).positions
    ).toEqual([200, 0, 300, 504]);
  });

  it('reserves the detached gap and keeps the active index at coincident stops', () => {
    const { positions } = getDetentGeometry([0.5, 'auto', 1], 1000, {
      ...options,
      gap: 20,
      maxContentHeight: 400,
    });
    expect(positions).toEqual([580, 680, 580]);
    expect(closestIndex(positions, 580, 2)).toBe(2);
    expect(closestIndex(positions, 680, 2)).toBe(1);
  });

  it('steps to the nearest stop in a direction, past coincident ones', () => {
    expect(nextIndex([300, 600, 600, 1000], 1, 1)).toBe(3);
    expect(nextIndex([300, 600, 600, 1000], 2, -1)).toBe(0);
    expect(nextIndex([300, 600], 1, 1)).toBe(1);
    expect(nextIndex([600, 300, 1000], 1, 1)).toBe(0);
  });

  it('counts the latest visited of coincident detents, at rest and in between', () => {
    const geometry = getDetentGeometry([0.25, 0.5, 1], 800, { ...options, maxContentHeight: 400 });
    expect(geometry.positions).toEqual([600, 400, 400]);
    const index = (position: number, ...visited: number[]) =>
      interpolateDetent(geometry, position, visited).index;
    expect([index(400), index(400, 0), index(400, 1), index(400, 2)]).toEqual([1, 1, 1, 2]);
    expect([index(500, 0), index(500, 2), index(500, 0, 2)]).toEqual([0.5, 1, 1]);
    expect([index(400, 1, 2), index(400, 0, 2, 1)]).toEqual([1, 2]);
    expect(index(600, 2)).toBe(0);
  });

  it('runs to -1 between the lowest detent and the bottom edge, like native', () => {
    const geometry = getDetentGeometry([0.4, 1], 1000, options);
    expect(interpolateDetent(geometry, 800)).toEqual({ index: -0.5, detent: 0.2 });
    expect(interpolateDetent(geometry, 1000)).toEqual({ index: -1, detent: 0 });
    expect(interpolateDetent(geometry, 1016)).toEqual({ index: -1, detent: 0 });
  });

  it('rounds toward the larger sheet without dropping an exact device pixel', () => {
    const scale = jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
    try {
      expect(getDetentGeometry([0.5005], 1000, options).positions).toEqual([1498 / 3]);
      expect(getDetentGeometry(['auto'], 1402 / 3, options).positions).toEqual([502 / 3]);
    } finally {
      scale.mockRestore();
    }
  });
});

function drawerState(): DrawerState {
  return {
    ...options,
    open: true,
    index: 0,
    activeSnapPoint: 0.3,
    snapPoints: [0.3, 0.6, 1],
    dimmed: true,
    fadeFromIndex: 1,
    initialAnimated: false,
    animated: false,
    draggable: true,
    dismissible: true,
    dismissThreshold: 'half',
    onDismiss: jest.fn(),
    onDismissAttempt: jest.fn(),
    onPositionChange: jest.fn(),
    onDrag: jest.fn(),
    onRelease: jest.fn(),
    setActiveSnapPoint: jest.fn(),
    overlay: { current: null },
    children: null,
  };
}

describe('web drawer', () => {
  const sheet = (state: DrawerState) => (
    <Drawer.Root {...state}>
      <Drawer.Overlay style={{}} />
      <Drawer.Content style={{}}>
        <Drawer.Handle style={{}} />
      </Drawer.Content>
    </Drawer.Root>
  );

  it('places the card in CSS until hydration and preserves the initial animation setting', () => {
    const state = drawerState();
    (useIsHydrated as jest.Mock).mockReturnValue(false);
    const result = render(sheet(state));
    const wrapper = () => result.UNSAFE_root.findByProps({ 'data-truesheet-wrapper': '' }).props;
    expect(wrapper().style['--sheet-origin']).toContain('var(--sheet-viewport, 100vh)');
    expect(wrapper()['data-animated']).toBe(false);
    (useIsHydrated as jest.Mock).mockReturnValue(true);
    result.rerender(sheet(state));
    expect(wrapper()['data-animated']).toBe(false);
    expect(wrapper().style['--sheet-origin']).toBe('0px');
    expect(wrapper().style['--sheet-height']).toBe('300px');
    result.rerender(sheet({ ...state, open: false }));
    result.rerender(sheet(state));
    expect(wrapper()['data-animated']).toBe(true);
  });

  it('keeps the active index while the active detent is replaced', () => {
    const state = { ...drawerState(), activeSnapPoint: 0.6 };
    const result = render(sheet(state));
    const height = () =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-wrapper': '' }).props.style[
        '--sheet-height'
      ];
    expect(height()).toBe('600px');
    result.rerender(sheet({ ...state, snapPoints: [0.3, 0.7, 1] }));
    expect(height()).toBe('700px');
    result.rerender(sheet({ ...state, snapPoints: [0.3] }));
    expect(height()).toBe('300px');
  });

  it('starts the scroll at the lowest detent when the sheet cannot be dismissed', () => {
    const state = { ...drawerState(), gap: 20 };
    const result = render(sheet(state));
    const snaps = () =>
      result.UNSAFE_root.findAll(
        ({ props }: { props: Record<string, unknown> }) =>
          'data-truesheet-snap' in props && props['data-truesheet-snap'] !== 'exit'
      ).map((node: { props: { style: { top: number } } }) => node.props.style.top);
    const origin = () =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-wrapper': '' }).props.style[
        '--sheet-origin'
      ];
    expect(origin()).toBe('0px');
    expect(snaps()).toEqual([314, 608, 1000]);
    result.rerender(sheet({ ...state, dismissible: false }));
    expect(origin()).toBe('314px');
    expect(snaps()).toEqual([0, 294, 686]);
  });

  it('keeps the overflow of a closing sheet', () => {
    const result = render(sheet(drawerState()));
    const fixed = () =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-scroll': 'live' }).props[
        'data-truesheet-fixed'
      ];
    expect(fixed()).toBeUndefined();
    result.rerender(sheet({ ...drawerState(), open: false }));
    expect(fixed()).toBeUndefined();
    result.rerender(sheet({ ...drawerState(), draggable: false }));
    expect(fixed()).toBe('');
  });

  it('adopts its styles once instead of rendering a <style>', () => {
    const { document } = window;
    const replaceSync = jest.fn();
    const root = { adoptedStyleSheets: [] as unknown[] };
    Object.assign(global, {
      document: root,
      CSSStyleSheet: class {
        replaceSync = replaceSync;
      },
    });
    try {
      const result = render(
        <>
          {sheet(drawerState())}
          {sheet(drawerState())}
        </>
      );
      expect(root.adoptedStyleSheets).toHaveLength(1);
      expect(replaceSync).toHaveBeenCalledTimes(1);
      expect(result.UNSAFE_root.findAllByType('style' as never)).toHaveLength(0);
    } finally {
      Object.assign(global, { document });
    }
  });

  it('passes taps through below the dim detent and collapses a locked sheet on a dim tap', () => {
    const state = drawerState();
    const result = render(sheet(state));
    const overlay = () => result.UNSAFE_root.findByProps({ 'data-truesheet-overlay': '' }).props;
    expect(overlay().style.pointerEvents).toBe('none');
    result.rerender(sheet({ ...state, activeSnapPoint: 1, dismissible: false }));
    expect(overlay().style.pointerEvents).toBe('auto');
    overlay().onClick();
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.3);
    expect(state.onDismiss).not.toHaveBeenCalled();
    // A dim tap is not a dismiss attempt, matching iOS
    result.rerender(sheet({ ...state, dismissible: false, fadeFromIndex: 0 }));
    overlay().onClick();
    expect(state.onDismissAttempt).not.toHaveBeenCalled();
  });

  it('treats a tap on the scroller around the sheet as a dim tap', () => {
    const state = drawerState();
    const result = render(sheet(state));
    const tap = (target: unknown, currentTarget: unknown) =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-scroll': 'live' }).props.onClick({
        target,
        currentTarget,
      });
    tap('scroller', 'scroller');
    expect(state.onDismiss).not.toHaveBeenCalled();
    result.rerender(sheet({ ...state, activeSnapPoint: 1 }));
    tap('content', 'scroller');
    expect(state.onDismiss).not.toHaveBeenCalled();
    tap('scroller', 'scroller');
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('web scroll snapping', () => {
  // On the handle
  const mouseDown = { pointerType: 'mouse', button: 0, target: { closest: () => ({}) } };
  const mouseMove = { buttons: 1, pointerId: 1 };

  const { getComputedStyle } = global;

  let resizeScroller = () => {};
  beforeEach(() => {
    jest.useFakeTimers();
    global.ResizeObserver = class {
      constructor(callback: () => void) {
        resizeScroller = callback;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => {
    jest.useRealTimers();
    global.getComputedStyle = getComputedStyle;
  });

  function setup(state = drawerState(), origin = 0) {
    type Events = Record<string, (event: object) => void>;
    const listen = (events: Events) => (name: string, handler: (event: object) => void) => {
      events[name] = handler;
    };
    const events: Events = {};
    // The transform a slide has left, set by the test
    const slide = { y: 0, running: false };
    // The same for the keyboard moving the whole sheet
    const keyboardSlide = { y: 0, running: false };
    const animate = jest.fn((_: { translate: string[] }) => {
      slide.running = true;
      return { cancel: () => Object.assign(slide, { y: 0, running: false }) };
    });
    const wrapperStyle = { setProperty: jest.fn(), removeProperty: jest.fn() };
    const setWrapperAttribute = jest.fn();
    const node = {
      addEventListener: listen(events),
      animate: jest.fn((_: { translate: string[] }) => {
        keyboardSlide.running = true;
        return { cancel: () => Object.assign(keyboardSlide, { y: 0, running: false }) };
      }),
      getAnimations: () => (keyboardSlide.running ? [{ playState: 'running' }] : []),
      setAttribute: setWrapperAttribute,
      style: wrapperStyle,
    };
    const touched = {
      events: {} as Events,
      addEventListener: (name: string, handler: (event: object) => void) =>
        listen(touched.events)(name, handler),
    };
    Object.assign(window, { addEventListener: node.addEventListener });
    const mockAttributes = () => {
      const attributes = new Map<string, string>();
      return {
        toggleAttribute: (key: string, on: boolean) =>
          on ? attributes.set(key, '') : attributes.delete(key),
        setAttribute: (key: string, value: string) => attributes.set(key, value),
        removeAttribute: (key: string) => attributes.delete(key),
        getAttribute: (key: string) => attributes.get(key),
      };
    };
    const body = { style: { height: '' } };
    const footer = {
      // Where the footer's bottom edge stops following the bottom of the screen
      lowest: 300,
      getBoundingClientRect: () => ({
        top:
          drawer.getBoundingClientRect().top +
          Math.max(footer.lowest, origin + scroller.scrollTop - state.gap),
      }),
      animate: jest.fn((_: { translate: string[] }) => ({ cancel: jest.fn() })),
    };
    const drawer = {
      ...mockAttributes(),
      style: { minHeight: '' },
      contains: () => true,
      animate,
      getAnimations: () => (slide.running ? [{ playState: 'running' }] : []),
      querySelector: (selector: string) =>
        ({ '[data-truesheet-body]': body, '[data-truesheet-footer]': footer })[selector],
      getBoundingClientRect: jest.fn(() => ({ top: 1000 - origin - scroller.scrollTop + slide.y })),
    };
    const scroller = {
      ...node,
      ...mockAttributes(),
      clientHeight: 1000,
      contains: jest.fn((_: unknown) => true),
      getBoundingClientRect: () => ({ top: 0 }),
      scrollTop: 0,
      parentElement: node,
      querySelector: () => drawer,
      style: { clipPath: '' },
      setPointerCapture: jest.fn(),
    };
    global.getComputedStyle = ((element: unknown) => {
      const { y } = element === node ? keyboardSlide : slide;
      return {
        overflowY: (element as { overflowY?: string }).overflowY ?? 'visible',
        translate: y ? `0px ${y}px` : 'none',
      };
    }) as unknown as typeof getComputedStyle;
    const overlay = { style: { opacity: '' }, setAttribute: jest.fn() };
    state.overlay.current = overlay as unknown as HTMLDivElement;
    const result = renderHook(
      (props: DrawerState) => {
        const measured = { auto: props.contentHeight, peek: props.peekHeight };
        useSheetScroll(scroller as unknown as HTMLDivElement, props, {
          points: [props.contentHeight, 600, 1000]
            .slice(0, props.snapPoints.length)
            .map((height, i) => measured[props.snapPoints[i] as 'auto' | 'peek'] ?? height)
            .map((height) => height + props.gap - origin),
          origin,
          dismissDistance: props.dismissThreshold === 'short' ? 56 : props.contentHeight / 2,
          covered: props.keyboardViewport && !props.gap ? 1000 - props.keyboardViewport.height : 0,
        });
      },
      { initialProps: state }
    );
    const fire = (type: string, timeStamp = 0, event = {}) =>
      act(() =>
        events[type]!({
          type,
          timeStamp,
          target: touched,
          preventDefault: jest.fn(),
          touches: type === 'touchend' ? [] : [{ clientX: 0, clientY: 700, target: touched }],
          ...event,
        })
      );
    // Touch ends reach the touched element, not the scroller
    const lift = (timeStamp: number, clientY = 700, event = {}) =>
      act(() =>
        touched.events.touchend!({
          type: 'touchend',
          timeStamp,
          touches: [],
          changedTouches: [{ clientX: 0, clientY }],
          ...event,
        })
      );
    const scrollTo = (offset: number, timeStamp = 0) => {
      scroller.scrollTop = offset;
      fire('scroll', timeStamp);
    };
    const wheel = (deltaY: number, event = {}) => {
      const preventDefault = jest.fn();
      fire('wheel', 0, { deltaX: 0, deltaMode: 0, deltaY, preventDefault, ...event });
      return preventDefault;
    };
    const idle = () => act(() => jest.advanceTimersByTime(120));
    const helpers = { fire, lift, scrollTo, wheel, idle };
    return {
      scroller,
      wrapper: node,
      wrapperStyle,
      setWrapperAttribute,
      keyboardSlide,
      drawer,
      body,
      footer,
      slide,
      touched,
      state,
      overlay,
      ...helpers,
      ...result,
    };
  }

  const slideOf = (element: { animate: jest.Mock }) => element.animate.mock.lastCall?.[0].translate;

  it.each(['auto', 'peek'] as const)('slides a resize of `%s` once the sheet shows', (detent) => {
    const { scroller, drawer, state, rerender } = setup({
      ...drawerState(),
      snapPoints: [detent, 0.6, 1],
      activeSnapPoint: detent,
      contentHeight: 0,
      peekHeight: 0,
    });
    const resize = (height: number) =>
      rerender({ ...state, contentHeight: height, peekHeight: height });
    resize(200);
    resize(300);
    expect(scroller.scrollTop).toBe(300);
    expect(drawer.animate).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(16));
    resize(390);
    expect(scroller.scrollTop).toBe(390);
    expect(slideOf(drawer)).toEqual(['0 90px', '0 0']);
  });

  it('enters and exits over the revealed height', () => {
    const { scroller, wrapperStyle, state, rerender, scrollTo } = setup({
      ...drawerState(),
      snapPoints: ['auto', 0.6, 1],
      activeSnapPoint: 'auto',
      gap: 20,
      shadowSize: 10,
    });
    const travel = () => wrapperStyle.setProperty.mock.lastCall;
    expect(travel()).toEqual(['--sheet-travel', '330px']);
    rerender({ ...state, contentHeight: 400 });
    expect(travel()).toEqual(['--sheet-travel', '430px']);

    // Changing it during the entrance would make the sheet jump
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, contentHeight: 500 });
    expect(travel()).toEqual(['--sheet-travel', '430px']);

    scrollTo(200);
    rerender({ ...state, contentHeight: 500, open: false });
    expect(travel()).toEqual(['--sheet-travel', '210px']);
    // The fling that dismissed it goes on for a frame
    scrollTo(180);
    expect(scroller.scrollTop).toBe(180);
    scrollTo(190);
    expect(scroller.scrollTop).toBe(180);
  });

  it('stays at its detent while its screen is hidden', () => {
    const { scroller, drawer, setWrapperAttribute, overlay, state, scrollTo, idle, ...sheet } =
      setup({ ...drawerState(), index: 1, activeSnapPoint: 0.6 });
    act(() => jest.advanceTimersByTime(16));
    jest.mocked(state.onPositionChange).mockClear();

    // A tap on a link hides the screen before the sheet settles
    sheet.fire('touchstart');
    sheet.lift(50);
    Object.assign(scroller, { clientHeight: 0, scrollTop: 0 });
    act(() => resizeScroller());
    idle();
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(state.onPositionChange).not.toHaveBeenCalled();
    // The entrance would play again
    expect(setWrapperAttribute).toHaveBeenCalledWith('data-animated', 'false');
    expect(overlay.setAttribute).toHaveBeenCalledWith('data-animated', 'false');

    Object.assign(scroller, { clientHeight: 1000, scrollTop: 1000 });
    act(() => resizeScroller());
    expect(scroller.scrollTop).toBe(600);
    scrollTo(600);
    idle();
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(drawer.animate).not.toHaveBeenCalled();
  });

  it('keeps sliding when only the height of another detent changes', () => {
    const { drawer, slide, state, rerender } = setup({
      ...drawerState(),
      snapPoints: ['peek', 'auto', 1],
      activeSnapPoint: 'peek',
    });
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, peekHeight: 200 });
    slide.y = 60;
    rerender({ ...state, peekHeight: 200, contentHeight: 400 });
    expect(slide.running).toBe(true);
    expect(drawer.animate).toHaveBeenCalledTimes(1);
  });

  it('slides intrinsic auto changes but follows user input directly', () => {
    const { scroller, drawer, state, rerender, fire, scrollTo } = setup({
      ...drawerState(),
      snapPoints: ['auto', 0.6, 1],
      activeSnapPoint: 'auto',
    });
    expect(drawer.animate).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, contentHeight: 390 });
    expect(scroller.scrollTop).toBe(390);
    expect(slideOf(drawer)).toEqual(['0 90px', '0 0']);

    drawer.animate.mockClear();
    fire('touchstart');
    scrollTo(230);
    rerender({ ...state, contentHeight: 350 });
    expect(scroller.scrollTop).toBe(230);
    expect(drawer.animate).not.toHaveBeenCalled();
  });

  it('slides with the keyboard as a whole and back', () => {
    const { wrapper, wrapperStyle, drawer, overlay, keyboardSlide, state, ...sheet } = setup();
    const frame = () => act(() => jest.advanceTimersByTime(16));
    frame();
    const { opacity } = overlay.style;
    const keyboardViewport = { height: 600, top: 0, layoutHeight: 1000 };
    sheet.rerender({ ...state, keyboardViewport });
    expect(slideOf(wrapper)).toEqual(['0 400px', '0 0']);
    expect(drawer.animate).not.toHaveBeenCalled();

    // Only the keyboard moves it, not a detent change
    keyboardSlide.y = 100;
    drawer.getBoundingClientRect.mockReturnValue({ top: 400 });
    frame();
    expect(state.onPositionChange).toHaveBeenLastCalledWith(400, 100, 0);
    expect(overlay.style.opacity).toBe(opacity);

    // It turns around where it is, with the part under the keyboard still covered
    sheet.rerender(state);
    expect(slideOf(wrapper)).toEqual(['0 -300px', '0 0']);
    expect(wrapperStyle.setProperty).toHaveBeenCalledWith('--sheet-uncovered', '300px');
    wrapperStyle.removeProperty.mockClear();
    keyboardSlide.running = false;
    frame();
    expect(wrapperStyle.removeProperty).toHaveBeenCalledWith('--sheet-uncovered');
  });

  it('does not slide when the browser only pans the page', () => {
    const { wrapper, state, rerender } = setup();
    act(() => jest.advanceTimersByTime(16));
    const keyboardViewport = { height: 600, top: 0, layoutHeight: 1000 };
    rerender({ ...state, keyboardViewport });
    wrapper.animate.mockClear();
    rerender({ ...state, keyboardViewport: { ...keyboardViewport, top: 200 } });
    expect(wrapper.animate).not.toHaveBeenCalled();
  });

  it('starts the slide with the focused field above the keyboard', () => {
    const { wrapper, keyboardSlide, state, rerender } = setup();
    act(() => jest.advanceTimersByTime(16));
    const setKeyframes = jest.fn();
    wrapper.animate.mockImplementationOnce(() => {
      Object.assign(keyboardSlide, { y: 400, running: true });
      return { cancel: jest.fn(), effect: { target: wrapper, setKeyframes } };
    });
    jest.mocked(getVisibleSlide).mockReturnValueOnce(0.25);
    jest.mocked(revealFocusedElement).mockClear();
    rerender({ ...state, keyboardViewport: { height: 600, top: 0, layoutHeight: 1000 } });
    expect(setKeyframes).toHaveBeenCalledWith({ translate: ['0 100px', '0 0'] });
    expect(revealFocusedElement).toHaveBeenCalled();
  });

  it('follows native scrolling and reports the settled detent once', () => {
    const { scroller, state, overlay, body, fire, lift, scrollTo, idle } = setup();
    expect(scroller.scrollTop).toBe(300);
    fire('touchstart');
    scrollTo(450);
    expect(state.onDrag).toHaveBeenCalledTimes(1);
    expect(state.onPositionChange).toHaveBeenLastCalledWith(550, 0, 0);
    expect(overlay.style.opacity).toBe('0.5');
    expect(body.style.height).toBe('450px');
    lift(300);
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    scrollTo(600);
    fire('scrollend');
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('settles after a pause without scrollend, but not while a finger is down', () => {
    const { state, fire, lift, scrollTo, idle } = setup();
    fire('touchstart');
    scrollTo(600);
    idle();
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    lift(1000);
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('waits for the browser to reach a detent, even when a busy page misses its scroll', () => {
    const { scroller, drawer, state, fire, lift, scrollTo, idle } = setup();
    fire('touchstart');
    scrollTo(500);
    lift(1000);
    idle();
    idle();
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(500);
    expect(drawer.animate).not.toHaveBeenCalled();
    scrollTo(600);
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it.each([
    { detent: 'active', offset: 300, index: 0 },
    { detent: 'next', offset: 600, index: 1 },
  ])('does not slide to the $detent detent when the browser took it there', ({ offset, index }) => {
    const { scroller, drawer, state, rerender, fire, lift, scrollTo, idle } = setup();
    act(() => jest.advanceTimersByTime(32));
    fire('touchstart');
    scrollTo(500);
    lift(1000);
    // Its scroll event is still to come
    scroller.scrollTop = offset;
    idle();
    if (index) rerender({ ...state, index, activeSnapPoint: state.snapPoints[index]! });
    expect(scroller.scrollTop).toBe(offset);
    expect(drawer.animate).not.toHaveBeenCalled();
  });

  it('leaves the sheet with a finger that grabs it before its new detent renders', () => {
    const { scroller, drawer, state, rerender, fire, lift, scrollTo, idle } = setup();
    fire('touchstart');
    scrollTo(600);
    lift(1000);
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
    fire('touchstart', 1200);
    scrollTo(640, 1220);
    rerender({ ...state, index: 1, activeSnapPoint: 0.6 });
    expect(scroller.scrollTop).toBe(640);
    expect(drawer.animate).not.toHaveBeenCalled();
    // `resize()` still wins over the finger
    rerender({ ...state, index: 2, activeSnapPoint: 1 });
    expect(scroller.scrollTop).toBe(1000);
  });

  it('keeps the body within the detents, above the gap', () => {
    const { body, fire, scrollTo } = setup({ ...drawerState(), gap: 20 });
    fire('touchstart');
    scrollTo(200);
    expect(body.style.height).toBe('300px');
    scrollTo(1080);
    expect(body.style.height).toBe('1000px');
  });

  it('floats a detached sheet at its lowest detent and clips it above', () => {
    const { scroller, fire, scrollTo } = setup({ ...drawerState(), gap: 20 });
    fire('touchstart');
    scrollTo(250);
    expect(scroller.getAttribute('data-truesheet-raised')).toBeUndefined();
    expect(scroller.style.clipPath).toContain('inset(0px 0px 0px');
    scrollTo(400);
    expect(scroller.getAttribute('data-truesheet-raised')).toBe('');
    expect(scroller.style.clipPath).toContain('inset(0px var(--sheet-shadow) var(--sheet-gap)');
  });

  it('clips the hit area to the sheet only at rest', () => {
    const { scroller, fire, lift, idle } = setup();
    act(() => jest.advanceTimersByTime(32));
    const atRest =
      'inset(calc(700px - var(--sheet-shadow)) 0px calc(var(--sheet-gap) - var(--sheet-shadow))';
    expect(scroller.style.clipPath).toContain(atRest);
    fire('touchstart');
    expect(scroller.style.clipPath).toContain('inset(0px 0px 0px');
    lift(50);
    idle();
    expect(scroller.style.clipPath).toContain(atRest);
  });

  it('extends lists only while the sheet is away from its detent, not on touch', () => {
    const { scroller, slide, state, rerender, fire, lift, scrollTo, idle } = setup();
    const moving = () => scroller.getAttribute('data-truesheet-moving');
    fire('touchstart');
    expect(moving()).toBeUndefined();
    scrollTo(340);
    expect(moving()).toBe('');
    scrollTo(300);
    expect(moving()).toBeUndefined();
    lift(1000);
    idle();
    rerender({ ...state, index: 1 });
    expect(moving()).toBe('');
    slide.running = false;
    act(() => jest.advanceTimersByTime(16));
    expect(moving()).toBeUndefined();
  });

  it('holds the active snap point until a drag is deliberate', () => {
    const { scroller, state, fire, lift, scrollTo, idle, rerender } = setup();
    const snapping = () => scroller.getAttribute('data-truesheet-snapping');
    fire('touchstart');
    scrollTo(340);
    expect(snapping()).toBe('hold');
    lift(30);
    scrollTo(300);
    idle();
    expect(snapping()).toBeUndefined();
    fire('touchstart');
    scrollTo(356);
    expect(snapping()).toBeUndefined();
    lift(1000);
    scrollTo(300);
    idle();

    rerender({ ...state, dismissThreshold: 'short' });
    fire('touchstart');
    scrollTo(276);
    expect(snapping()).toBeUndefined();
  });

  it('turns snapping off while the snap points of a hold come back', () => {
    const { scroller, fire, scrollTo } = setup();
    const snapping = () => scroller.getAttribute('data-truesheet-snapping');
    const layout = jest.spyOn(scroller, 'getBoundingClientRect');
    layout.mockImplementation(() => {
      expect(snapping()).toBe('off');
      return { top: 0 };
    });
    fire('touchstart');
    scrollTo(356);
    expect(layout).toHaveBeenCalledTimes(1);
    expect(snapping()).toBeUndefined();
  });

  it('does not hold the old detent before the one the sheet arrived at renders', () => {
    const { scroller, state, rerender, fire, lift, scrollTo, idle } = setup();
    const snapping = () => scroller.getAttribute('data-truesheet-snapping');
    fire('touchstart');
    scrollTo(600);
    lift(1000);
    idle();
    fire('touchstart', 1200);
    expect(snapping()).toBeUndefined();
    lift(1300);
    rerender({ ...state, index: 1, activeSnapPoint: 0.6 });
    fire('touchstart', 1400);
    expect(snapping()).toBe('hold');
  });

  it('unlocks the list on lift at the top without waiting for another scroll or scrollend', () => {
    const { drawer, fire, lift, scrollTo } = setup();
    const locked = () => drawer.getAttribute('data-truesheet-scroll-locked');
    drawer.setAttribute('data-truesheet-scroll-locked', '');
    fire('touchstart');
    scrollTo(1000);
    expect(locked()).toBe('');
    lift(1000);
    expect(locked()).toBeUndefined();
    fire('touchstart', 1050);
    expect(locked()).toBeUndefined();
    lift(1100);
    scrollTo(990);
    expect(locked()).toBe('');
    scrollTo(1000);
    expect(locked()).toBeUndefined();
    scrollTo(700);
    expect(locked()).toBe('');
  });

  it.each([
    { threshold: 'half', distance: 150 },
    { threshold: 'short', distance: 56 },
  ] as const)('lets go of the sheet for a touch past the $threshold threshold', (item) => {
    const { threshold, distance } = item;
    const { scroller, state, fire, lift, scrollTo, idle } = setup({
      ...drawerState(),
      dismissThreshold: threshold,
    });
    const snapping = () => scroller.getAttribute('data-truesheet-snapping');
    fire('touchstart');
    scrollTo(310 - distance, 10000);
    expect(snapping()).toBeUndefined();
    scrollTo(299 - distance, 20000);
    expect(snapping()).toBe('off');
    idle();
    expect(snapping()).toBe('off');
    scrollTo(290, 30000);
    expect(snapping()).toBeUndefined();
    scrollTo(299 - distance, 40000);
    lift(50000);
    expect(snapping()).toBe('off');
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('counts the speed of a touch only until the finger stops', () => {
    const { scroller, state, fire, lift, scrollTo, idle } = setup();
    fire('touchstart');
    scrollTo(230, 60);
    expect(scroller.getAttribute('data-truesheet-snapping')).toBe('off');
    idle();
    expect(scroller.getAttribute('data-truesheet-snapping')).toBeUndefined();
    lift(200);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('preserves momentum when the browser toolbar hides during a snap', () => {
    const { scroller, state, fire, lift, scrollTo, rerender } = setup();
    fire('touchstart');
    scrollTo(420);
    lift(125);
    rerender({ ...state, contentHeight: 317 });
    expect(scroller.scrollTop).toBe(420);
    scrollTo(600);
    fire('scrollend');
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('slides a resize without a drag or intermediate stops', () => {
    const { scroller, drawer, footer, slide, state, body, rerender, fire } = setup();
    rerender({ ...state, index: 2 });
    expect(scroller.scrollTop).toBe(1000);
    expect(slideOf(drawer)).toEqual(['0 700px', '0 0']);
    // The footer cancels it out to stay at the bottom edge
    expect(slideOf(footer)).toEqual(['0 -700px', '0 0']);
    slide.y = 400;
    act(() => jest.advanceTimersByTime(16));
    expect(body.style.height).toBe('600px');
    expect(state.onPositionChange).toHaveBeenLastCalledWith(400, 0, 2);
    fire('scroll');
    fire('scrollend');
    expect(drawer.animate).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(state.onDrag).not.toHaveBeenCalled();
  });

  it('slides a footer in from below when the lowest detent has no room for it', () => {
    const { footer, state, slide, rerender } = setup();
    footer.lowest = 364;
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, index: 2 });
    expect(slideOf(footer)).toEqual(['0 -636px', '0 0']);
    slide.running = false;
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, index: 0 });
    expect(slideOf(footer)).toEqual(['0 636px', '0 0']);
  });

  it.each([
    { change: 'grows', to: 390 },
    { change: 'shrinks', to: 210 },
  ])('keeps the bottom edge and footer in place while the content $change', ({ to }) => {
    const { scroller, drawer, footer, slide, state, rerender } = setup({
      ...drawerState(),
      snapPoints: ['auto'],
      activeSnapPoint: 'auto',
      gap: 16,
    });
    act(() => jest.advanceTimersByTime(16));
    footer.lowest = to;
    rerender({ ...state, contentHeight: to });
    expect(slideOf(drawer)).toEqual([`0 ${to - 300}px`, '0 0']);
    expect(slideOf(footer)).toEqual([`0 ${300 - to}px`, '0 0']);
    slide.y = to - 300;
    act(() => jest.advanceTimersByTime(16));
    expect(drawer.style.minHeight).toBe('300px');
    expect(scroller.getAttribute('data-truesheet-raised')).toBe('');
    Object.assign(slide, { y: 0, running: false });
    act(() => jest.advanceTimersByTime(16));
    expect(drawer.style.minHeight).toBe('');
    expect(scroller.getAttribute('data-truesheet-raised')).toBeUndefined();
  });

  it('gives a detached sheet its full height from the first frame of a slide', () => {
    const { scroller, state, rerender } = setup({ ...drawerState(), gap: 16 }, 0);
    expect(scroller.getAttribute('data-truesheet-raised')).toBeUndefined();
    rerender({ ...state, index: 2 });
    expect(scroller.getAttribute('data-truesheet-raised')).toBe('');
  });

  it('continues an interrupted slide from where it is', () => {
    const { drawer, slide, state, rerender } = setup();
    rerender({ ...state, index: 2 });
    slide.y = 400;
    act(() => jest.advanceTimersByTime(16));
    rerender({ ...state, index: 0 });
    expect(slideOf(drawer)).toEqual(['0 -300px', '0 0']);
  });

  it.each([
    { distance: 80, index: 0, from: -80 },
    { distance: 200, index: 1, from: 100 },
  ])('slides a mouse release to detent $index before restoring snap', (item) => {
    const { distance, index, from } = item;
    const { scroller, drawer, state, fire, rerender } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 500, { ...mouseMove, clientY: 700 - distance });
    fire('scroll', 510);
    expect(scroller.getAttribute('data-truesheet-snapping')).toBe('off');
    fire('pointerup', 900, { clientY: 700 - distance });
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    if (index) {
      expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
      expect(scroller.getAttribute('data-truesheet-snapping')).toBe('off');
      rerender({ ...state, index });
    }
    expect(slideOf(drawer)).toEqual([`0 ${from}px`, '0 0']);
    expect(scroller.getAttribute('data-truesheet-snapping')).toBeUndefined();
  });

  it('dismisses with a mouse release that comes before its scroll event', () => {
    const { state, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 500, { ...mouseMove, clientY: 900 });
    fire('pointerup', 900, { clientY: 900 });
    expect(state.onDrag).toHaveBeenCalledTimes(1);
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    { time: 40, flick: true },
    { time: 300, flick: false },
  ])('flicks an 80 px mouse drag over $time ms: $flick', ({ time, flick }) => {
    const { fire, state } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 0, { ...mouseMove, clientY: 695 });
    for (let i = 1; i <= 4; i++) {
      fire('pointermove', (i * time) / 4, { ...mouseMove, clientY: 700 - i * 20 });
      fire('scroll', (i * time) / 4);
    }
    fire('pointerup', time + 5, { clientY: 620 });
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(Number(flick));
  });

  it('does not flick in the original direction after a mouse drag reverses', () => {
    const { drawer, state, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 100, { ...mouseMove, clientY: 560 });
    fire('scroll', 100);
    fire('pointermove', 150, { ...mouseMove, clientY: 635 });
    fire('scroll', 150);
    fire('pointerup', 160, { clientY: 635 });
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(state.onDismiss).not.toHaveBeenCalled();
    expect(slideOf(drawer)).toEqual(['0 -65px', '0 0']);
  });

  it('lets the browser move the sheet with the wheel and reports where it rests', () => {
    const { scroller, drawer, state, fire, scrollTo, wheel, idle } = setup();
    expect(wheel(20)).not.toHaveBeenCalled();
    scrollTo(450);
    expect(state.onPositionChange).toHaveBeenLastCalledWith(550, 0, 0);
    // The fingers rest on the trackpad
    fire('scrollend');
    idle();
    expect(scroller.scrollTop).toBe(450);
    expect(drawer.animate).not.toHaveBeenCalled();
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    scrollTo(600);
    fire('scrollend');
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it.each([
    { threshold: 'half', distance: 150 },
    { threshold: 'short', distance: 56 },
  ] as const)('lets go of the sheet for a wheel past the $threshold threshold', (item) => {
    const { threshold, distance } = item;
    const { scroller, state, fire, scrollTo, wheel, idle } = setup({
      ...drawerState(),
      dismissThreshold: threshold,
    });
    const snapping = () => scroller.getAttribute('data-truesheet-snapping');
    wheel(-20);
    scrollTo(300 - distance);
    expect(snapping()).toBeUndefined();
    scrollTo(299 - distance);
    expect(snapping()).toBe('exit');
    fire('scrollend');
    idle();
    expect(snapping()).toBe('exit');
    expect(state.onDismiss).not.toHaveBeenCalled();
    wheel(20);
    scrollTo(290);
    expect(snapping()).toBeUndefined();
    scrollTo(30);
    expect(state.onDismiss).not.toHaveBeenCalled();
    scrollTo(20);
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('counts the speed of a wheel only until it stops', () => {
    const { scroller, state, scrollTo, wheel, idle } = setup();
    for (let i = 0; i < 3; i++) {
      wheel(-30, { timeStamp: i * 16 });
      scrollTo(270 - i * 30);
    }
    expect(scroller.getAttribute('data-truesheet-snapping')).toBe('exit');
    idle();
    expect(scroller.getAttribute('data-truesheet-snapping')).toBeUndefined();
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('moves the sheet for mouse wheel steps that Safari ignores', () => {
    const { scroller, drawer, state, wheel, idle } = setup();
    const step = { cancelable: true };
    expect(wheel(-4, step)).not.toHaveBeenCalled();
    expect(wheel(-3, { ...step, deltaMode: 1 })).toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(248);
    expect(slideOf(drawer)).toEqual(['0 -52px', '0 0']);
    expect(scroller.getAttribute('data-truesheet-snapping')).toBe('off');
    idle();
    expect(scroller.scrollTop).toBe(300);
    expect(scroller.getAttribute('data-truesheet-snapping')).toBeUndefined();
    expect(state.onDismiss).not.toHaveBeenCalled();
    wheel(-75, step);
    wheel(-75, step);
    expect(state.onDismiss).not.toHaveBeenCalled();
    wheel(-1, step);
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('leaves trackpads and steps up to the browser', () => {
    const { scroller, wheel, idle } = setup();
    wheel(-4, { cancelable: true });
    expect(wheel(-40, { cancelable: false })).not.toHaveBeenCalled();
    idle();
    wheel(4, { cancelable: true });
    expect(wheel(40, { cancelable: true })).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(300);
  });

  it('leaves a wheel gesture to the list it starts in, even at its edge', () => {
    const { wheel, idle } = setup({ ...drawerState(), index: 2 });
    const list = { overflowY: 'auto', scrollTop: 40, scrollHeight: 900, clientHeight: 400 };
    const target = { ...list, parentElement: null };
    expect(wheel(-40, { target })).not.toHaveBeenCalled();
    target.scrollTop = 0;
    expect(wheel(-200, { target })).toHaveBeenCalled();
    idle();
    expect(wheel(-200, { target })).not.toHaveBeenCalled();
  });

  it('settles a touch drag after the wheel moved the sheet', () => {
    const { state, fire, lift, scrollTo, wheel, idle } = setup();
    wheel(20);
    scrollTo(320);
    idle();
    fire('touchstart');
    scrollTo(480);
    lift(1000);
    scrollTo(600);
    idle();
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('ignores horizontal and zoom wheels', () => {
    const { scroller, wheel } = setup();
    expect(wheel(20, { deltaX: 60 })).not.toHaveBeenCalled();
    expect(wheel(20, { ctrlKey: true })).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(300);
  });

  it.each([
    { threshold: 'half', distance: 80, time: 1000, dismiss: false },
    { threshold: 'half', distance: 151, time: 1000, dismiss: true },
    { threshold: 'half', distance: 20, time: 30, dismiss: false },
    { threshold: 'half', distance: 80, time: 60, dismiss: true },
    { threshold: 'short', distance: 60, time: 1000, dismiss: true },
    { threshold: 'short', distance: 10, time: 200, dismiss: false },
    { threshold: 'short', distance: 35, time: 60, dismiss: true },
  ] as const)(
    'checks $threshold dismissal after a $distance px drag over $time ms',
    ({ threshold, distance, time, dismiss }) => {
      const { state, fire, lift, scrollTo } = setup({
        ...drawerState(),
        dismissThreshold: threshold,
      });
      fire('touchstart');
      for (let i = 1; i <= 4; i++) scrollTo(300 - (distance * i) / 4, (time * i) / 4);
      lift(time + 5);
      expect(state.onDismiss).toHaveBeenCalledTimes(Number(dismiss));
    }
  );

  it.each(['touch', 'mouse'])(
    'does not flick away a %s drag that stops before release',
    (input) => {
      const { state, fire, lift, scrollTo } = setup();
      if (input === 'touch') fire('touchstart');
      else fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
      for (let i = 1; i <= 5; i++) {
        if (input === 'mouse') {
          fire('pointermove', i * 10, { ...mouseMove, clientY: 700 + i * 20 });
          fire('scroll', i * 10);
        } else scrollTo(300 - i * 20, i * 10);
      }
      if (input === 'touch') lift(250);
      else fire('pointerup', 250, { clientY: 800 });
      expect(state.onRelease).toHaveBeenCalledTimes(1);
      expect(state.onDismiss).not.toHaveBeenCalled();
    }
  );

  it('holds a mouse drag at the viewport edges until the pointer comes back', () => {
    const { scroller, fire } = setup({ ...drawerState(), index: 1 });
    fire('pointerdown', 0, { ...mouseDown, clientY: 500 });
    const preventDefault = jest.fn();
    fire('selectstart', 0, { preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
    for (const [clientY, offset] of [
      [-20, 1100],
      [-80, 1100],
      [250, 850],
      [1040, 100],
      [1100, 100],
    ]) {
      fire('pointermove', 100, { ...mouseMove, clientY });
      expect(scroller.scrollTop).toBe(offset);
    }
  });

  it('picks up a sliding sheet where it is', () => {
    const { scroller, drawer, slide, state, rerender, fire } = setup();
    rerender({ ...state, index: 2 });
    slide.y = 400;
    act(() => jest.advanceTimersByTime(16));
    fire('pointerdown', 0, { ...mouseDown, clientY: 500 });
    fire('pointermove', 10, { ...mouseMove, clientY: 490 });
    expect(scroller.scrollTop).toBe(610);
    expect(drawer.getBoundingClientRect().top).toBe(390);
  });

  it('drags from the handle only and keeps the sheet still while the content selects text', () => {
    const { scroller, fire } = setup();
    const target = { closest: () => null };
    fire('pointerdown', 0, { ...mouseDown, target, clientY: 700 });
    const preventDefault = jest.fn();
    fire('selectstart', 0, { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(scroller.getAttribute('data-truesheet-selecting')).toBe('');
    fire('pointermove', 50, { ...mouseMove, clientY: 600 });
    expect(scroller.scrollTop).toBe(300);
    expect(scroller.setPointerCapture).not.toHaveBeenCalled();
    fire('pointerup', 100);
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
  });

  it('leaves a click on the handle alone but swallows the one after a drag', () => {
    const { fire } = setup();
    const click = (clientY: number) => {
      const stopPropagation = jest.fn();
      fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
      fire('pointermove', 10, { ...mouseMove, clientY });
      fire('pointerup', 20);
      fire('click', 20, { stopPropagation });
      return stopPropagation;
    };
    expect(click(702)).not.toHaveBeenCalled();
    expect(click(680)).toHaveBeenCalled();
  });

  it('blocks keyboard scrolling of the sheet but not of fields or inner scroll views', () => {
    const { scroller, fire } = setup();
    const press = (key: string, target: object) => {
      const event = { key, target: { closest: () => null, ...target }, preventDefault: jest.fn() };
      fire('keydown', 0, event);
      return event.preventDefault;
    };
    const list = { overflowY: 'auto', scrollTop: 0, scrollHeight: 500, clientHeight: 200 };
    expect(press('PageUp', { parentElement: null })).toHaveBeenCalled();
    expect(press('a', { parentElement: null })).not.toHaveBeenCalled();
    expect(press('Home', { closest: () => ({}) })).not.toHaveBeenCalled();
    expect(press('ArrowDown', { ...list, parentElement: null })).not.toHaveBeenCalled();
    // At its edge, the list would pass the key on to the sheet
    expect(press('ArrowUp', { ...list, parentElement: null })).toHaveBeenCalled();
    scroller.contains.mockReturnValue(false);
    expect(press('PageUp', { parentElement: null })).not.toHaveBeenCalled();
  });

  it('emits the new position when only the viewport height changes', () => {
    const { drawer, state, rerender } = setup();
    drawer.getBoundingClientRect.mockReturnValue({ top: 200 });
    rerender({ ...state, keyboardViewport: { height: 500, top: 0, layoutHeight: 1000 } });
    expect(state.onPositionChange).toHaveBeenLastCalledWith(200, 0, 0);
  });

  it('emits the new index when a resize goes to a coincident detent', () => {
    const { state, rerender } = setup({ ...drawerState(), contentHeight: 600 });
    act(() => jest.advanceTimersByTime(16));
    expect(state.onPositionChange).toHaveBeenLastCalledWith(400, 0, 0);
    rerender({ ...state, index: 1 });
    expect(state.onPositionChange).toHaveBeenLastCalledWith(400, 0, 1);
  });

  it('rests on the exact detent when the browser rounds the scroll offset', () => {
    const { body, fire, scrollTo } = setup({ ...drawerState(), contentHeight: 281.667 });
    fire('touchstart');
    scrollTo(282);
    expect(body.style.height).toBe('281.667px');
  });

  // A context menu or native popup can swallow it
  it('ends a mouse press when the release never arrives', () => {
    const { scroller, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 10, { ...mouseMove, buttons: 0, clientY: 700 });
    fire('pointermove', 20, { ...mouseMove, clientY: 600 });
    expect(scroller.scrollTop).toBe(300);

    fire('pointerdown', 30, { ...mouseDown, target: { closest: () => null } });
    fire('pointermove', 40, { ...mouseMove, buttons: 0 });
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
  });

  it('keeps dragging until the last finger lifts', () => {
    const { touched, state, fire, lift, scrollTo } = setup();
    fire('touchstart');
    scrollTo(100);
    lift(500, 700, { touches: [{ target: touched }] });
    expect(state.onRelease).not.toHaveBeenCalled();
    expect(state.onDismiss).not.toHaveBeenCalled();
    scrollTo(300, 600);
    lift(1000);
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('returns an undraggable sheet to its detent when the browser scrolls to a field', () => {
    const { scroller, state, fire, scrollTo } = setup({ ...drawerState(), draggable: false });
    scrollTo(580);
    expect(scroller.scrollTop).toBe(300);
    fire('scrollend');
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
  });

  it.each([
    { pull: 30, attempts: 1 },
    { pull: 20, attempts: 0 },
  ])('reports $attempts attempts for a blocked $pull px pull', ({ pull, attempts }) => {
    const { state, fire, lift, wheel, idle } = setup({ ...drawerState(), dismissible: false }, 300);
    fire('touchstart');
    lift(100, 700 + pull);
    expect(state.onDismissAttempt).toHaveBeenCalledTimes(attempts);
    fire('pointerdown', 200, { ...mouseDown, clientY: 700 });
    fire('pointermove', 300, { ...mouseMove, clientY: 700 + pull });
    fire('pointerup', 400, { clientY: 700 + pull });
    expect(state.onDismissAttempt).toHaveBeenCalledTimes(attempts * 2);
    idle();
    wheel(-pull);
    if (attempts) wheel(-pull);
    idle();
    expect(state.onDismissAttempt).toHaveBeenCalledTimes(attempts * 3);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('does not take a wheel down to the lowest detent for an attempt', () => {
    const locked = { ...drawerState(), dismissible: false, index: 1 };
    const { state, scrollTo, wheel } = setup(locked, 300);
    wheel(-200);
    scrollTo(0);
    wheel(-200);
    wheel(-200);
    expect(state.onDismissAttempt).not.toHaveBeenCalled();
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('does not take pulling a list down to its top for an attempt', () => {
    const { state, fire, lift } = setup({ ...drawerState(), dismissible: false }, 300);
    const list = { overflowY: 'auto', scrollTop: 40, scrollHeight: 900, clientHeight: 400 };
    let end: (event: object) => void;
    const addEventListener = (type: string, handler: typeof end) => {
      if (type === 'touchend') end = handler;
    };
    fire('touchstart', 0, { target: { ...list, parentElement: null, addEventListener } });
    const changedTouches = [{ clientX: 0, clientY: 900 }];
    act(() => end({ type: 'touchend', timeStamp: 100, touches: [], changedTouches }));
    expect(state.onDismissAttempt).not.toHaveBeenCalled();
    fire('touchstart', 200);
    lift(300, 900);
    expect(state.onDismissAttempt).toHaveBeenCalledTimes(1);
  });
});
