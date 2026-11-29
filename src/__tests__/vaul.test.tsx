import { act, render, renderHook } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { Drawer } from '../web/vaul';
import { useSnapPoints } from '../web/vaul/use-snap-points';
import type { KeyboardViewport } from '../web/vaul/types';
import { useIsHydrated } from '../web/hydration';

jest.mock('../web/vaul/style.css', () => ({}));
jest.mock('../web/vaul/use-prevent-scroll', () => ({ usePreventScroll: () => {} }));
jest.mock('../web/vaul/use-position-fixed', () => ({
  usePositionFixed: () => ({ restorePositionSetting: () => {} }),
}));
jest.mock('../web/vaul/use-scale-background', () => ({ useScaleBackground: () => {} }));
jest.mock('@radix-ui/react-dialog', () => {
  const React = require('react');
  const Content = React.forwardRef((props: object, ref: unknown) =>
    React.createElement('div', { ...props, ref })
  );
  return { Content, Root: ({ children }: { children: React.ReactNode }) => children };
});
jest.mock('../web/hydration', () => ({ useIsHydrated: jest.fn(() => true) }));
jest.mock('@radix-ui/react-presence', () => ({
  Presence: ({ children }: { children: React.ReactNode }) => children,
}));

class MockElement {
  transitions: string[] = [];
  style: Record<string, unknown> = {
    setProperty: (key: string, value: string) => {
      this.style[key] = value;
    },
  };
  constructor() {
    Object.defineProperty(this.style, 'transition', {
      get: () => this.transitions[this.transitions.length - 1],
      set: (value: string) => this.transitions.push(value),
    });
  }
  get offsetHeight() {
    return 400;
  }
  addEventListener = jest.fn();
  removeEventListener = jest.fn();
  getBoundingClientRect = () => ({ height: 400, top: 600 });
  closest = (): MockElement | null => null;
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(window, {
    innerHeight: 1000,
    innerWidth: 500,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  });
  global.HTMLElement = MockElement as unknown as typeof HTMLElement;
  global.document = { documentElement: new MockElement() } as unknown as Document;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  jest.useRealTimers();
});

