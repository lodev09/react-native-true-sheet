import { act, render, renderHook } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { Drawer, type DrawerState } from '../web/drawer';
import { closestIndex, getDetentGeometry, rubberBand } from '../web/detents';
import { useIsHydrated } from '../web/hydration';
import { useKeyboardViewport } from '../web/keyboard';
import { useSheetScroll } from '../web/scroll';

jest.mock('../web/hydration', () => ({ useIsHydrated: jest.fn(() => true) }));
jest.mock('react-dom', () => ({ createPortal: jest.fn() }), { virtual: true });
jest.mock('@radix-ui/react-dialog', () => ({
  Root: ({ children }: { children: React.ReactNode }) => children,
  Content: 'dialog',
}));
jest.mock('@radix-ui/react-presence', () => ({
  Presence: ({ children }: { children: React.ReactNode }) => children,
}));

const options = { gap: 0, contentHeight: 300, peekHeight: 96 };

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
});

it('excludes the returning Chrome toolbar when the keyboard opens after a swipe', () => {
  const probe = { style: {}, offsetHeight: 864, remove: jest.fn() };
  const root = { clientHeight: 864 };
  const viewport = {
    height: 864,
    offsetTop: 0,
    scale: 1,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  const { document, visualViewport, addEventListener, removeEventListener } = window;
  Object.assign(window, {
    document: {
      body: { appendChild: jest.fn() },
      documentElement: root,
      createElement: () => probe,
    },
    visualViewport: viewport,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  });
  try {
    const { result, unmount } = renderHook(() => useKeyboardViewport(true));
    const resize = viewport.addEventListener.mock.calls.find(([name]) => name === 'resize')![1];
    root.clientHeight = 944;
    viewport.height = 944;
    act(() => resize());
    expect(result.current).toBeUndefined();

    probe.offsetHeight = 944;
    viewport.height = 568;
    viewport.offsetTop = 376;
    act(() => resize());
    expect(result.current).toEqual({ top: 376, height: 488, layoutHeight: 944 });
    unmount();
    expect(probe.remove).toHaveBeenCalled();
  } finally {
    Object.assign(window, { document, visualViewport, addEventListener, removeEventListener });
  }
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
    const reveal = (phase: string) =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-scroll': phase }).props.style[
        '--truesheet-reveal'
      ];
    expect(reveal('server')).toContain('var(--sheet-viewport, 100vh)');
    expect(wrapper()['data-animated']).toBe(false);
    (useIsHydrated as jest.Mock).mockReturnValue(true);
    result.rerender(sheet(state));
    expect(wrapper()['data-animated']).toBe(false);
    expect(reveal('live')).toBe('300px');
    result.rerender(sheet({ ...state, open: false }));
    result.rerender(sheet(state));
    expect(wrapper()['data-animated']).toBe(true);
  });

  it('keeps the active index while the active detent is replaced', () => {
    const state = { ...drawerState(), activeSnapPoint: 0.6 };
    const result = render(sheet(state));
    const reveal = () =>
      result.UNSAFE_root.findByProps({ 'data-truesheet-scroll': 'live' }).props.style[
        '--truesheet-reveal'
      ];
    expect(reveal()).toBe('600px');
    result.rerender(sheet({ ...state, snapPoints: [0.3, 0.7, 1] }));
    expect(reveal()).toBe('700px');
    result.rerender(sheet({ ...state, snapPoints: [0.3] }));
    expect(reveal()).toBe('300px');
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
});

