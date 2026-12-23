/* eslint-disable dot-notation -- bracket access reaches TrueSheet's private test hooks with full typing */
import { createRef, startTransition, Suspense, use, type ReactNode } from 'react';
import {
  BackHandler,
  FlatList,
  Platform,
  processColor,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { render, act } from '@testing-library/react-native';
import { TrueSheet, TrueSheetOverlay, TrueSheetPeek } from '../index';
import TrueSheetModule from '../specs/NativeTrueSheetModule';
import { TrueSheetBackground } from '../TrueSheetBackground';
import TrueSheetContainerViewNativeComponent from '../fabric/TrueSheetContainerViewNativeComponent';
import type {
  DidDismissEvent,
  MountEvent,
  DismissAttemptEvent,
  DidPresentEvent,
  WillPresentEvent,
  WillDismissEvent,
  WillFocusEvent,
  DidFocusEvent,
  WillBlurEvent,
  DidBlurEvent,
  TrueSheetProps,
} from '../TrueSheet.types';

describe('TrueSheet', () => {
  it('normalizes detent backgrounds and updates or removes them', () => {
    const backgrounds = [null, { color: 'transparent' }, { blur: 'dark' }] as const;
    const { getByTestId, rerender } = render(
      <TrueSheet testID="detent-backgrounds" detentBackgrounds={[...backgrounds]} />
    );
    expect(getByTestId('detent-backgrounds').props.detentBackgrounds).toEqual([
      {},
      { color: processColor('transparent') },
      { blur: 'dark', color: undefined },
    ]);

    rerender(<TrueSheet testID="detent-backgrounds" detentBackgrounds={[{ color: '#123456' }]} />);
    expect(getByTestId('detent-backgrounds').props.detentBackgrounds).toEqual([
      { color: processColor('#123456') },
    ]);
    rerender(<TrueSheet testID="detent-backgrounds" />);
    expect(getByTestId('detent-backgrounds').props.detentBackgrounds).toBeUndefined();
  });

  it.each(['#123456', 'red', 'rgba(0, 0, 0, 0.5)', 'transparent'])(
    'treats the string %s as a detent color',
    (color) => {
      const { getByTestId } = render(
        <TrueSheet
          testID="detent-backgrounds"
          detentBackgrounds={[color, { color }, { blur: 'dark' }]}
        />
      );
      expect(getByTestId('detent-backgrounds').props.detentBackgrounds).toEqual([
        { color: processColor(color) },
        { color: processColor(color) },
        { blur: 'dark', color: undefined },
      ]);
    }
  );

  it('normalizes sparse detent backgrounds and trims entries with the detents', () => {
    const backgrounds = new Array(4);
    backgrounds[1] = { color: '#123456' };
    const { getByTestId } = render(
      <TrueSheet testID="detent-backgrounds" detentBackgrounds={backgrounds} />
    );
    expect(getByTestId('detent-backgrounds').props.detentBackgrounds).toEqual([
      {},
      { color: processColor('#123456') },
      {},
    ]);
  });

  it('should export TrueSheet component', () => {
    expect(TrueSheet).toBeDefined();
    expect(typeof TrueSheet).toBe('function');
  });

  it('should have present static method', () => {
    expect(TrueSheet.present).toBeDefined();
    expect(typeof TrueSheet.present).toBe('function');
  });

  it('should have dismiss static method', () => {
    expect(TrueSheet.dismiss).toBeDefined();
    expect(typeof TrueSheet.dismiss).toBe('function');
  });

  it('should have resize static method', () => {
    expect(TrueSheet.resize).toBeDefined();
    expect(typeof TrueSheet.resize).toBe('function');
  });

  it('should have dismissAll static method', () => {
    expect(TrueSheet.dismissAll).toBeDefined();
    expect(typeof TrueSheet.dismissAll).toBe('function');
  });

  it('exposes its native view as the animatable ref for Reanimated', () => {
    const ref = createRef<TrueSheet>();
    render(<TrueSheet ref={ref} />);

    const animatableRef = ref.current?.getAnimatableRef();

    expect(animatableRef).toBeTruthy();
    expect(animatableRef).toBe(ref.current?.['nativeRef'].current);
  });

  it('should render TrueSheet component without crashing', () => {
    const { getByText } = render(
      <TrueSheet name="test" initialDetentIndex={0}>
        <Text>Test Content</Text>
      </TrueSheet>
    );
    expect(getByText('Test Content')).toBeDefined();
  });

  it('should render with footer prop', () => {
    const { getByText } = render(
      <TrueSheet name="test" initialDetentIndex={0} footer={<Text>Footer Content</Text>}>
        <Text>Content</Text>
      </TrueSheet>
    );
    expect(getByText('Content')).toBeDefined();
    expect(getByText('Footer Content')).toBeDefined();
  });

  it('should render TrueSheetPeek within content', () => {
    const { getByText } = render(
      <TrueSheet name="test" detents={['peek', 1]} initialDetentIndex={0}>
        <TrueSheetPeek>
          <Text>Peek Content</Text>
        </TrueSheetPeek>
        <Text>Content</Text>
      </TrueSheet>
    );
    expect(getByText('Peek Content')).toBeDefined();
    expect(getByText('Content')).toBeDefined();
  });

  describe('Background', () => {
    it('renders a non-interactive background before the header, content, and footer', () => {
      const { getByTestId, UNSAFE_getByType } = render(
        <TrueSheet
          initialDetentIndex={0}
          testID="background-host"
          background={<View testID="custom-background" style={StyleSheet.absoluteFill} />}
          header={<Text>Header</Text>}
          footer={<Text>Footer</Text>}
        >
          <Text>Content</Text>
        </TrueSheet>
      );

      const wrapper = UNSAFE_getByType(TrueSheetBackground).findByType(View);
      const container = UNSAFE_getByType(TrueSheetContainerViewNativeComponent);
      const layers = container.findAll(
        (node: { type: unknown }) => node.type === TrueSheetBackground || node.type === Text
      );
      expect(layers).toHaveLength(4);
      expect(layers[0].type === TrueSheetBackground).toBe(true);
      expect(wrapper.props.pointerEvents).toBe('none');
      expect(StyleSheet.flatten(wrapper.props.style)).toEqual(StyleSheet.absoluteFill);
      expect(wrapper.findByProps({ testID: 'custom-background' })).toBeDefined();
      expect(getByTestId('background-host').props.background).toBeUndefined();
    });

    it('applies only the flattened background color and updates without a custom node', () => {
      const backgroundStyle = StyleSheet.create({
        tint: { backgroundColor: 'red', top: 40, opacity: 0.5, pointerEvents: 'auto' },
      });
      const { rerender, UNSAFE_getByType, getByTestId } = render(
        <TrueSheet
          initialDetentIndex={0}
          testID="styled-background-host"
          backgroundStyle={[backgroundStyle.tint, false, [{ backgroundColor: 'blue' }]]}
        />
      );

      const wrapper = () => UNSAFE_getByType(TrueSheetBackground).findByType(View);
      expect(StyleSheet.flatten(wrapper().props.style)).toEqual({
        ...StyleSheet.absoluteFill,
        backgroundColor: 'blue',
      });
      expect(wrapper().props.pointerEvents).toBe('none');
      expect(getByTestId('styled-background-host').props.backgroundStyle).toBeUndefined();

      rerender(<TrueSheet initialDetentIndex={0} backgroundStyle={{ backgroundColor: 'green' }} />);
      expect(StyleSheet.flatten(wrapper().props.style).backgroundColor).toBe('green');

      rerender(<TrueSheet initialDetentIndex={0} />);
      expect(StyleSheet.flatten(wrapper().props.style).backgroundColor).toBeUndefined();
    });

    it('mounts the background with lazy sheet content', () => {
      const background = <View testID="lazy-background" />;
      const { queryByTestId, rerender } = render(<TrueSheet background={background} />);
      expect(queryByTestId('lazy-background')).toBeNull();

      rerender(<TrueSheet background={background} lazy={false} />);
      expect(queryByTestId('lazy-background')).not.toBeNull();
    });

    it('keeps the wrapper tint separate from sheet color and blur updates', () => {
      const backgroundStyle = { backgroundColor: 'rgba(0, 122, 255, 0.25)' };
      const { getByTestId, UNSAFE_getByType, rerender } = render(
        <TrueSheet
          initialDetentIndex={0}
          testID="effect-background-host"
          backgroundColor="transparent"
          backgroundStyle={backgroundStyle}
        />
      );

      expect(getByTestId('effect-background-host').props.backgroundColor).toBe('transparent');

      rerender(
        <TrueSheet
          initialDetentIndex={0}
          testID="effect-background-host"
          backgroundBlur="system-material"
          backgroundStyle={backgroundStyle}
        />
      );

      const host = getByTestId('effect-background-host');
      const wrapper = UNSAFE_getByType(TrueSheetBackground).findByType(View);
      expect(host.props.backgroundColor).toBeUndefined();
      expect(host.props.backgroundBlur).toBe('system-material');
      expect(StyleSheet.flatten(wrapper.props.style).backgroundColor).toBe(
        backgroundStyle.backgroundColor
      );

      rerender(<TrueSheet initialDetentIndex={0} testID="effect-background-host" />);
      expect(getByTestId('effect-background-host').props.backgroundBlur).toBeUndefined();
    });
  });

  it('should render TrueSheetOverlay children', () => {
    const { getByText } = render(
      <TrueSheetOverlay>
        <Text>Overlay Content</Text>
      </TrueSheetOverlay>
    );
    expect(getByText('Overlay Content')).toBeDefined();
  });

  it('should render with detents prop', () => {
    const { getByText } = render(
      <TrueSheet name="test" detents={[0.5, 1]} initialDetentIndex={0}>
        <Text>Detent Content</Text>
      </TrueSheet>
    );
    expect(getByText('Detent Content')).toBeDefined();
  });

  it('should render with style prop', () => {
    const { getByText } = render(
      <TrueSheet name="test" initialDetentIndex={0} style={{ padding: 20 }}>
        <Text>Styled Content</Text>
      </TrueSheet>
    );
    expect(getByText('Styled Content')).toBeDefined();
  });

  describe('Lazy Loading', () => {
    it('should not render native view content initially when initialDetentIndex is not set', () => {
      const { queryByText } = render(
        <TrueSheet name="lazy-test">
          <Text>Lazy Content</Text>
        </TrueSheet>
      );
      // Content should not be rendered immediately
      expect(queryByText('Lazy Content')).toBeNull();
    });

    it('should not render native view content when initialDetentIndex is -1', () => {
      const { queryByText } = render(
        <TrueSheet name="lazy-test-negative" initialDetentIndex={-1}>
          <Text>Lazy Content Negative</Text>
        </TrueSheet>
      );
      // Content should not be rendered
      expect(queryByText('Lazy Content Negative')).toBeNull();
    });

    it.each([true, false])('passes a deferred initial index to native with lazy=%s', (lazy) => {
      const sheet = (
        <TrueSheet lazy={lazy} initialDetentIndex={-1} testID="deferred-initial-host">
          <Text>Deferred Content</Text>
        </TrueSheet>
      );
      const { getByTestId, getByText, rerender } = render(sheet);

      expect(getByTestId('deferred-initial-host').props.initialDetentIndex).toBe(-1);
      rerender(<TrueSheet {...sheet.props} initialDetentIndex={0} />);
      expect(getByText('Deferred Content')).toBeDefined();
      expect(getByTestId('deferred-initial-host').props.initialDetentIndex).toBe(0);
    });

    it('should render native view content immediately when initialDetentIndex is set to valid index', () => {
      const { getByText } = render(
        <TrueSheet name="eager-test" initialDetentIndex={0}>
          <Text>Eager Content</Text>
        </TrueSheet>
      );
      // Content should be rendered immediately
      expect(getByText('Eager Content')).toBeDefined();
    });

    it('should render native view content without presentation when lazy is disabled', () => {
      const { getByText, getByTestId } = render(
        <TrueSheet name="non-lazy-test" lazy={false} testID="non-lazy-host">
          <Text>Non-Lazy Content</Text>
        </TrueSheet>
      );

      expect(getByText('Non-Lazy Content')).toBeDefined();
      expect(getByTestId('non-lazy-host').props.lazy).toBeUndefined();
    });

    it('should render native view content when lazy becomes disabled', () => {
      const sheet = (
        <TrueSheet name="deferred-non-lazy-test">
          <Text>Deferred Non-Lazy Content</Text>
        </TrueSheet>
      );
      const { queryByText, rerender } = render(sheet);

      expect(queryByText('Deferred Non-Lazy Content')).toBeNull();

      rerender(<TrueSheet {...sheet.props} lazy={false} />);

      expect(queryByText('Deferred Non-Lazy Content')).not.toBeNull();

      rerender(sheet);

      expect(queryByText('Deferred Non-Lazy Content')).not.toBeNull();
    });

    it('should keep non-lazy native view content mounted after dismiss', () => {
      const { getByTestId, queryByText } = render(
        <TrueSheet name="non-lazy-dismiss-test" lazy={false} testID="non-lazy-dismiss-host">
          <Text>Persistent Non-Lazy Content</Text>
        </TrueSheet>
      );

      act(() => {
        getByTestId('non-lazy-dismiss-host').props.onDidDismiss({
          nativeEvent: null,
        });
      });

      expect(queryByText('Persistent Non-Lazy Content')).not.toBeNull();
    });

    it('should present non-lazy content without waiting for another mount', async () => {
      const sheetRef = createRef<TrueSheet>();
      const onMountMock = jest.fn();
      render(
        <TrueSheet ref={sheetRef} name="non-lazy-present-test" lazy={false} onMount={onMountMock}>
          <Text>Ready Non-Lazy Content</Text>
        </TrueSheet>
      );

      await act(async () => {
        await sheetRef.current?.present();
      });

      expect(onMountMock).not.toHaveBeenCalled();
      expect(TrueSheetModule?.presentByRef).toHaveBeenCalledTimes(1);
    });

    it('should render native view content when present is called', async () => {
      const onMountMock = jest.fn();
      const { queryByText } = render(
        <TrueSheet name="present-test" onMount={onMountMock}>
          <Text>Present Content</Text>
        </TrueSheet>
      );

      // Initially content should not be rendered
      expect(queryByText('Present Content')).toBeNull();

      // Get the sheet instance
      const sheetRef = TrueSheet['getInstance']('present-test');
      expect(sheetRef).toBeDefined();

      // Trigger state change to render native view
      await act(async () => {
        await sheetRef.setState({ shouldRenderNativeView: true });
      });

      // Content should now be rendered after state update
      expect(queryByText('Present Content')).not.toBeNull();
    });

    it('should clean up native view content after dismiss', async () => {
      const onDidDismissMock = jest.fn();
      const { getByText, queryByText } = render(
        <TrueSheet name="dismiss-test" initialDetentIndex={0} onDidDismiss={onDidDismissMock}>
          <Text>Dismiss Content</Text>
        </TrueSheet>
      );

      // Content should be rendered initially
      expect(getByText('Dismiss Content')).toBeDefined();

      // Get the sheet instance and trigger dismiss
      const sheetRef = TrueSheet['getInstance']('dismiss-test');
      expect(sheetRef).toBeDefined();

      // Simulate dismiss event
      await act(async () => {
        sheetRef['onDidDismiss']({} as DidDismissEvent);
      });

      // Content should be cleaned up after dismiss
      expect(queryByText('Dismiss Content')).toBeNull();
      expect(onDidDismissMock).toHaveBeenCalled();
    });

    it('should cancel a present still waiting on the lazy mount when dismissed', async () => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      jest.mocked(TrueSheetModule!.dismissByRef).mockClear();
      const sheetRef = createRef<TrueSheet>();
      const { queryByText } = render(
        <TrueSheet ref={sheetRef} name="cancel-present-test">
          <Text>Cancelled Content</Text>
        </TrueSheet>
      );

      await act(async () => {
        const presenting = sheetRef.current!.present();
        await sheetRef.current!.dismiss();
        await presenting;
      });

      expect(TrueSheetModule?.presentByRef).not.toHaveBeenCalled();
      expect(TrueSheetModule?.dismissByRef).not.toHaveBeenCalled();
      expect(queryByText('Cancelled Content')).toBeNull();
    });

    it('should cancel presents still waiting on the lazy mount on dismissAll', async () => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      const sheetRef = createRef<TrueSheet>();
      render(
        <TrueSheet ref={sheetRef}>
          <Text>Unnamed Content</Text>
        </TrueSheet>
      );

      await act(async () => {
        const presenting = sheetRef.current!.present();
        await TrueSheet.dismissAll();
        await presenting;
      });

      expect(TrueSheetModule?.presentByRef).not.toHaveBeenCalled();
      expect(TrueSheetModule?.dismissAll).toHaveBeenCalled();
    });

    it('should remount before presenting when the last dismiss has not unmounted yet', async () => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      const sheetRef = createRef<TrueSheet>();
      const { queryByText } = render(
        <TrueSheet ref={sheetRef} name="remount-present-test" initialDetentIndex={0}>
          <Text>Remount Content</Text>
        </TrueSheet>
      );
      const sheet = sheetRef.current!;

      let presenting!: Promise<void>;
      await act(async () => {
        // The next present runs before the dismiss unmount commits
        sheet['onDidDismiss']({} as DidDismissEvent);
        presenting = sheet.present();
      });

      expect(TrueSheetModule?.presentByRef).not.toHaveBeenCalled();
      expect(queryByText('Remount Content')).not.toBeNull();

      await act(async () => {
        sheet['onMount']({} as MountEvent);
        await presenting;
      });

      expect(TrueSheetModule?.presentByRef).toHaveBeenCalledTimes(1);
    });

    it('should ignore a mount event from the view a pending unmount removes', async () => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      const sheetRef = createRef<TrueSheet>();
      render(
        <TrueSheet ref={sheetRef} name="stale-mount-test">
          <Text>Stale Mount Content</Text>
        </TrueSheet>
      );
      const sheet = sheetRef.current!;

      await act(async () => {
        sheet.present();
      });
      await act(async () => {
        sheet.dismiss();
        sheet.present();
        // Mount event from the first native view lands after the re-present
        sheet['onMount']({} as MountEvent);
      });

      expect(TrueSheetModule?.presentByRef).not.toHaveBeenCalled();
    });

    it('should ignore a second present while the first waits on the lazy mount', async () => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const sheetRef = createRef<TrueSheet>();
      render(
        <TrueSheet ref={sheetRef} name="double-present-test">
          <Text>Double Present Content</Text>
        </TrueSheet>
      );
      const sheet = sheetRef.current!;

      let first!: Promise<void>;
      await act(async () => {
        first = sheet.present();
        await sheet.present(1);
      });
      await act(async () => {
        sheet['onMount']({} as MountEvent);
        await first;
      });

      expect(TrueSheetModule?.presentByRef).toHaveBeenCalledTimes(1);
      expect(TrueSheetModule?.presentByRef).toHaveBeenCalledWith(expect.any(Number), 0, true, -1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('already presented'));
      warn.mockRestore();
    });

    it('should settle a present waiting on the lazy mount when unmounted', async () => {
      const sheetRef = createRef<TrueSheet>();
      const { unmount } = render(
        <TrueSheet ref={sheetRef} name="unmount-present-test">
          <Text>Unmount Content</Text>
        </TrueSheet>
      );

      let presenting!: Promise<void>;
      await act(async () => {
        presenting = sheetRef.current!.present();
      });
      unmount();

      await expect(presenting).resolves.toBeUndefined();
    });

    it('should render footer only when native view is rendered', () => {
      const { queryByText } = render(
        <TrueSheet name="lazy-footer-test" footer={<Text>Lazy Footer</Text>}>
          <Text>Lazy Body</Text>
        </TrueSheet>
      );

      // Neither content nor footer should be rendered initially
      expect(queryByText('Lazy Body')).toBeNull();
      expect(queryByText('Lazy Footer')).toBeNull();
    });

    it('should render footer when sheet is presented with initialDetentIndex', () => {
      const { getByText } = render(
        <TrueSheet
          name="eager-footer-test"
          initialDetentIndex={0}
          footer={<Text>Eager Footer</Text>}
        >
          <Text>Eager Body</Text>
        </TrueSheet>
      );

      // Both content and footer should be rendered
      expect(getByText('Eager Body')).toBeDefined();
      expect(getByText('Eager Footer')).toBeDefined();
    });

    it('should maintain shouldRenderNativeView state correctly through lifecycle', async () => {
      const { queryByText } = render(
        <TrueSheet name="lifecycle-test" initialDetentIndex={-1}>
          <Text>Lifecycle Content</Text>
        </TrueSheet>
      );

      // Initially not rendered (lazy)
      expect(queryByText('Lifecycle Content')).toBeNull();

      // Get the sheet instance
      const sheetRef = TrueSheet['getInstance']('lifecycle-test');
      expect(sheetRef).toBeDefined();

      // Simulate state change that would happen during present()
      await act(async () => {
        await sheetRef.setState({ shouldRenderNativeView: true });
      });

      // Content should now be rendered after state update
      expect(queryByText('Lifecycle Content')).not.toBeNull();
    });
  });

  describe('Name registry', () => {
    // A failing toBe between two sheets makes Jest diff their fibers and run out of memory
    const isRegistered = (name: string, sheet: TrueSheet | null) =>
      TrueSheet['getInstance'](name) === sheet;

    it("should keep the replacement's name when the old root's sheet unmounts", async () => {
      const replacement = createRef<TrueSheet>();
      const oldRoot = render(<TrueSheet name="replacement-root-test" />);
      render(<TrueSheet ref={replacement} name="replacement-root-test" lazy={false} />);

      oldRoot.unmount();

      expect(isRegistered('replacement-root-test', replacement.current)).toBe(true);
      await act(async () => {
        await expect(TrueSheet.present('replacement-root-test')).resolves.toBeUndefined();
      });
    });

    it("should give the name back to the replacement when the old root's sheet mounts last", async () => {
      const replacement = createRef<TrueSheet>();
      render(<TrueSheet ref={replacement} name="replacement-first-test" lazy={false} />);
      const oldRoot = render(<TrueSheet name="replacement-first-test" />);

      oldRoot.unmount();

      expect(isRegistered('replacement-first-test', replacement.current)).toBe(true);
      await act(async () => {
        await expect(TrueSheet.present('replacement-first-test')).resolves.toBeUndefined();
      });
    });

    it("should keep the replacement's name when the old root's sheet re-renders before it unmounts", async () => {
      const replacement = createRef<TrueSheet>();
      const oldRoot = render(<TrueSheet name="replacement-rerender-test" detents={[0.5]} />);
      render(<TrueSheet ref={replacement} name="replacement-rerender-test" lazy={false} />);

      oldRoot.rerender(<TrueSheet name="replacement-rerender-test" detents={[0.6]} />);

      expect(isRegistered('replacement-rerender-test', replacement.current)).toBe(true);

      oldRoot.unmount();

      expect(isRegistered('replacement-rerender-test', replacement.current)).toBe(true);
      await act(async () => {
        await expect(TrueSheet.present('replacement-rerender-test')).resolves.toBeUndefined();
      });
    });

    it('should move the registration when the name changes', async () => {
      const sheet = createRef<TrueSheet>();
      const { rerender } = render(<TrueSheet ref={sheet} name="rename-before-test" lazy={false} />);

      rerender(<TrueSheet ref={sheet} name="rename-after-test" lazy={false} />);

      expect(() => TrueSheet['getInstance']('rename-before-test')).toThrow('not found');
      expect(isRegistered('rename-after-test', sheet.current)).toBe(true);
      await act(async () => {
        await expect(TrueSheet.present('rename-before-test')).rejects.toThrow('not found');
        await expect(TrueSheet.present('rename-after-test')).resolves.toBeUndefined();
      });
    });

    it('should keep the current name while a rename is suspended', async () => {
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const Suspender = ({ suspend }: { suspend: boolean }) => {
        if (suspend) use(pending);
        return null;
      };
      const sheet = createRef<TrueSheet>();
      const renderSheet = (name: string, suspend: boolean) => (
        <Suspense fallback={null}>
          <TrueSheet ref={sheet} name={name} lazy={false} />
          <Suspender suspend={suspend} />
        </Suspense>
      );
      const { rerender } = render(renderSheet('suspended-before-test', false));

      await act(async () => {
        startTransition(() => rerender(renderSheet('suspended-after-test', true)));
      });

      expect(isRegistered('suspended-before-test', sheet.current)).toBe(true);
      expect(() => TrueSheet['getInstance']('suspended-after-test')).toThrow('not found');

      await act(async () => resume());

      expect(() => TrueSheet['getInstance']('suspended-before-test')).toThrow('not found');
      expect(isRegistered('suspended-after-test', sheet.current)).toBe(true);
    });

    it("should remove the name when the replacement's sheet unmounts too", () => {
      const oldRoot = render(<TrueSheet name="replacement-unmounts-test" />);
      const replacement = render(<TrueSheet name="replacement-unmounts-test" />);

      oldRoot.unmount();
      replacement.unmount();

      expect(() => TrueSheet['getInstance']('replacement-unmounts-test')).toThrow('not found');
    });
  });

  describe('transitionRef', () => {
    // findNodeHandle passes a number through, standing in for a native tag
    const refTo = (tag: unknown) =>
      ({ current: tag }) as unknown as TrueSheetProps['transitionRef'];

    const setRef = (ref: TrueSheetProps['transitionRef'], tag: unknown) => {
      (ref as { current: unknown }).current = tag;
    };

    // The source tag of each presentByRef call
    const presentedTags = () =>
      jest.mocked(TrueSheetModule!.presentByRef).mock.calls.map((call) => call[3]);

    beforeEach(() => {
      jest.mocked(TrueSheetModule!.presentByRef).mockClear();
      jest.mocked(TrueSheetModule!.dismissByRef).mockClear();
    });

    const renderSheet = (props: Partial<TrueSheetProps> = {}) => {
      const sheetRef = createRef<TrueSheet>();
      const screen = render(<TrueSheet ref={sheetRef} lazy={false} {...props} />);
      return { sheet: sheetRef.current!, screen };
    };

    it('passes the source tag to native with the present', async () => {
      const { sheet } = renderSheet({ transitionRef: refTo(7) });
      await act(async () => {
        await sheet.present();
      });
      expect(TrueSheetModule?.presentByRef).toHaveBeenCalledWith(expect.any(Number), 0, true, 7);
    });

    it('resolves a source ref that attached after the sheet mounted', async () => {
      const transitionRef = refTo(null);
      const { sheet } = renderSheet({ transitionRef });
      setRef(transitionRef, 9);
      await act(async () => {
        await sheet.present();
      });
      expect(presentedTags()).toEqual([9]);
    });

    it('passes no source without a transitionRef', async () => {
      const { sheet } = renderSheet();
      await act(async () => {
        await sheet.present();
      });
      expect(presentedTags()).toEqual([-1]);
    });

    it('warns and presents without a source for a stale ref', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      // A wrapper that never clears its ref on unmount
      const stale: { current: FlatList<number> | null } = { current: null };
      render(
        <FlatList
          ref={(instance) => {
            if (instance) stale.current = instance;
          }}
          data={[] as number[]}
          renderItem={() => null}
        />
      ).unmount();

      const { sheet } = renderSheet({ transitionRef: stale });
      await act(async () => {
        await sheet.present();
      });

      expect(presentedTags()).toEqual([-1]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('transitionRef could not be resolved'),
        expect.any(Error)
      );
      warn.mockRestore();
    });

    it('zooms from the source of the present call when a lazy sheet mounts', async () => {
      const transitionRef = refTo(7);
      const sheetRef = createRef<TrueSheet>();
      render(<TrueSheet ref={sheetRef} transitionRef={transitionRef} />);
      const sheet = sheetRef.current!;

      let presenting!: Promise<void>;
      await act(async () => {
        presenting = sheet.present();
      });
      // The ref moves to another view before onMount
      setRef(transitionRef, 9);
      await act(async () => {
        sheet['onMount']({} as MountEvent);
        await presenting;
      });

      expect(presentedTags()).toEqual([7]);
    });

    it('reaches native before a dismiss called right after it', async () => {
      const { sheet } = renderSheet({ transitionRef: refTo(7) });

      await act(async () => {
        sheet.present();
        sheet.dismiss();
      });

      const presentOrder = jest.mocked(TrueSheetModule!.presentByRef).mock.invocationCallOrder[0]!;
      const dismissOrder = jest.mocked(TrueSheetModule!.dismissByRef).mock.invocationCallOrder[0]!;
      expect(presentOrder).toBeLessThan(dismissOrder);
    });

    it('zooms from the current source when reopened before the last dismiss lands', async () => {
      const transitionRef = refTo(7);
      const { sheet } = renderSheet({ transitionRef });

      await act(async () => {
        await sheet.present();
      });
      sheet['onWillPresent']({} as WillPresentEvent);
      await act(async () => {
        await sheet.dismiss();
      });

      // onWillDismiss hasn't reached JS yet
      setRef(transitionRef, 9);
      await act(async () => {
        await sheet.present();
      });

      expect(presentedTags()).toEqual([7, 9]);
    });

    it('zooms from the current source when retried after a rejected present', async () => {
      const transitionRef = refTo(7);
      const { sheet } = renderSheet({ transitionRef });
      jest.mocked(TrueSheetModule!.presentByRef).mockRejectedValueOnce(new Error('failed'));

      let first!: Promise<unknown>;
      await act(async () => {
        first = sheet.present().catch((error: Error) => error);
      });
      expect(await first).toEqual(new Error('failed'));

      setRef(transitionRef, 9);
      await act(async () => {
        await sheet.present();
      });

      expect(presentedTags()).toEqual([7, 9]);
    });

    it('sends the source tag with initialDetentIndex', () => {
      const { getByTestId } = render(
        <TrueSheet testID="auto-transition" initialDetentIndex={0} transitionRef={refTo(7)} />
      );
      const props = getByTestId('auto-transition').props;
      expect(props.initialDetentIndex).toBe(0);
      expect(props.transitionHandle).toBe(7);
    });

    it('maps transitionOptions to the native props', () => {
      const { getByTestId } = render(
        <TrueSheet
          testID="transition-options"
          initialDetentIndex={0}
          transitionOptions={{
            type: 'cross-dissolve',
            alignmentRect: { x: 1, y: 2, width: 3, height: 4 },
            interactiveDismiss: false,
          }}
        />
      );
      expect(getByTestId('transition-options').props.transitionOptions).toEqual({
        transitionType: 'cross-dissolve',
        alignmentRect: { x: 1, y: 2, width: 3, height: 4 },
        interactiveDismiss: false,
      });
    });
  });

  describe('scrollableRef', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      warn.mockRestore();
    });

    // The jest preset mocks ScrollView without native tags, so use the real one
    const RealScrollView = jest.requireActual(
      'react-native/Libraries/Components/ScrollView/ScrollView'
    ).default;

    const handleOf = (scrollableRef: TrueSheetProps['scrollableRef'], children?: ReactNode) =>
      render(
        <TrueSheet testID="scrollable-host" initialDetentIndex={0} scrollableRef={scrollableRef}>
          {children}
        </TrueSheet>
      ).getByTestId('scrollable-host').props.scrollableHandle;

    it('resolves an imperative handle through getScrollableNode', () => {
      // LegendList-style ref: not a host component, so findNodeHandle throws on it directly
      const scrollableRef = {
        current: { getScrollableNode: () => 7, getNativeScrollRef: () => null },
      };
      expect(handleOf(scrollableRef)).toBe(7);
      expect(warn).not.toHaveBeenCalled();
    });

    it('falls through to getNativeScrollRef when getScrollableNode throws', () => {
      const scrollableRef = {
        current: {
          getScrollableNode: (): number => {
            throw new Error('inner scroller lacks getScrollableNode');
          },
          getNativeScrollRef: () => ({ getScrollableNode: () => 9 }),
        },
      };
      expect(handleOf(scrollableRef)).toBe(9);
      expect(warn).not.toHaveBeenCalled();
    });

    it('resolves real ScrollView and FlatList refs to their scroll view tags', () => {
      const scrollViewRef = createRef<ScrollViewInstance>();
      const flatListRef = createRef<FlatList>();
      const scrollViewHandle = handleOf(scrollViewRef, <RealScrollView ref={scrollViewRef} />);
      const flatListHandle = handleOf(
        flatListRef,
        <FlatList
          ref={flatListRef}
          data={[]}
          renderItem={() => null}
          renderScrollComponent={(props) => <RealScrollView {...props} />}
        />
      );

      expect(scrollViewHandle).toBe(scrollViewRef.current!.getScrollableNode());
      expect(flatListHandle).toBe(flatListRef.current!.getScrollableNode());
      expect(typeof scrollViewHandle).toBe('number');
      expect(typeof flatListHandle).toBe('number');
      expect(warn).not.toHaveBeenCalled();
    });

    it('warns and passes no handle for a stale ref', () => {
      // A wrapper that never clears its ref on unmount
      const scrollableRef: { current: FlatList<number> | null } = { current: null };
      render(
        <FlatList
          ref={(instance) => {
            if (instance) scrollableRef.current = instance;
          }}
          data={[] as number[]}
          renderItem={() => null}
        />
      ).unmount();
      expect(handleOf(scrollableRef)).toBe(-1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('could not be resolved'),
        expect.any(Error)
      );
    });
  });

  describe('Dismiss Attempt', () => {
    it('should call onDismissAttempt when triggered', async () => {
      const onDismissAttemptMock = jest.fn();
      render(
        <TrueSheet
          name="dismiss-attempt-test"
          initialDetentIndex={0}
          dismissible={false}
          onDismissAttempt={onDismissAttemptMock}
        >
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('dismiss-attempt-test');

      await act(async () => {
        sheetRef['onDismissAttempt']({} as DismissAttemptEvent);
      });

      expect(onDismissAttemptMock).toHaveBeenCalled();
    });

    it('should report a back press on a non-dismissible sheet and consume it', async () => {
      const onDismissAttemptMock = jest.fn();
      render(
        <TrueSheet
          name="dismiss-attempt-back-test"
          initialDetentIndex={0}
          dismissible={false}
          onDismissAttempt={onDismissAttemptMock}
        >
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('dismiss-attempt-back-test');
      sheetRef['isPresented'] = true;
      sheetRef['isSheetVisible'] = true;

      expect(sheetRef['handleBackPress']()).toBe(true);
      expect(onDismissAttemptMock).toHaveBeenCalledTimes(1);
      expect(TrueSheetModule?.handleBackPress).not.toHaveBeenCalled();
    });

    it('should let a back press propagate when non-dismissible without a handler', async () => {
      render(
        <TrueSheet name="dismiss-attempt-propagate-test" initialDetentIndex={0} dismissible={false}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('dismiss-attempt-propagate-test');
      sheetRef['isPresented'] = true;
      sheetRef['isSheetVisible'] = true;

      expect(sheetRef['handleBackPress']()).toBe(false);
    });
  });

  describe('Back Press', () => {
    it('should stop handling back presses once the sheet starts dismissing', () => {
      const originalOS = Platform.OS;
      Platform.OS = 'android';
      const remove = jest.fn();
      const addEventListener = jest
        .spyOn(BackHandler, 'addEventListener')
        .mockReturnValue({ remove });

      try {
        render(
          <TrueSheet name="back-press-will-dismiss-test" initialDetentIndex={0}>
            <Text>Content</Text>
          </TrueSheet>
        );

        const sheetRef = TrueSheet['getInstance']('back-press-will-dismiss-test');

        act(() => {
          sheetRef['onDidPresent']({} as DidPresentEvent);
        });
        expect(addEventListener).toHaveBeenCalledWith(
          'hardwareBackPress',
          sheetRef['handleBackPress']
        );
        expect(remove).not.toHaveBeenCalled();

        act(() => {
          sheetRef['onWillDismiss']({} as WillDismissEvent);
        });
        expect(remove).toHaveBeenCalledTimes(1);
        expect(sheetRef['backHandlerSubscription']).toBeNull();
      } finally {
        addEventListener.mockRestore();
        Platform.OS = originalOS;
      }
    });

    it('should handle the rejection when the native view is gone', () => {
      render(
        <TrueSheet name="back-press-view-gone-test" initialDetentIndex={0}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('back-press-view-gone-test');
      sheetRef['isPresented'] = true;
      sheetRef['isSheetVisible'] = true;

      const rejection = Promise.reject(new Error('TrueSheetView with tag 1 not found'));
      const catchSpy = jest.spyOn(rejection, 'catch');
      jest.mocked(TrueSheetModule!.handleBackPress).mockReturnValueOnce(rejection);

      expect(sheetRef['handleBackPress']()).toBe(true);
      expect(catchSpy).toHaveBeenCalled();
    });
  });

  describe('Focus/Blur Events', () => {
    it('should call onWillFocus when triggered', async () => {
      const onWillFocusMock = jest.fn();
      render(
        <TrueSheet name="will-focus-test" initialDetentIndex={0} onWillFocus={onWillFocusMock}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('will-focus-test');
      expect(sheetRef).toBeDefined();

      await act(async () => {
        sheetRef['onWillFocus']({} as WillFocusEvent);
      });

      expect(onWillFocusMock).toHaveBeenCalled();
    });

    it('should call onDidFocus when triggered', async () => {
      const onDidFocusMock = jest.fn();
      render(
        <TrueSheet name="did-focus-test" initialDetentIndex={0} onDidFocus={onDidFocusMock}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('did-focus-test');
      expect(sheetRef).toBeDefined();

      await act(async () => {
        sheetRef['onDidFocus']({} as DidFocusEvent);
      });

      expect(onDidFocusMock).toHaveBeenCalled();
    });

    it('should call onWillBlur when triggered', async () => {
      const onWillBlurMock = jest.fn();
      render(
        <TrueSheet name="will-blur-test" initialDetentIndex={0} onWillBlur={onWillBlurMock}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('will-blur-test');
      expect(sheetRef).toBeDefined();

      await act(async () => {
        sheetRef['onWillBlur']({} as WillBlurEvent);
      });

      expect(onWillBlurMock).toHaveBeenCalled();
    });

    it('should call onDidBlur when triggered', async () => {
      const onDidBlurMock = jest.fn();
      render(
        <TrueSheet name="did-blur-test" initialDetentIndex={0} onDidBlur={onDidBlurMock}>
          <Text>Content</Text>
        </TrueSheet>
      );

      const sheetRef = TrueSheet['getInstance']('did-blur-test');
      expect(sheetRef).toBeDefined();

      await act(async () => {
        sheetRef['onDidBlur']({} as DidBlurEvent);
      });

      expect(onDidBlurMock).toHaveBeenCalled();
    });
  });
});
