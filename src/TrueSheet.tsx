import {
  PureComponent,
  type RefObject,
  createRef,
  type ReactNode,
  type ComponentRef,
  type ComponentType,
  isValidElement,
  createElement,
  useEffect,
} from 'react';

import type {
  TrueSheetProps,
  TrueSheetMethods,
  TrueSheetStaticMethods,
  DragBeginEvent,
  DragChangeEvent,
  DragEndEvent,
  DetentChangeEvent,
  WillPresentEvent,
  DidPresentEvent,
  PositionChangeEvent,
  DidDismissEvent,
  WillDismissEvent,
  DismissAttemptEvent,
  MountEvent,
  WillFocusEvent,
  DidFocusEvent,
  WillBlurEvent,
  DidBlurEvent,
} from './TrueSheet.types';
import TrueSheetViewNativeComponent from './fabric/TrueSheetViewNativeComponent';
import TrueSheetContainerViewNativeComponent from './fabric/TrueSheetContainerViewNativeComponent';
import TrueSheetContentViewNativeComponent from './fabric/TrueSheetContentViewNativeComponent';
import TrueSheetHeaderViewNativeComponent from './fabric/TrueSheetHeaderViewNativeComponent';
import TrueSheetFooterViewNativeComponent from './fabric/TrueSheetFooterViewNativeComponent';

import TrueSheetModule from './specs/NativeTrueSheetModule';
import { TrueSheetBackground } from './TrueSheetBackground';
import { normalizeDetentBackground } from './detentBackgrounds';
import { resolveScrollable } from './scrollable';