describe('web scroll snapping', () => {
  const mouseDown = {
    pointerType: 'mouse',
    button: 0,
    clientX: 0,
    target: { closest: () => null },
  };
  const mouseMove = {
    buttons: 1,
    clientX: 0,
    pointerId: 1,
    target: { hasPointerCapture: () => false },
  };

  const { getComputedStyle } = global;

  beforeEach(() => {
    jest.useFakeTimers();
    global.getComputedStyle = (() => ({
      userSelect: 'none',
    })) as unknown as typeof getComputedStyle;
  });
  afterEach(() => {
    jest.useRealTimers();
    global.getComputedStyle = getComputedStyle;
  });

  function setup(state = drawerState()) {
    type Events = Record<string, (event: object) => void>;
    const listen = (events: Events) => (name: string, handler: (event: object) => void) => {
      events[name] = handler;
    };
    const events: Events = {};
    const node = { addEventListener: listen(events), getAnimations: () => [] };
    const touched = { events: {} as Events, addEventListener: listen({}) };
    touched.addEventListener = listen(touched.events);
    Object.assign(window, {
      addEventListener: node.addEventListener,
      matchMedia: () => ({ matches: false }),
    });
    const attributes = new Map<string, string>();
    const drawer = {
      ...node,
      parentElement: node,
      contains: () => true,
      querySelector: jest.fn(),
      getBoundingClientRect: jest.fn(() => ({ top: 1000 - scroller.scrollTop })),
    };
    const scroller = {
      ...node,
      clientHeight: 1000,
      contains: jest.fn((_: unknown) => true),
      toggleAttribute: jest.fn(),
      setAttribute: (key: string, value: string) => attributes.set(key, value),
      removeAttribute: jest.fn((key: string) => attributes.delete(key)),
      getAttribute: (key: string) => attributes.get(key),
      scrollTop: 0,
      parentElement: node,
      querySelector: () => drawer,
      style: { setProperty: jest.fn(), scrollSnapType: '' },
      setPointerCapture: jest.fn(),
      scrollTo: jest.fn(({ top }: ScrollToOptions) => {
        scroller.scrollTop = top!;
      }),
    };
    const overlay = { style: { opacity: '' } };
    state.overlay.current = overlay as HTMLDivElement;
    const result = renderHook(
      (props: DrawerState) =>
        useSheetScroll(
          scroller as unknown as HTMLDivElement,
          props,
          [props.contentHeight, 600, 1000].slice(0, props.snapPoints.length),
          window.innerHeight
        ),
      { initialProps: state }
    );
    const fire = (type: string, timeStamp = 0, event = {}) =>
      act(() =>
        events[type]!({
          type,
          timeStamp,
          target: touched,
          touches: type === 'touchend' ? [] : [{ clientY: 700 }],
          ...event,
        })
      );
    return { scroller, drawer, touched, state, overlay, fire, ...result };
  }

  it('animates intrinsic auto changes but follows the keyboard and user input directly', () => {
    const { scroller, state, rerender, fire } = setup({
      ...drawerState(),
      snapPoints: ['auto', 0.6, 1],
      activeSnapPoint: 'auto',
    });
    expect(scroller.toggleAttribute).not.toHaveBeenCalled();
    rerender({ ...state, contentHeight: 390 });
    expect(scroller.toggleAttribute).toHaveBeenLastCalledWith('data-truesheet-resizing', true);
    expect(scroller.scrollTop).toBe(390);
    fire('touchstart');
    expect(scroller.removeAttribute).not.toHaveBeenCalledWith('data-truesheet-resizing');
    scroller.scrollTop = 370;
    fire('scroll');
    expect(scroller.removeAttribute).toHaveBeenCalledWith('data-truesheet-resizing');
    rerender({ ...state, keyboardViewport: { height: 300, top: 0, layoutHeight: 1000 } });
    expect(scroller.toggleAttribute).toHaveBeenLastCalledWith('data-truesheet-resizing', false);
  });

  it('observes native scrolling and reports the settled detent once', () => {
    const { scroller, fire, state, overlay } = setup();
    expect(scroller.scrollTop).toBe(300);
    fire('touchstart');
    scroller.scrollTop = 450;
    fire('scroll');
    expect(state.onDrag).toHaveBeenCalledTimes(1);
    expect(state.onPositionChange).toHaveBeenLastCalledWith(550);
    expect(overlay.style.opacity).toBe('0.5');
    expect(scroller.style.setProperty).toHaveBeenCalledWith('--truesheet-reveal', '450px');
    fire('touchend', 300);
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    scroller.scrollTop = 600;
    fire('scroll');
    fire('scrollend');
    act(() => jest.advanceTimersByTime(200));
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('resists past the largest detent and below the lowest detent of a locked sheet', () => {
    const { scroller, state, fire, rerender } = setup();
    const reveal = (offset: number) => {
      scroller.scrollTop = offset;
      fire('scroll');
      return parseFloat(scroller.style.setProperty.mock.lastCall[1]);
    };
    expect(rubberBand(100, 1000)).toBeCloseTo(38.46);
    expect(reveal(1100)).toBeCloseTo(1038.46);
    expect(reveal(1400)).toBeCloseTo(1137.93);
    expect(reveal(200)).toBe(200);
    expect(reveal(-30)).toBe(0);
    rerender({ ...state, dismissible: false });
    expect(reveal(200)).toBeCloseTo(261.54);
    expect(reveal(0)).toBeCloseTo(300 - rubberBand(300, 1000));
    fire('wheel', 0, { deltaY: -30 });
    expect(reveal(200)).toBeCloseTo(292);
    act(() => jest.advanceTimersByTime(120));
    rerender({ ...state, index: 2 });
    fire('wheel', 200, { deltaY: 30 });
    expect(reveal(1400)).toBeCloseTo(1032);
  });

  it('limits momentum without blocking deliberate drags across multiple detents', () => {
    const { scroller, fire } = setup();
    fire('touchstart');
    fire('touchmove', 20, { touches: [{ clientY: 660 }] });
    scroller.scrollTop = 340;
    fire('scroll');
    fire('touchend', 30);
    expect(scroller.getAttribute('data-truesheet-hold')).toBe('active');
    scroller.scrollTop = 300;
    fire('scrollend');
    expect(scroller.getAttribute('data-truesheet-hold')).toBeUndefined();

    fire('touchstart', 500);
    fire('touchmove', 550, { touches: [{ clientY: 620 }] });
    expect(scroller.getAttribute('data-truesheet-hold')).toBe('near');
    fire('touchmove', 800, { touches: [{ clientY: 100 }] });
    expect(scroller.getAttribute('data-truesheet-hold')).toBeUndefined();
  });

  it('preserves momentum when the browser toolbar hides during a snap', () => {
    const { scroller, state, fire, rerender } = setup();
    const height = window.innerHeight;
    fire('touchstart');
    scroller.scrollTop = 420;
    fire('scroll');
    fire('touchend', 125);
    try {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height + 56 });
      rerender({ ...state, contentHeight: 317 });
      expect(scroller.scrollTop).toBe(420);
      scroller.scrollTop = 600;
      fire('scrollend');
      expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
  });

  it('does not emit a drag or select intermediate stops during resize', () => {
    const { scroller, state, rerender, fire } = setup();
    rerender({ ...state, index: 2 });
    expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' });
    scroller.scrollTop = 600;
    fire('scroll');
    fire('scrollend');
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(state.onDrag).not.toHaveBeenCalled();
  });

  it.each([
    { distance: 80, index: 0, top: 300 },
    { distance: 200, index: 1, top: 600 },
  ])(
    'animates a mouse release to detent $index before restoring snap',
    ({ distance, index, top }) => {
      const { scroller, state, fire, rerender } = setup();
      fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
      fire('pointermove', 500, { ...mouseMove, clientY: 700 - distance });
      fire('scroll');
      fire('pointerup', 600, { clientY: 700 - distance });
      expect(scroller.style.scrollSnapType).toBe('none');
      expect(state.onRelease).toHaveBeenCalledTimes(1);
      if (index) {
        expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
        rerender({ ...state, index });
      }
      expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top, behavior: 'smooth' });
      expect(scroller.style.scrollSnapType).toBe('none');
      fire('scrollend');
      expect(scroller.style.scrollSnapType).toBe('');
    }
  );

  it.each([15, 80])('requires travel as well as speed for a %i px mouse flick', (distance) => {
    const { fire, state } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 10, { ...mouseMove, clientY: 700 - distance });
    fire('scroll');
    fire('pointerup', 20, { clientY: 700 - distance });
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(distance === 80 ? 1 : 0);
  });

  it('does not flick in the original direction after a mouse drag reverses', () => {
    const { scroller, state, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 300, { ...mouseMove, clientY: 560 });
    fire('scroll', 300);
    fire('pointermove', 350, { ...mouseMove, clientY: 635 });
    fire('scroll', 350);
    fire('pointerup', 360, { clientY: 635 });
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: 'smooth' });
  });

  it.each([
    { index: 0, offset: 1000 },
    { index: 2, offset: 0 },
  ])('stops wheel momentum at the next detent from index $index', ({ index, offset }) => {
    const { scroller, state, fire } = setup({ ...drawerState(), index });
    const deltaY = offset - scroller.scrollTop;
    for (let i = 0; i < 3; i++) {
      fire('wheel', i * 65, { deltaY });
      scroller.scrollTop = offset;
      fire('scroll');
      fire('scrollend', i * 65 + 10);
      act(() => jest.advanceTimersByTime(65));
      expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
      expect(scroller.style.setProperty).toHaveBeenLastCalledWith('--truesheet-reveal', '600px');
    }
    act(() => jest.advanceTimersByTime(120));
    expect(scroller.scrollTop).toBe(600);
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('lets a single detent rebound on an upward flick and dismiss on a downward pull', () => {
    const { scroller, state, fire } = setup({
      ...drawerState(),
      snapPoints: ['auto'],
      activeSnapPoint: 'auto',
      dismissThreshold: 'short',
    });
    fire('wheel', 0, { deltaY: 400 });
    expect(scroller.style.scrollSnapType).toBe('y mandatory');
    scroller.scrollTop = 700;
    fire('scroll', 10);
    expect(scroller.style.setProperty).toHaveBeenLastCalledWith('--truesheet-reveal', '332px');

    fire('wheel', 50, { deltaY: -480 });
    expect(scroller.style.scrollSnapType).toBe('none');
    scroller.scrollTop = 220;
    fire('scroll', 60);
    fire('scrollend', 70);
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('unlocks the list at full height and clamps the rest of the wheel flick', () => {
    const { scroller, drawer, state, fire, rerender } = setup({ ...drawerState(), index: 1 });
    drawer.querySelector.mockReturnValue({});
    fire('wheel', 0, { deltaY: 450 });
    scroller.scrollTop = 1050;
    fire('scroll', 10);
    expect(scroller.scrollTop).toBe(1000);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(1);

    fire('scrollend', 10);
    rerender({ ...state, index: 2 });
    fire('wheel', 20, { deltaY: 400 });
    scroller.scrollTop = 1400;
    fire('scroll', 30);
    expect(scroller.style.setProperty).toHaveBeenLastCalledWith('--truesheet-reveal', '1000px');
    fire('scrollend', 40);
    act(() => jest.advanceTimersByTime(150));
    expect(scroller.scrollTop).toBe(1000);
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);

    fire('wheel', 200, { deltaY: 100 });
    scroller.scrollTop = 1100;
    fire('scroll', 210);
    expect(scroller.style.setProperty).toHaveBeenLastCalledWith('--truesheet-reveal', '1008px');
  });

  it('settles a long wheel flick without another delay after momentum ends', () => {
    const { scroller, state, fire, rerender } = setup();
    fire('wheel', 10, { deltaY: 80 });
    scroller.scrollTop = 380;
    fire('scroll', 20);
    act(() => jest.advanceTimersByTime(110));
    fire('scrollend', 120);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
    rerender({ ...state, index: 1 });
    expect(scroller.scrollTop).toBe(380);
    act(() => jest.advanceTimersByTime(80));
    expect(scroller.scrollTop).toBeGreaterThan(490);
    expect(scroller.scrollTop).toBeLessThan(600);
    act(() => jest.advanceTimersByTime(110));
    expect(scroller.scrollTop).toBe(600);
  });

  it('lets a new gesture interrupt a wheel settle', () => {
    const { scroller, state, fire, rerender } = setup();
    fire('wheel', 0, { deltaY: 80 });
    scroller.scrollTop = 380;
    fire('scroll', 10);
    act(() => jest.advanceTimersByTime(20));
    fire('scrollend', 20);
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(70));
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
    rerender({ ...state, index: 1 });
    act(() => jest.advanceTimersByTime(64));
    fire('touchstart', 150);
    scroller.scrollTop = 460;
    fire('scroll', 160);
    act(() => jest.advanceTimersByTime(200));
    expect(scroller.scrollTop).toBe(460);
  });

  it.each([
    { direction: 'down', tick: -30, snapPoint: 0.3 },
    { direction: 'up', tick: 30, snapPoint: 1 },
  ])(
    'moves a slow trackpad pull $direction one detent once the fingers lift',
    ({ tick, snapPoint }) => {
      const { scroller, state, fire } = setup({ ...drawerState(), index: 1 });
      Object.assign(scroller, { onscrollend: null });
      const scrolls = scroller.scrollTo.mock.calls.length;
      for (let i = 0; i < 3; i++) {
        fire('wheel', i * 40, { deltaY: tick });
        expect(scroller.style.scrollSnapType).toBe('none');
        scroller.scrollTop += tick;
        fire('scroll');
      }
      // Fingers resting on the trackpad send no events
      act(() => jest.advanceTimersByTime(500));
      expect(scroller.scrollTo).toHaveBeenCalledTimes(scrolls);
      expect(state.setActiveSnapPoint).not.toHaveBeenCalled();

      fire('scrollend');
      expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
      expect(state.setActiveSnapPoint).toHaveBeenCalledWith(snapPoint);
    }
  );

  it('finishes a wheel flick past the next detent without scrollend', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), index: 2 });
    Object.assign(scroller, { onscrollend: null });
    fire('wheel', 0, { deltaY: -700 });
    scroller.scrollTop = 300;
    fire('scroll');
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(120));
    expect(scroller.scrollTop).toBe(600);
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(0.6);
  });

  it('rebounds natively only above the largest detent', () => {
    const { scroller, fire } = setup({ ...drawerState(), index: 2 });
    fire('wheel', 0, { deltaY: 30 });
    expect(scroller.style.scrollSnapType).toBe('y mandatory');
    fire('wheel', 20, { deltaY: -90 });
    expect(scroller.style.scrollSnapType).toBe('none');
    scroller.scrollTop = 940;
    fire('scroll');
    fire('wheel', 40, { deltaY: 10 });
    expect(scroller.style.scrollSnapType).toBe('none');
  });

  it('settles a wheel that interrupts a mouse release', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), index: 1 });
    fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
    fire('pointermove', 500, { ...mouseMove, clientY: 650 });
    fire('scroll');
    fire('pointerup', 600, { clientY: 650 });
    fire('wheel', 650, { deltaY: 30 });
    scroller.scrollTop = 680;
    fire('scroll');
    fire('scrollend');
    act(() => jest.advanceTimersByTime(120));
    expect(state.setActiveSnapPoint).toHaveBeenCalledTimes(1);
    expect(state.setActiveSnapPoint).toHaveBeenCalledWith(1);
  });

  it.each([
    { threshold: 'half', distance: 80, dismiss: false },
    { threshold: 'half', distance: 151, dismiss: true },
    { threshold: 'short', distance: 80, dismiss: true },
  ] as const)(
    'checks $threshold dismissal after a slow $distance px drag',
    ({ threshold, distance, dismiss }) => {
      const { scroller, state, fire, rerender } = setup();
      rerender({ ...state, dismissThreshold: threshold });
      fire('touchstart');
      scroller.scrollTop -= distance;
      fire('scroll');
      fire('touchend', 1000);
      expect(state.onDismiss).toHaveBeenCalledTimes(Number(dismiss));
    }
  );

  it.each([
    { threshold: 'half', distance: 20, dismiss: false },
    { threshold: 'half', distance: 80, dismiss: true },
    { threshold: 'short', distance: 10, dismiss: false },
    { threshold: 'short', distance: 35, dismiss: true },
  ] as const)(
    'checks $threshold dismissal after a fast $distance px flick',
    ({ threshold, distance, dismiss }) => {
      const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: threshold });
      fire('touchstart');
      scroller.scrollTop -= distance;
      fire('scroll');
      fire('touchend', 30);
      expect(state.onDismiss).toHaveBeenCalledTimes(Number(dismiss));
    }
  );

  it.each(['touch', 'mouse'])(
    'does not flick away a %s drag that stops before release',
    (input) => {
      const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: 'short' });
      if (input === 'touch') fire('touchstart');
      else fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
      for (let i = 1; i <= 5; i++) {
        if (input === 'mouse') fire('pointermove', i * 20, { ...mouseMove, clientY: 700 + i * 7 });
        else scroller.scrollTop -= 7;
        fire('scroll', i * 20);
      }
      if (input === 'touch') fire('touchend', 250);
      else fire('pointerup', 250, { clientY: 735 });
      expect(state.onDismiss).not.toHaveBeenCalled();
    }
  );

  it('keeps the sheet when momentum carries it below the dismissal threshold after release', () => {
    const { scroller, state, fire } = setup();
    fire('touchstart');
    scroller.scrollTop -= 80;
    fire('scroll');
    fire('touchend', 1000);
    scroller.scrollTop = 0;
    fire('scroll');
    fire('scrollend');
    expect(state.onDismiss).not.toHaveBeenCalled();
    expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: 'smooth' });
  });

  it.each([
    { threshold: 'half', distance: 151 },
    { threshold: 'short', distance: 80 },
  ] as const)(
    'dismisses a $threshold wheel pull directly on release',
    ({ threshold, distance }) => {
      const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: threshold });
      const scrolls = scroller.scrollTo.mock.calls.length;
      fire('wheel', 0, { deltaY: -distance });
      scroller.scrollTop -= distance;
      fire('scroll');
      expect(state.onDismiss).not.toHaveBeenCalled();
      fire('scrollend');
      expect(state.onDismiss).toHaveBeenCalledTimes(1);
      expect(scroller.scrollTo).toHaveBeenCalledTimes(scrolls);
      act(() => jest.advanceTimersByTime(500));
      expect(state.onDismiss).toHaveBeenCalledTimes(1);
      expect(scroller.scrollTo).toHaveBeenCalledTimes(scrolls);
    }
  );

  it('waits for scrollend on a paused short pull and allows reversal', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: 'short' });
    Object.assign(scroller, { onscrollend: null });
    fire('wheel', 0, { deltaY: -80 });
    scroller.scrollTop = 220;
    fire('scroll');
    act(() => jest.advanceTimersByTime(500));
    expect(state.onDismiss).not.toHaveBeenCalled();
    fire('wheel', 500, { deltaY: 60 });
    scroller.scrollTop = 280;
    fire('scroll');
    fire('scrollend');
    act(() => jest.advanceTimersByTime(120));
    expect(state.onDismiss).not.toHaveBeenCalled();
    expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: 'smooth' });
  });

  it('uses a timer for wheel dismissal without scrollend support', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: 'short' });
    fire('wheel', 0, { deltaY: -80 });
    scroller.scrollTop = 220;
    fire('scroll');
    act(() => jest.advanceTimersByTime(120));
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('uses a timer for wheel dismissal when the previous scroll never reported its end', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), dismissThreshold: 'short' });
    Object.assign(scroller, { onscrollend: null });
    fire('scroll');
    act(() => jest.advanceTimersByTime(120));
    fire('wheel', 500, { deltaY: -80 });
    scroller.scrollTop = 220;
    fire('scroll');
    act(() => jest.advanceTimersByTime(120));
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps a light wheel pull and reports a blocked pull only once', () => {
    const { scroller, state, fire, rerender } = setup();
    for (const dismissible of [true, false]) {
      rerender({ ...state, dismissible, dismissThreshold: 'short' });
      fire('wheel', 0, { deltaY: -30 });
      scroller.scrollTop = 270;
      fire('scroll');
      fire('scrollend');
      act(() => jest.advanceTimersByTime(120));
      expect(state.onDismiss).not.toHaveBeenCalled();
      expect(scroller.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: 'smooth' });
      fire('scrollend');
      expect(state.onDismissAttempt).toHaveBeenCalledTimes(dismissible ? 0 : 1);
    }
  });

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
    fire('pointerup', 500, { clientY: 1100 });
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
  });

  it('blocks sheet autoscroll during text selection without capturing the field', () => {
    const { scroller, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, target: { closest: () => ({}) }, clientY: 700 });
    const preventDefault = jest.fn();
    fire('selectstart', 0, { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(scroller.getAttribute('data-truesheet-selecting')).toBe('');
    fire('pointermove', 50, { ...mouseMove, clientY: -30 });
    expect(scroller.setPointerCapture).not.toHaveBeenCalled();
    fire('pointercancel', 100);
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
  });

  it('leaves horizontal and captured mouse drags to the content', () => {
    const { scroller, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, clientX: 100, clientY: 700 });
    fire('pointermove', 10, { ...mouseMove, clientX: 300, clientY: 705 });
    fire('pointermove', 20, { ...mouseMove, clientX: 300, clientY: 600 });
    expect(scroller.scrollTop).toBe(300);

    fire('pointerdown', 30, { ...mouseDown, clientY: 700 });
    fire('pointermove', 40, {
      ...mouseMove,
      clientY: 600,
      target: { hasPointerCapture: () => true },
    });
    expect(scroller.scrollTop).toBe(300);
    expect(scroller.setPointerCapture).not.toHaveBeenCalled();
  });

  it('drags from the handle hit area but not from an inner scrollbar', () => {
    const { scroller, fire } = setup();
    const box = { closest: () => null, clientWidth: 300, clientHeight: 400 };
    fire('pointerdown', 0, {
      ...mouseDown,
      clientY: 700,
      offsetX: 305,
      offsetY: 10,
      target: { ...box, offsetWidth: 310, offsetHeight: 400 },
    });
    fire('pointermove', 10, { ...mouseMove, clientY: 600 });
    expect(scroller.scrollTop).toBe(300);
    fire('pointerup', 20, { clientY: 600 });

    const handle = { closest: () => null, clientWidth: 32, clientHeight: 4 };
    fire('pointerdown', 30, {
      ...mouseDown,
      clientY: 700,
      offsetX: 16,
      offsetY: 20,
      target: { ...handle, offsetWidth: 32, offsetHeight: 4 },
    });
    fire('pointermove', 40, { ...mouseMove, clientY: 600 });
    expect(scroller.scrollTop).toBe(400);
  });

  it('blocks keyboard scrolling of the sheet but not of fields or inner scroll views', () => {
    const { scroller, fire } = setup();
    const press = (key: string, target: object) => {
      const event = { key, target: { closest: () => null, ...target }, preventDefault: jest.fn() };
      fire('keydown', 0, event);
      return event.preventDefault;
    };
    expect(press('PageUp', { parentElement: null })).toHaveBeenCalled();
    expect(press('a', { parentElement: null })).not.toHaveBeenCalled();
    expect(press('Home', { closest: () => ({}) })).not.toHaveBeenCalled();
    Object.assign(global, { getComputedStyle: () => ({ overflowY: 'auto' }) });
    expect(
      press('ArrowDown', { scrollHeight: 500, clientHeight: 200, parentElement: null })
    ).not.toHaveBeenCalled();
    scroller.contains.mockReturnValue(false);
    expect(press('PageUp', { parentElement: null })).not.toHaveBeenCalled();
  });

  it('emits the new position when only the viewport height changes', () => {
    const { drawer, state, rerender } = setup();
    drawer.getBoundingClientRect.mockReturnValue({ top: 200 });
    rerender({ ...state, keyboardViewport: { height: 500, top: 0, layoutHeight: 1000 } });
    expect(state.onPositionChange).toHaveBeenLastCalledWith(200);
  });

  it('rests on the exact detent when the browser rounds the scroll offset', () => {
    const { scroller, fire } = setup({ ...drawerState(), contentHeight: 281.667 });
    scroller.scrollTop = 282;
    fire('scroll');
    expect(scroller.style.setProperty).toHaveBeenLastCalledWith('--truesheet-reveal', '281.667px');
  });

  it('leaves selectable text to the browser', () => {
    const { scroller, fire } = setup();
    const text = { closest: () => null };
    Object.assign(global, {
      getComputedStyle: (element: unknown) => ({ userSelect: element === text ? 'text' : 'none' }),
    });
    fire('pointerdown', 0, { ...mouseDown, target: text, clientY: 700 });
    const preventDefault = jest.fn();
    fire('selectstart', 0, { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    fire('pointermove', 10, { ...mouseMove, clientY: 600 });
    expect(scroller.scrollTop).toBe(300);
  });

  it('does not lock scrolling on a press on a native select', () => {
    const { scroller, fire } = setup();
    fire('pointerdown', 0, { ...mouseDown, target: { closest: () => ({ tagName: 'SELECT' }) } });
    expect(scroller.getAttribute('data-truesheet-selecting')).toBeUndefined();
  });

  it.each(['contextmenu', 'pointermove'])(
    'ends a mouse press on %s when the release never arrives',
    (type) => {
      const { scroller, fire } = setup();
      fire('pointerdown', 0, { ...mouseDown, clientY: 700 });
      fire(type, 10, { ...mouseMove, buttons: 0, clientY: 700 });
      fire('pointermove', 20, { ...mouseMove, clientY: 600 });
      expect(scroller.scrollTop).toBe(300);
      expect(scroller.setPointerCapture).not.toHaveBeenCalled();
    }
  );

  it('ends the drag when the touched element unmounts', () => {
    const { scroller, touched, state, fire } = setup();
    fire('touchstart');
    scroller.scrollTop -= 200;
    fire('scroll');
    const release = { type: 'touchend', timeStamp: 1000, target: touched, touches: [] };
    act(() => touched.events.touchend!(release));
    expect(state.onRelease).not.toHaveBeenCalled();
    scroller.contains.mockReturnValue(false);
    act(() => touched.events.touchend!(release));
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    expect(state.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps dragging until the last finger lifts', () => {
    const { scroller, state, fire } = setup();
    fire('touchstart');
    scroller.scrollTop -= 200;
    fire('scroll');
    fire('touchend', 500, { touches: [{ clientY: 700 }] });
    expect(state.onRelease).not.toHaveBeenCalled();
    expect(state.onDismiss).not.toHaveBeenCalled();
    scroller.scrollTop = 300;
    fire('scroll');
    fire('touchend', 1000);
    expect(state.onRelease).toHaveBeenCalledTimes(1);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });

  it('returns an undraggable sheet to its detent when the browser scrolls to a field', () => {
    const { scroller, state, fire } = setup({ ...drawerState(), draggable: false });
    scroller.scrollTop = 580;
    fire('scroll');
    expect(scroller.scrollTop).toBe(300);
    fire('scrollend');
    expect(state.setActiveSnapPoint).not.toHaveBeenCalled();
  });

  it('reports a single blocked dismissal on release', () => {
    const { scroller, state, fire, rerender } = setup();
    rerender({ ...state, dismissible: false });
    fire('touchstart');
    scroller.scrollTop -= 30;
    fire('scroll');
    fire('scroll');
    fire('touchend', 100);
    expect(state.onDismissAttempt).toHaveBeenCalledTimes(1);
    expect(state.onDismiss).not.toHaveBeenCalled();
  });
});