describe('initial drawer animation', () => {
  it.each([
    { mode: 'immediate', animated: false },
    { mode: 'deferred', animated: false },
    { mode: 'portal', animated: false },
    { mode: 'immediate', animated: true },
    { mode: 'deferred', animated: true },
    { mode: 'portal', animated: true },
  ])('respects animated=$animated on $mode presentation', ({ mode, animated }) => {
    const wrapper = new MockElement();
    const drawer = new MockElement();
    const overlay = new MockElement();
    drawer.closest = () => wrapper;
    const layout = jest.spyOn(wrapper, 'offsetHeight', 'get');
    const snapPoints = [0.4, 1];
    const sheet = (open: boolean, mounted = true, activeSnapPoint = 0.4) => (
      <Drawer.Root
        open={open}
        initialAnimated={animated}
        snapPoints={snapPoints}
        activeSnapPoint={activeSnapPoint}
        fadeFromIndex={0}
        contentHeight={400}
      >
        {mounted && <Drawer.Overlay />}
        {mounted && <Drawer.Content />}
      </Drawer.Root>
    );
    const result = render(sheet(mode !== 'deferred', mode === 'immediate'), {
      createNodeMock: ({ props }) => {
        const attributes = props as Record<string, unknown>;
        if ('data-vaul-drawer' in attributes) return drawer;
        if ('data-vaul-overlay' in attributes) return overlay;
        return new MockElement();
      },
    });
    act(() => jest.runOnlyPendingTimers());
    if (mode !== 'immediate') result.rerender(sheet(true));

    expect(layout).toHaveBeenCalledTimes(animated ? 1 : 0);
    expect(wrapper.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(drawer.style['--snap-point-height']).toBe('600px');
    expect(overlay.style.opacity).toBe('1');
    if (animated) {
      expect(drawer.transitions[0]).toContain('--snap-point-height 0.5s');
      expect(overlay.transitions[0]).toContain('opacity 0.5s');
    } else {
      expect(drawer.transitions[0]).toBe('none');
      expect(overlay.transitions[0]).toBe('none');
    }

    act(() => jest.runOnlyPendingTimers());
    result.rerender(sheet(true, true, 1));
    expect(drawer.style.transition).toContain('--snap-point-height 0.5s');
    result.rerender(sheet(false));
    expect(wrapper.style.transition).toContain('transform 0.5s');
    expect(wrapper.style.transform).toBe('translate3d(0, 1000px, 0)');
    result.rerender(sheet(false, false));
    result.rerender(sheet(true));
    expect(layout).toHaveBeenCalledTimes(animated ? 2 : 1);
  });

  it('settles initial measurements without animation before the first frame', () => {
    const drawer = new MockElement();
    const props = {
      drawerRef: { current: drawer as unknown as HTMLDivElement },
      overlayRef: { current: null },
      snapPoints: ['peek', 1],
      activeSnapPointProp: 'peek',
      onSnapPointChange: jest.fn(),
      isOpen: true,
      initialAnimated: false,
      peekHeight: 150,
    };
    const { rerender } = renderHook((options: typeof props) => useSnapPoints(options), {
      initialProps: props,
    });
    rerender({ ...props, peekHeight: 96 });
    expect(drawer.style['--snap-point-height']).toBe('904px');
    expect(drawer.transitions).toEqual(['none', 'none']);
    expect(props.onSnapPointChange).toHaveBeenLastCalledWith(0, false);

    act(() => jest.runOnlyPendingTimers());
    rerender({ ...props, peekHeight: 128 });
    expect(drawer.style.transition).toContain('--snap-point-height 0.5s');
    expect(props.onSnapPointChange).toHaveBeenLastCalledWith(0, true);
  });
});

describe('keyboard viewport', () => {
  it('fits snap points above the keyboard without shrinking fractions', () => {
    const props = {
      drawerRef: { current: new MockElement() as unknown as HTMLDivElement },
      overlayRef: { current: null },
      snapPoints: [0.4, 1, 'auto'],
      onSnapPointChange: jest.fn(),
      isOpen: true,
      contentHeight: 300,
      keyboardViewport: undefined as KeyboardViewport | undefined,
    };
    const { result, rerender } = renderHook((options: typeof props) => useSnapPoints(options), {
      initialProps: props,
    });
    expect(result.current.snapPointsOffset).toEqual([600, 0, 700]);

    rerender({ ...props, keyboardViewport: { top: 100, height: 600, layoutHeight: 1000 } });
    expect(result.current.snapPointsOffset).toEqual([200, 0, 300]);
  });
});

describe('device pixel offsets', () => {
  let scale: jest.SpyInstance;
  beforeEach(() => {
    scale = jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
  });
  afterEach(() => scale.mockRestore());

  // 0.5005 of 1000: 500.5 visible at an offset of ±499.5, 1498.5 device pixels
  it.each([
    { direction: 'bottom', expected: 1498 / 3 },
    { direction: 'top', expected: -1498 / 3 },
  ] as const)(
    'settles a fractional detent on a device pixel without shrinking the sheet ($direction)',
    ({ direction, expected }) => {
      const drawer = new MockElement();
      const snapPoint = 0.5005;
      const result = render(
        <Drawer.Root
          open
          direction={direction}
          snapPoints={[snapPoint, 1]}
          activeSnapPoint={snapPoint}
          fadeFromIndex={0}
        >
          <Drawer.Content />
        </Drawer.Root>,
        {
          createNodeMock: ({ props }) =>
            'data-vaul-drawer' in (props as object) ? drawer : new MockElement(),
        }
      );
      const content = result.UNSAFE_root.findByProps({ 'data-vaul-drawer': '' });
      expect(content.props.style['--snap-point-height']).toBe(`${expected}px`);
      expect(drawer.style['--snap-point-height']).toBe(`${expected}px`);
    }
  );

  it('keeps an offset already on a device pixel through float error', () => {
    const drawer = new MockElement();
    renderHook(() =>
      useSnapPoints({
        drawerRef: { current: drawer as unknown as HTMLDivElement },
        overlayRef: { current: null },
        snapPoints: ['auto'],
        activeSnapPointProp: 'auto',
        onSnapPointChange: jest.fn(),
        isOpen: true,
        contentHeight: 300,
        keyboardViewport: { top: 0, height: 1402 / 3, layoutHeight: 1000 },
      })
    );
    // (1402 / 3 - 300) * 3 is 501.99999999999994
    expect(drawer.style['--snap-point-height']).toBe(`${502 / 3}px`);
  });
});

describe('drawer layer', () => {
  // A stylesheet `will-change` would hint the drawer at rest too, which blurs its text at a
  // fractional detent. Only the JS sets it, while the drawer moves.
  it('leaves will-change out of the stylesheet', () => {
    const css = jest
      .requireActual<typeof import('fs')>('fs')
      .readFileSync(require.resolve('../web/vaul/style.css'), 'utf8');
    expect(css).not.toMatch(/will-change/);
  });

  it('hints the transform only while the drawer moves', () => {
    const drawer = new MockElement();
    render(
      <Drawer.Root open snapPoints={[0.5, 1]} activeSnapPoint={0.5} fadeFromIndex={0}>
        <Drawer.Content />
      </Drawer.Root>,
      {
        createNodeMock: ({ props }) =>
          'data-vaul-drawer' in (props as object) ? drawer : new MockElement(),
      }
    );
    const listener = (type: string) =>
      drawer.addEventListener.mock.calls.find(([name]) => name === type)?.[1];
    const run = listener('transitionrun');
    const end = listener('transitionend');
    const event = (propertyName: string) => ({ target: drawer, propertyName });

    expect(drawer.style.willChange).toBeFalsy();
    act(() => {
      run(event('transform'));
      run(event('--snap-point-height'));
    });
    expect(drawer.style.willChange).toBe('transform');
    act(() => end(event('transform')));
    expect(drawer.style.willChange).toBe('transform');
    act(() => end(event('--snap-point-height')));
    expect(drawer.style.willChange).toBe('');
  });
});

describe('server rendering', () => {
  const isHydrated = useIsHydrated as jest.Mock;

  afterEach(() => {
    isHydrated.mockReturnValue(true);
  });

  it.each([
    {
      direction: 'bottom',
      snapPoint: 0.5,
      expected:
        'calc((var(--vaul-viewport-height, 100vh) - 0px) - min((var(--vaul-viewport-height, 100vh) - 0px) * 0.5, (var(--vaul-viewport-height, 100vh) - 0px)))',
    },
    {
      direction: 'top',
      snapPoint: 0.5,
      detachedOffset: 16,
      expected:
        'calc(min((var(--vaul-viewport-height, 100vh) - 16px) * 0.5, (var(--vaul-viewport-height, 100vh) - 16px)) - (var(--vaul-viewport-height, 100vh) - 16px))',
    },
    {
      direction: 'bottom',
      snapPoint: 'auto',
      maxContentHeight: 500,
      expected:
        'calc((var(--vaul-viewport-height, 100vh) - 0px) - min((var(--vaul-viewport-height, 100vh) - 0px) * 0.5, min((var(--vaul-viewport-height, 100vh) - 0px), 500px)))',
    },
    {
      direction: 'bottom',
      snapPoint: 'peek',
      expected:
        'calc((var(--vaul-viewport-height, 100vh) - 0px) - min(200px, (var(--vaul-viewport-height, 100vh) - 0px)))',
      peekHeight: 200,
    },
    {
      direction: 'right',
      snapPoint: 0.5,
      expected: 'calc(100vw - min(100vw * 0.5, 100vw))',
    },
  ] as const)(
    'offsets a $snapPoint snap point ($direction) in CSS until hydrated',
    ({ direction, snapPoint, expected, ...props }) => {
      isHydrated.mockReturnValue(false);
      const detachedOffset = 'detachedOffset' in props ? props.detachedOffset : undefined;
      const result = render(
        <Drawer.Root
          open
          direction={direction}
          detached={detachedOffset != null}
          detachedOffset={detachedOffset}
          maxContentHeight={'maxContentHeight' in props ? props.maxContentHeight : undefined}
          peekHeight={'peekHeight' in props ? props.peekHeight : undefined}
          snapPoints={[snapPoint, 1]}
          activeSnapPoint={snapPoint}
          fadeFromIndex={0}
        >
          <Drawer.Content />
        </Drawer.Root>,
        { createNodeMock: () => new MockElement() }
      );
      const content = result.UNSAFE_root.findByProps({ 'data-vaul-drawer': '' });
      expect(content.props.style['--snap-point-height']).toBe(expected);
      // Already shown: Safari's viewport settling after the first style pass doesn't animate it
      expect(content.props.style.transition).toBe('none');
    }
  );

  it('uses the dynamic viewport height in CSS where supported only', () => {
    const css = jest
      .requireActual<typeof import('fs')>('fs')
      .readFileSync(require.resolve('../web/vaul/style.css'), 'utf8');
    expect(css).toMatch(
      /@supports \(height: 100dvh\) \{\s*\[data-vaul-drawer\] \{\s*--vaul-viewport-height: 100dvh;/
    );
  });

  it.each([
    { activeSnapPoint: 0.5, fadeFromIndex: 0, shown: 'true' },
    { activeSnapPoint: 1, fadeFromIndex: 0, shown: 'true' },
    { activeSnapPoint: 0.5, fadeFromIndex: 1, shown: 'false' },
  ])(
    'shows the dim of a sheet open at $activeSnapPoint, dimmed from index $fadeFromIndex, until hydrated',
    ({ activeSnapPoint, fadeFromIndex, shown }) => {
      isHydrated.mockReturnValue(false);
      const result = render(
        <Drawer.Root
          open
          snapPoints={[0.5, 1]}
          activeSnapPoint={activeSnapPoint}
          fadeFromIndex={fadeFromIndex}
        >
          <Drawer.Overlay />
        </Drawer.Root>,
        { createNodeMock: () => new MockElement() }
      );
      const overlay = result.UNSAFE_root.findByProps({ 'data-vaul-overlay': '' });
      // What style.css needs to show it, without fading it in
      expect(overlay.props).toMatchObject({
        'data-vaul-snap-points': 'true',
        'data-vaul-delayed-snap-points': 'true',
        'data-vaul-snap-points-overlay': shown,
      });
    }
  );

  it('reads no document to scale the background', () => {
    const { useScaleBackground } = jest.requireActual('../web/vaul/use-scale-background');
    // @ts-expect-error the server has no document
    delete global.document;
    expect(() => renderHook(() => useScaleBackground())).not.toThrow();
  });
});