import {
  Platform,
  StyleSheet,
  BackHandler,
  RootTagContext,
  findNodeHandle,
  processColor,
  type NativeEventSubscription,
  type GestureResponderEvent,
  type RootTag,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

interface AppContainerProps {
  rootTag: RootTag;
  rootViewStyle?: StyleProp<ViewStyle>;
  internal_excludeLogBox?: boolean;
  children?: ReactNode;
}

// RN has no public API for hosting the element inspector inside a presented view;
// this is the internal RN's Modal uses. Dev-only so prod bundles never resolve it.
// The template literal keeps the RN babel preset's deep-import warning off while
// Metro still resolves the module statically.
const AppContainer: ComponentType<AppContainerProps> | null = __DEV__
  ? require(`react-native/Libraries/ReactNative/AppContainer`).default
  : null;

const LINKING_ERROR =
  `The package '@lodev09/react-native-true-sheet' doesn't seem to be linked. Make sure: \n\n` +
  Platform.select({ ios: "- You have run 'pod install'\n", default: '' }) +
  '- You rebuilt the app after installing the package\n' +
  '- You are not using Expo Go\n' +
  '- You are using the new architecture (Fabric)\n';

if (!TrueSheetModule) {
  throw new Error(LINKING_ERROR);
}

type NativeRef = ComponentRef<typeof TrueSheetViewNativeComponent>;

// Stop raw touch events from bubbling past the sheet to outside ancestors
const stopTouchPropagation = (event: GestureResponderEvent) => event.stopPropagation();

// Stop the responder negotiation at the sheet boundary without claiming the
// responder. Views inside the sheet are asked before this one, so in-sheet
// touchables work normally; views outside are asked after, so stopping here
// keeps unclaimed touches from leaking to touchables behind the sheet.
// Claiming instead (returning true) would steal the responder from a pressed
// touchable whenever the negotiation re-runs mid-gesture — e.g. a second
// finger, or the duplicate touch stream from a nested react-native-screens
// screen that attaches its own touch handler inside the sheet.
const stopResponderNegotiation = (event: GestureResponderEvent) => {
  event.stopPropagation();
  return false;
};

// findNodeHandle throws on a stale ref (e.g. a wrapper that never clears it on
// unmount) or a handle with no native view. Treat it as no view instead of crashing.
const findHandle = (node: unknown, warning: string): number | null => {
  try {
    return findNodeHandle(node as Parameters<typeof findNodeHandle>[0]);
  } catch (error) {
    if (__DEV__) {
      console.warn(warning, error);
    }
    return null;
  }
};

interface TrueSheetState {
  shouldRenderNativeView: boolean;
  initialPresentReady: boolean;
  scrollableHandle: number | null;
  // Source tag for an initialDetentIndex present; present() passes its own to native
  transitionHandle: number | null;
}

// Gates auto-present (initialDetentIndex) by one commit. Rendered last in the
// sheet subtree so its mount effect runs after the content's mount effects —
// updates they schedule (e.g. a navigation footer via setOptions) batch with
// onReady's, so native receives initialDetentIndex together with the settled
// tree and presents at the final height instead of resizing mid-flight.
const InitialPresentGate = ({ onReady }: { onReady: () => void }) => {
  useEffect(() => {
    onReady();
  }, [onReady]);

  return null;
};

export class TrueSheet
  extends PureComponent<TrueSheetProps, TrueSheetState>
  implements TrueSheetMethods
{
  static displayName = 'TrueSheet';

  static contextType = RootTagContext;

  private readonly nativeRef: RefObject<NativeRef | null>;

  private cachedGrabberOptions: TrueSheetProps['grabberOptions'] | undefined;
  private resolvedGrabberOptions: Record<string, unknown> | undefined;
  private backHandlerSubscription: NativeEventSubscription | null = null;
  private isPresented: boolean = false;
  private isSheetVisible: boolean = true;

  /**
   * Map of sheet names against their instances.
   */
  private static readonly instances: { [name: string]: TrueSheet } = {};

  /**
   * All mounted sheets, named or not.
   */
  private static readonly mountedInstances = new Set<TrueSheet>();

  /**
   * Resolver to be called when mount event is received, or with `false` when the present is cancelled
   */
  private presentationResolver: ((mounted: boolean) => void) | null = null;

  /**
   * Settles once a scheduled lazy unmount has committed
   */
  private nativeViewUnmount: Promise<void> | null = null;

  /**
   * Tracks if a present operation is in progress
   */
  private isPresenting: boolean = false;

  constructor(props: TrueSheetProps) {
    super(props);

    this.nativeRef = createRef<NativeRef>();

    this.validateDetents();

    // Lazy load by default, except when auto-presenting or when lazy is disabled
    const shouldRenderImmediately =
      (props.initialDetentIndex !== undefined && props.initialDetentIndex >= 0) ||
      props.lazy === false;

    this.state = {
      shouldRenderNativeView: shouldRenderImmediately,
      initialPresentReady: false,
      scrollableHandle: null,
      transitionHandle: null,
    };

    this.onMount = this.onMount.bind(this);
    this.onWillDismiss = this.onWillDismiss.bind(this);
    this.onDidDismiss = this.onDidDismiss.bind(this);
    this.onDismissAttempt = this.onDismissAttempt.bind(this);
    this.onWillPresent = this.onWillPresent.bind(this);
    this.onDidPresent = this.onDidPresent.bind(this);
    this.onDetentChange = this.onDetentChange.bind(this);
    this.onDragBegin = this.onDragBegin.bind(this);
    this.onDragChange = this.onDragChange.bind(this);
    this.onDragEnd = this.onDragEnd.bind(this);
    this.onPositionChange = this.onPositionChange.bind(this);
    this.onWillFocus = this.onWillFocus.bind(this);
    this.onDidFocus = this.onDidFocus.bind(this);
    this.onWillBlur = this.onWillBlur.bind(this);
    this.onDidBlur = this.onDidBlur.bind(this);
    this.handleBackPress = this.handleBackPress.bind(this);
    this.onVisibilityChange = this.onVisibilityChange.bind(this);
    this.onInitialPresentReady = this.onInitialPresentReady.bind(this);
  }

  private onInitialPresentReady(): void {
    // Native presents as soon as initialDetentIndex lands, so the source tag goes with it
    this.setState({ initialPresentReady: true, transitionHandle: this.resolveTransitionHandle() });
  }

  // Resolves after commit (didMount/didUpdate) — the scrollable mounts with the
  // sheet content, so its ref is only populated once the native tree renders.
  private updateScrollableHandle(): void {
    const { scrollableRef } = this.props;
    const scrollableHandle = scrollableRef?.current
      ? findHandle(
          resolveScrollable(scrollableRef.current),
          'TrueSheet: scrollableRef could not be resolved to a native view. It may be stale or expose no scroll node.'
        )
      : null;

    if (scrollableHandle !== this.state.scrollableHandle) {
      this.setState({ scrollableHandle });
    }
  }

  // The source usually lives outside the sheet, so its ref can attach after this
  // component's commit. Resolved when present() is called or the initial present starts.
  private resolveTransitionHandle(): number | null {
    const source = this.props.transitionRef?.current;
    return source
      ? findHandle(
          source,
          'TrueSheet: transitionRef could not be resolved to a native view. It may be stale.'
        )
      : null;
  }

  private validateDetents(): void {
    const { detents, initialDetentIndex } = this.props;

    if (__DEV__ && detents) {
      if (detents.length > 3) {
        console.warn(
          `TrueSheet: detents array has ${detents.length} items but maximum is 3. Only the first 3 will be used.`
        );
      }

      detents.forEach((detent, index) => {
        if (typeof detent === 'number' && detent !== -1 && detent !== -2) {
          if (detent <= 0 || detent > 1) {
            console.warn(
              `TrueSheet: detent at index ${index} (${detent}) should be between 0 and 1. It will be clamped.`
            );
          }
        }
      });
    }

    // Validate initialDetentIndex bounds
    if (initialDetentIndex !== undefined && initialDetentIndex >= 0) {
      const detentsLength = Math.min(detents?.length ?? 2, 3); // Max 3 detents
      if (initialDetentIndex >= detentsLength) {
        throw new Error(
          `TrueSheet: initialDetentIndex (${initialDetentIndex}) is out of bounds. detents array has ${detentsLength} item(s)`
        );
      }
    }
  }

  private static getInstance(name: string): TrueSheet {
    const instance = TrueSheet.instances[name];
    if (!instance) {
      throw new Error(`TrueSheet: sheet with name "${name}" not found. Check your name prop.`);
    }

    return instance;
  }

  private get handle(): number {
    const nodeHandle = findNodeHandle(this.nativeRef.current);
    if (nodeHandle == null || nodeHandle === -1) {
      throw new Error('TrueSheet: could not get native view tag');
    }

    return nodeHandle;
  }

  /**
   * Present the sheet by given `name` (Promise-based)
   * @param name - Sheet name (must match sheet's name prop)
   * @param index - Detent index (default: 0)
   * @param animated - Whether to animate the presentation (default: true)
   * @returns Promise that resolves when sheet is fully presented
   * @throws Error if sheet not found or presentation fails
   */
  public static async present(
    name: string,
    index: number = 0,
    animated: boolean = true
  ): Promise<void> {
    return TrueSheet.getInstance(name).present(index, animated);
  }

  /**
   * Dismiss the sheet by given `name` (Promise-based)
   * @param name - Sheet name
   * @param animated - Whether to animate the dismissal (default: true)
   * @returns Promise that resolves when sheet is fully dismissed
   * @throws Error if sheet not found or dismissal fails
   */
  public static async dismiss(name: string, animated: boolean = true): Promise<void> {
    return TrueSheet.getInstance(name).dismiss(animated);
  }

  /**
   * Dismiss only the sheets presented on top of a sheet by given `name`
   * @param name - Sheet name
   * @param animated - Whether to animate the dismissal (default: true)
   * @returns Promise that resolves when all child sheets are dismissed
   * @throws Error if sheet not found
   */
  public static async dismissStack(name: string, animated: boolean = true): Promise<void> {
    return TrueSheet.getInstance(name).dismissStack(animated);
  }

  /**
   * Resize the sheet by given `name` (Promise-based)
   * @param name - Sheet name
   * @param index - New detent index
   * @returns Promise that resolves when resize is complete
   * @throws Error if sheet not found
   */
  public static async resize(name: string, index: number): Promise<void> {
    return TrueSheet.getInstance(name).resize(index);
  }

  /**
   * Dismiss all presented sheets by dismissing from the bottom of the stack.
   * This ensures child sheets are dismissed first before their parent.
   * @param animated - Whether to animate the dismissals (default: true)
   * @returns Promise that resolves when all sheets are dismissed
   */
  public static async dismissAll(animated: boolean = true): Promise<void> {
    TrueSheet.mountedInstances.forEach((sheet) => sheet.cancelPendingPresent());
    return TrueSheetModule?.dismissAll(animated);
  }

  private registerInstance(): void {
    if (this.props.name) {
      TrueSheet.instances[this.props.name] = this;
    }
  }

  private unregisterInstance(name: string | undefined): void {
    if (name && TrueSheet.instances[name] === this) {
      delete TrueSheet.instances[name];
    }
  }

  private onDetentChange(event: DetentChangeEvent): void {
    this.props.onDetentChange?.(event);
  }

  private onWillPresent(event: WillPresentEvent): void {
    this.props.onWillPresent?.(event);
  }

  private onDidPresent(event: DidPresentEvent): void {
    this.isPresented = true;

    if (Platform.OS === 'android') {
      this.removeBackHandler();
      this.backHandlerSubscription = BackHandler.addEventListener(
        'hardwareBackPress',
        this.handleBackPress
      );
    }

    this.props.onDidPresent?.(event);
  }

  private removeBackHandler(): void {
    this.backHandlerSubscription?.remove();
    this.backHandlerSubscription = null;
  }

  private onWillDismiss(event: WillDismissEvent): void {
    // The sheet is already closing, so a back press goes to the sheet below or navigation
    this.removeBackHandler();
    this.props.onWillDismiss?.(event);
  }

  private onDismissAttempt(event: DismissAttemptEvent): void {
    this.props.onDismissAttempt?.(event);
  }

  private onDidDismiss(event: DidDismissEvent): void {
    this.isPresented = false;
    this.isSheetVisible = true;
    this.removeBackHandler();

    // Non-lazy content stays mounted; otherwise clean it up unless another presentation is active.
    if (!this.isPresenting && this.props.lazy !== false) {
      this.unmountNativeView();
    }

    this.props.onDidDismiss?.(event);
  }

  private onMount(event: MountEvent): void {
    // Resolve the mount promise if waiting. While an unmount is pending, the event is from
    // the outgoing view — present() waits for the remount instead.
    if (this.presentationResolver && !this.nativeViewUnmount) {
      this.presentationResolver(true);
      this.presentationResolver = null;
    }

    this.props.onMount?.(event);
  }

  private onDragBegin(event: DragBeginEvent): void {
    this.props.onDragBegin?.(event);
  }

  private onDragChange(event: DragChangeEvent): void {
    this.props.onDragChange?.(event);
  }

  private onDragEnd(event: DragEndEvent): void {
    this.props.onDragEnd?.(event);
  }

  private onPositionChange(event: PositionChangeEvent): void {
    this.props.onPositionChange?.(event);
  }

  private onWillFocus(event: WillFocusEvent): void {
    this.props.onWillFocus?.(event);
  }

  private onDidFocus(event: DidFocusEvent): void {
    this.props.onDidFocus?.(event);
  }

  private onWillBlur(event: WillBlurEvent): void {
    this.props.onWillBlur?.(event);
  }

  private onDidBlur(event: DidBlurEvent): void {
    this.props.onDidBlur?.(event);
  }

  private onVisibilityChange(event: { nativeEvent: { visible: boolean } }): void {
    this.isSheetVisible = event.nativeEvent.visible;
  }

  private handleBackPress(): boolean {
    if (!this.isPresented || !this.isSheetVisible) return false;

    // The native view can be detached (e.g. host screen unmounted by navigation)
    // before onDidDismiss removes this subscription. Treat back press as a no-op
    // instead of throwing from the handle getter.
    const nodeHandle = findNodeHandle(this.nativeRef.current);
    if (nodeHandle == null || nodeHandle === -1) return false;

    // When not dismissible, report the attempt. An attempt handler consumes the back
    // press; otherwise let it propagate (e.g. navigation goes back to the previous screen)
    if (this.props.dismissible === false) {
      const { onDismissAttempt, onBackPress } = this.props;
      onDismissAttempt?.({ nativeEvent: null } as DismissAttemptEvent);
      return onBackPress?.() ?? onDismissAttempt != null;
    }

    // Rejects when the native view is gone but JS hasn't unmounted yet (e.g. the surface
    // stopped while this back press was queued). Nothing is left to dismiss.
    TrueSheetModule?.handleBackPress(nodeHandle).catch(() => {});
    return this.props.onBackPress?.() ?? true;
  }

  /**
   * Present the sheet at a given detent index.
   * @param index - The detent index to present at (default: 0)
   * @param animated - Whether to animate the presentation (default: true)
   */
  public async present(index: number = 0, animated: boolean = true): Promise<void> {
    const detentsLength = Math.min(this.props.detents?.length ?? 2, 3); // Max 3 detents
    if (index < 0 || index >= detentsLength) {
      throw new Error(
        `TrueSheet: present index (${index}) is out of bounds. detents array has ${detentsLength} item(s)`
      );
    }

    // Still waiting on the lazy mount — like native, a second present is a no-op
    if (this.presentationResolver) {
      console.warn('TrueSheet: sheet is already presented. Use resize() to change detent.');
      return;
    }

    // The source as of this call: its ref may change while the lazy mount commits
    const transitionHandle = this.resolveTransitionHandle() ?? -1;
    this.isPresenting = true;

    // Lazy load: render native view if not already rendered
    const unmount = this.nativeViewUnmount;
    if (unmount || !this.state.shouldRenderNativeView) {
      const mounted = await new Promise<boolean>((resolve) => {
        this.presentationResolver = resolve;

        const mount = () => {
          if (this.presentationResolver === resolve) {
            this.setState({ shouldRenderNativeView: true });
          }
        };

        // An unmount from the last dismiss may not have committed yet — state still reads
        // mounted, and presenting now would lose the sheet when it lands. Remount after it.
        if (unmount) {
          unmount.then(mount);
        } else {
          mount();
        }
      });

      // Dismissed before the native view mounted
      if (!mounted) {
        this.isPresenting = false;
        return;
      }
    }

    await TrueSheetModule?.presentByRef(this.handle, index, animated, transitionHandle);
    this.isPresenting = false;
  }

  /**
   * Cancels a present still waiting on the lazy mount. Returns whether one was pending.
   */
  private cancelPendingPresent(): boolean {
    if (!this.presentationResolver) return false;

    this.presentationResolver(false);
    this.presentationResolver = null;
    this.unmountNativeView();
    return true;
  }

  private unmountNativeView(): void {
    this.nativeViewUnmount = new Promise((resolve) => {
      this.setState({ shouldRenderNativeView: false }, () => {
        this.nativeViewUnmount = null;
        resolve();
      });
    });
  }

  /**
   * Resize the sheet to a given detent index.
   * @param index - The detent index to resize to
   */
  public async resize(index: number): Promise<void> {
    await TrueSheetModule?.resizeByRef(this.handle, index);
  }

  /**
   * Dismiss this sheet and all sheets presented on top of it in a single animation.
   * @param animated - Whether to animate the dismissal (default: true)
   */
  public async dismiss(animated: boolean = true): Promise<void> {
    // Dismissing before the lazy mount finishes cancels the present — nothing was presented
    if (this.cancelPendingPresent()) return;

    return TrueSheetModule?.dismissByRef(this.handle, animated);
  }

  /**
   * Dismiss only the sheets presented on top of this sheet, keeping this sheet presented.
   * If no sheets are presented on top, this method does nothing.
   * @param animated - Whether to animate the dismissal (default: true)
   */
  public async dismissStack(animated: boolean = true): Promise<void> {
    return TrueSheetModule?.dismissStackByRef(this.handle, animated);
  }

  /**
   * Lets Reanimated's `createAnimatedComponent` reach the native view without `findHostInstance`.
   */
  public getAnimatableRef(): NativeRef | null {
    return this.nativeRef.current;
  }

  componentDidMount(): void {
    TrueSheet.mountedInstances.add(this);
    this.registerInstance();
    this.updateScrollableHandle();
  }

  componentDidUpdate(prevProps: TrueSheetProps): void {
    if (prevProps.name !== this.props.name) {
      this.unregisterInstance(prevProps.name);
      this.registerInstance();
    }
    this.updateScrollableHandle();

    if (
      prevProps.lazy !== false &&
      this.props.lazy === false &&
      !this.state.shouldRenderNativeView
    ) {
      this.setState({ shouldRenderNativeView: true });
    }

    // Validate when detents prop changes
    if (prevProps.detents !== this.props.detents) {
      this.validateDetents();
    }

    // initialDetentIndex set at runtime on a lazily-mounted sheet: render the
    // native tree so InitialPresentGate can deliver the index (constructor
    // only computes this for the initial prop).
    const prevInitialDetentIndex = prevProps.initialDetentIndex ?? -1;
    const initialDetentIndex = this.props.initialDetentIndex ?? -1;
    if (
      prevInitialDetentIndex < 0 &&
      initialDetentIndex >= 0 &&
      !this.state.shouldRenderNativeView
    ) {
      this.setState({ shouldRenderNativeView: true });
    }
  }

  // Unmount intentionally doesn't dismiss a presented sheet. See prepareForRecycle in ios/TrueSheetView.mm.
  componentWillUnmount(): void {
    TrueSheet.mountedInstances.delete(this);
    this.unregisterInstance(this.props.name);
    this.removeBackHandler();
    // Don't leave a present waiting on the lazy mount hanging
    this.presentationResolver?.(false);
    this.presentationResolver = null;
  }

  render(): ReactNode {
    const {
      detents = [0.5, 1],
      backgroundColor,
      detentBackgrounds,
      background,
      backgroundStyle,
      dismissible = true,
      draggable = true,
      dismissThreshold = 'half',
      grabber = true,
      grabberOptions,
      accessibilityOptions,
      dimmed = true,
      dimColor,
      dimOpacity,
      dimBlur,
      initialDetentIndex = -1,
      initialDetentAnimated = true,
      dimmedDetentIndex,
      backgroundBlur,
      cornerRadius,
      maxContentHeight,
      maxContentWidth,
      placement = 'automatic',
      placementOffset,
      scrollableOptions,
      footerOptions,
      transitionOptions,
      presentation = 'page',
      children,
      style,
      header,
      headerStyle,
      headerOptions,
      footer,
      footerStyle,
      insetAdjustment = 'automatic',
      ...rest
    } = this.props;
    delete rest.lazy;
    delete rest.name;
    delete rest.scrollableRef;
    delete rest.transitionRef;
    delete rest.onBackPress;
    delete rest.detached;
    delete rest.detachedOffset;

    // Trim to max 3 detents and clamp fractions
    const resolvedDetents: number[] = detents.slice(0, 3).map((detent) => {
      if (detent === 'auto' || detent === -1) return -1;
      if (detent === 'peek' || detent === -2) return -2;

      // Default to 0.1 if zero or below
      if (detent <= 0) return 0.1;

      // Clamp to maximum of 1
      return Math.min(1, detent);
    });

    // Hold initialDetentIndex back from native until the gate's effect flushes
    // (see InitialPresentGate) — native presents when the prop lands.
    const autoPresent = initialDetentIndex >= 0;
    const gatedInitialDetentIndex =
      autoPresent && !this.state.initialPresentReady ? -1 : initialDetentIndex;

    // Cache grabberOptions to avoid creating a new object every render
    if (grabberOptions !== this.cachedGrabberOptions) {
      this.cachedGrabberOptions = grabberOptions;
      this.resolvedGrabberOptions = {
        ...grabberOptions,
        color: processColor(grabberOptions?.color),
      };
    }

    const sheetContent = (
      <>
        <TrueSheetBackground background={background} backgroundStyle={backgroundStyle} />
        {header && (
          <TrueSheetHeaderViewNativeComponent
            style={[
              styles.header,
              headerOptions?.position === 'absolute' && styles.absoluteHeader,
              headerStyle,
            ]}
          >
            {isValidElement(header) ? header : createElement(header)}
          </TrueSheetHeaderViewNativeComponent>
        )}
        <TrueSheetContentViewNativeComponent style={style}>
          {children}
        </TrueSheetContentViewNativeComponent>
        {footer && (
          <TrueSheetFooterViewNativeComponent
            autoBottomInset={insetAdjustment === 'automatic'}
            style={[
              styles.footer,
              footerOptions?.position === 'absolute'
                ? styles.absoluteFooter
                : styles.relativeFooter,
              footerStyle,
            ]}
          >
            {isValidElement(footer) ? footer : createElement(footer)}
          </TrueSheetFooterViewNativeComponent>
        )}
        {autoPresent && !this.state.initialPresentReady && (
          <InitialPresentGate onReady={this.onInitialPresentReady} />
        )}
      </>
    );

    return (
      <TrueSheetViewNativeComponent
        {...rest}
        ref={this.nativeRef}
        style={styles.sheetView}
        detents={resolvedDetents}
        backgroundBlur={backgroundBlur}
        backgroundColor={backgroundColor}
        detentBackgrounds={
          detentBackgrounds &&
          Array.from(detentBackgrounds.slice(0, 3), (entry) => {
            const normalized = normalizeDetentBackground(entry);
            return normalized ? { ...normalized, color: processColor(normalized.color) } : {};
          })
        }
        cornerRadius={cornerRadius}
        grabber={grabber}
        grabberOptions={this.resolvedGrabberOptions}
        accessibilityOptions={accessibilityOptions}
        dimmed={dimmed}
        dimColor={dimColor}
        dimOpacity={dimOpacity}
        dimBlur={dimBlur}
        dimmedDetentIndex={dimmedDetentIndex}
        initialDetentIndex={gatedInitialDetentIndex}
        initialDetentAnimated={initialDetentAnimated}
        dismissible={dismissible}
        draggable={draggable}
        dismissThreshold={dismissThreshold}
        maxContentHeight={maxContentHeight}
        maxContentWidth={maxContentWidth}
        placement={placement}
        placementOffset={placementOffset}
        scrollableHandle={this.state.scrollableHandle ?? -1}
        transitionHandle={this.state.transitionHandle ?? -1}
        transitionOptions={{
          transitionType: transitionOptions?.type,
          alignmentRect: transitionOptions?.alignmentRect,
          interactiveDismiss: transitionOptions?.interactiveDismiss,
        }}
        scrollableOptions={scrollableOptions}
        headerOptions={headerOptions}
        footerOptions={{
          footerPosition: footerOptions?.position,
          keyboardOffset: footerOptions?.keyboardOffset,
          avoidKeyboard: footerOptions?.avoidKeyboard,
        }}
        presentation={presentation}
        insetAdjustment={insetAdjustment}
        onMount={this.onMount}
        onWillPresent={this.onWillPresent}
        onDidPresent={this.onDidPresent}
        onWillDismiss={this.onWillDismiss}
        onDidDismiss={this.onDidDismiss}
        onDismissAttempt={this.onDismissAttempt}
        onDetentChange={this.onDetentChange}
        onDragBegin={this.onDragBegin}
        onDragChange={this.onDragChange}
        onDragEnd={this.onDragEnd}
        onPositionChange={this.onPositionChange}
        onWillFocus={this.onWillFocus}
        onDidFocus={this.onDidFocus}
        onWillBlur={this.onWillBlur}
        onDidBlur={this.onDidBlur}
        onVisibilityChange={this.onVisibilityChange}
        // These must stay on this host view, not on the container. The container is
        // reparented into the native sheet, so this view is never a native ancestor of
        // the sheet content — this is the React-tree boundary between the sheet and
        // the presenting screen, where both the responder negotiation and raw touch
        // bubbling must stop.
        onStartShouldSetResponder={stopResponderNegotiation}
        onMoveShouldSetResponder={stopResponderNegotiation}
        onTouchStart={stopTouchPropagation}
        onTouchMove={stopTouchPropagation}
        onTouchEnd={stopTouchPropagation}
        onTouchCancel={stopTouchPropagation}
      >
        {this.state.shouldRenderNativeView && (
          <TrueSheetContainerViewNativeComponent style={styles.container}>
            {AppContainer ? (
              // Hosts the element inspector inside the sheet, like RN's Modal does —
              // the app-level one sits behind the presented sheet.
              // `display: contents` keeps AppContainer's wrapper views out of both
              // Yoga layout and the native tree, so header/content/footer remain the
              // container's direct native children, while the inspector overlay
              // anchors to the container and lines up with measured frames.
              <AppContainer
                rootTag={this.context as RootTag}
                rootViewStyle={styles.inspectorHost}
                internal_excludeLogBox
              >
                {sheetContent}
              </AppContainer>
            ) : (
              sheetContent
            )}
          </TrueSheetContainerViewNativeComponent>
        )}
      </TrueSheetViewNativeComponent>
    );
  }
}

// Compile-time check: `TrueSheet`'s static surface must satisfy `TrueSheetStaticMethods`.
TrueSheet satisfies TrueSheetStaticMethods;

const styles = StyleSheet.create({
  sheetView: {
    ...StyleSheet.absoluteFill,
    pointerEvents: 'none',
  },
  // Fill the sheet so flex layouts track the sheet's size per detent
  container: {
    ...StyleSheet.absoluteFill,
  },
  inspectorHost: {
    display: 'contents',
  },
  header: {
    pointerEvents: 'box-none',
  },
  // Floats over the content so it doesn't take up layout space
  absoluteHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1,
  },
  footer: {
    pointerEvents: 'box-none',
  },
  // Pinned to the sheet's bottom edge via Yoga since the container tracks the
  // sheet's visible height — takes up layout space below the content
  relativeFooter: {
    marginTop: 'auto',
  },
  // Floats over the content so it doesn't take up layout space
  absoluteFooter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
