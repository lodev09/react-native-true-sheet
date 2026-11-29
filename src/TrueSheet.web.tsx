/// <reference lib="dom" />
import {
  createElement,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { DimensionValue, LayoutChangeEvent } from 'react-native';
import { StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';

import type {
  DetentChangeEvent,
  DetentInfoEventPayload,
  DidBlurEvent,
  DidDismissEvent,
  DidFocusEvent,
  DidPresentEvent,
  DragBeginEvent,
  DragChangeEvent,
  DragEndEvent,
  MountEvent,
  PositionChangeEvent,
  SheetDetent,
  TrueSheetMethods,
  TrueSheetProps,
  TrueSheetStaticMethods,
  WillBlurEvent,
  WillDismissEvent,
  DismissAttemptEvent,
  WillFocusEvent,
  WillPresentEvent,
} from './TrueSheet.types';
import {
  measurePeekContentHeight,
  TrueSheetPeekContext,
  type TrueSheetPeekContextValue,
} from './TrueSheetPeek.web';
import {
  usePortalContainer,
  useRegisterSheet,
  useSheetStack,
  type SheetHandle,
} from './TrueSheetProvider.web';
import {
  COLOR_SURFACE_CONTAINER_LOW_DARK,
  COLOR_SURFACE_CONTAINER_LOW_LIGHT,
  DEFAULT_PLACEMENT_OFFSET,
  DEFAULT_CORNER_RADIUS,
  DEFAULT_DETACHED_OFFSET,
  DEFAULT_FORM_SHEET_HEIGHT_RATIO,
  DEFAULT_FORM_SHEET_WIDTH,
  DEFAULT_GRABBER_COLOR_DARK,
  DEFAULT_GRABBER_COLOR_LIGHT,
  DEFAULT_GRABBER_HEIGHT,
  DEFAULT_GRABBER_TOP_MARGIN,
  DEFAULT_GRABBER_WIDTH,
  DEFAULT_MAX_WIDTH,
} from './web/constants';
import { getDimBlurStyle } from './web/blur';
import { getDOMElement } from './web/dom';
import { useIsHydrated } from './web/hydration';
import { TrueSheetBackground } from './TrueSheetBackground';
import { getDetentBackgroundIndex, normalizeDetentBackground } from './detentBackgrounds';
import { revealFocusedElement, useKeyboardViewport } from './web/keyboard';
import { observeSheetLayout } from './web/layout';
import { resolveScrollable } from './scrollable';
import { Drawer } from './web/vaul';
import { DEFAULT_PEEK_HEIGHT, DRAG_CLASS, TRANSITIONS } from './web/vaul/constants';
import { roundSnapPointOffset } from './web/vaul/helpers';

// Resolves the user's `scrollableRef` to its scrollable DOM element. The
// node's first child is the content container.
const getScrollableElement = (scrollable: unknown): HTMLElement | null => {
  const node = resolveScrollable(scrollable);
  return node instanceof HTMLElement ? node : null;
};

const TrueSheetComponent = forwardRef<TrueSheetMethods, TrueSheetProps>((props, ref) => {
  const {
    children,
    name,
    dismissible = true,
    draggable = true,
    dismissThreshold = 'half',
    cornerRadius,
    style,
    backgroundColor: backgroundColorProp,
    detentBackgrounds,
    background,
    backgroundStyle,
    maxContentHeight,
    maxContentWidth,
    placement = 'automatic',
    placementOffset = DEFAULT_PLACEMENT_OFFSET,
    scrollableRef,
    scrollableOptions,
    grabber = true,
    grabberOptions,
    accessibilityOptions,
    detents = [0.5, 1],
    dimmed = true,
    dimColor,
    dimOpacity,
    dimBlur,
    dimmedDetentIndex = 0,
    initialDetentIndex = -1,
    header,
    headerStyle,
    headerOptions,
    footer,
    footerStyle,
    footerOptions,
    presentation = 'page',
    detached = false,
    detachedOffset = DEFAULT_DETACHED_OFFSET,
    elevation = 4,
    insetAdjustment = 'automatic',
    initialDetentAnimated = true,
    onPositionChange,
    onWillPresent,
    onDidPresent,
    onWillDismiss,
    onDidDismiss,
    onDismissAttempt,
    onDetentChange,
    onDragBegin,
    onDragChange,
    onDragEnd,
    onMount,
    onWillFocus,
    onDidFocus,
    onWillBlur,
    onDidBlur,
  } = props;

  const validDetents = useMemo(
    () =>
      detents.filter(
        (d): d is SheetDetent => typeof d === 'number' || d === 'auto' || d === 'peek'
      ),
    [detents]
  );

  const snapPointsProps = useMemo<
    { snapPoints: SheetDetent[]; fadeFromIndex: number } | { snapPoints?: undefined }
  >(() => {
    if (validDetents.length === 0) return {};
    return {
      snapPoints: validDetents,
      fadeFromIndex: Math.min(dimmedDetentIndex, validDetents.length - 1),
    };
  }, [validDetents, dimmedDetentIndex]);

  // Until hydrated, the window as the server rendered it (0×0, light): the real one would make the
  // first render differ from the server's HTML. The wrapper's sizing and the default colors follow
  // the real window through CSS meanwhile (see `serverRenderingCss`).
  const isHydrated = useIsHydrated();
  const windowDimensions = useWindowDimensions();
  const { width: windowWidth, height: windowHeight } = isHydrated
    ? windowDimensions
    : SERVER_WINDOW;
  const isLandscapeOrTablet = windowWidth >= 600 || windowWidth > windowHeight;
  const isFormSheet = isLandscapeOrTablet && presentation === 'form';

  // A form sheet floats (detached) only on tablet/landscape — mirrors iOS where
  // a form sheet is a centered card on iPad but an edge-attached bottom sheet on
  // a compact iPhone. On mobile portrait it stays edge-attached unless `detached`
  // is explicitly set.
  const effectiveDetached = isFormSheet || detached;

  const systemColorScheme = useColorScheme();
  const colorScheme = isHydrated ? systemColorScheme : undefined;
  const shouldAutoPresent = initialDetentIndex >= 0 && initialDetentIndex < validDetents.length;
  // Server-rendered (and hydrating), a sheet presented from the start renders in place: a portal
  // renders nothing on the server, so its content would only appear, animated, once hydrated. Once
  // hydrated, it moves to the portal container, still mounted (see ServerRenderedPortal), and to
  // the portal itself once dismissed, while it has no content, for its next presentations. Not a
  // form sheet: on a wide window, its size and position come from the window and its content,
  // which the server doesn't have. Until hydrated, the other sheets render nothing, as on the
  // server: a portal can't be hydrated.
  const [isServerRendered, setIsServerRendered] = useState(
    () => !isHydrated && shouldAutoPresent && presentation !== 'form'
  );
  const SheetPortal: React.ComponentType<SheetPortalProps> = isServerRendered
    ? ServerRenderedPortal
    : isHydrated
      ? Drawer.Portal
      : NotHydrated;
  const didInitiallyPresentRef = useRef(shouldAutoPresent);
  const [isOpen, setIsOpen] = useState(shouldAutoPresent);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const keyboardViewport = useKeyboardViewport(isOpen);
  const isPresentingRef = useRef(shouldAutoPresent);
  // Native's lifecycle state — updated synchronously so calls in the same tick see each other
  const phaseRef = useRef<SheetPhase>(shouldAutoPresent ? 'presenting' : 'dismissed');
  const resolvePresentRef = useRef<(() => void) | null>(null);
  const resolveDismissRef = useRef<(() => void) | null>(null);
  // Whether willPresent fired for the current open cycle — a present undone
  // before it fires has nothing to pair a dismiss with.
  const didEmitWillPresentRef = useRef(false);
  // Bumped per present() so its lifecycle waits for that present's detent to commit
  const [presentRequest, setPresentRequest] = useState(0);
  const presentRequestRef = useRef(0);
  const committedPresentRequestRef = useRef(0);
  const [displayedBackgroundIndex, setDisplayedBackgroundIndex] = useState(
    shouldAutoPresent ? initialDetentIndex : 0
  );
  const backgroundColor =
    normalizeDetentBackground(
      detentBackgrounds?.[Math.min(displayedBackgroundIndex, validDetents.length - 1)]
    )?.color ??
    backgroundColorProp ??
    (colorScheme === undefined
      ? `var(${DEFAULT_BACKGROUND_VARIABLE})`
      : colorScheme === 'dark'
        ? COLOR_SURFACE_CONTAINER_LOW_DARK
        : COLOR_SURFACE_CONTAINER_LOW_LIGHT);
  const [activeSnapPoint, setActiveSnapPoint] = useState<SheetDetent | null>(
    () => validDetents[shouldAutoPresent ? initialDetentIndex : 0] ?? null
  );

  // Detents added or removed around the active detent keep the sheet there;
  // removing the detent itself falls back to the same index, like native.
  const prevValidDetentsRef = useRef(validDetents);
  useEffect(() => {
    const prevDetents = prevValidDetentsRef.current;
    prevValidDetentsRef.current = validDetents;
    if (validDetents.length === 0) return;
    // A new array with the same detents (e.g. inline) changes nothing
    if (
      prevDetents.length === validDetents.length &&
      prevDetents.every((detent, index) => detent === validDetents[index])
    ) {
      return;
    }
    const indexInDetents = (index: number) => {
      const newIndex = validDetents.indexOf(prevDetents[index]!);
      return newIndex >= 0 ? newIndex : Math.min(Math.max(index, 0), validDetents.length - 1);
    };
    setActiveSnapPoint((current) =>
      current != null && validDetents.includes(current)
        ? current
        : validDetents[indexInDetents(current != null ? prevDetents.indexOf(current) : -1)]!
    );
    setDisplayedBackgroundIndex(indexInDetents);
  }, [validDetents]);

  const validDetentsRef = useRef(validDetents);
  validDetentsRef.current = validDetents;

  const handleSetActiveSnapPoint = useCallback((snapPoint: number | string | null) => {
    setActiveSnapPoint(
      snapPoint == null
        ? null
        : typeof snapPoint === 'number' || snapPoint === 'auto' || snapPoint === 'peek'
          ? (snapPoint as SheetDetent)
          : null
    );
  }, []);

  // Returns null when there's nothing to dismiss. Resolves on didDismiss.
  const dismissSheet = useCallback((): Promise<void> | null => {
    if (phaseRef.current === 'dismissed' || phaseRef.current === 'dismissing') return null;
    settle(resolvePresentRef);
    setIsOpen(false);
    // Mirror native: a dismiss before willPresent cancels the present, initialDetentIndex
    // included — nothing shown yet, nothing to animate out
    if (!didEmitWillPresentRef.current) {
      phaseRef.current = 'dismissed';
      return Promise.resolve();
    }
    phaseRef.current = 'dismissing';
    return new Promise((resolve) => {
      resolveDismissRef.current = resolve;
    });
  }, []);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) dismissSheet();
    },
    [dismissSheet]
  );

  const portalContainer = usePortalContainer();

  const handlePointerDownOutside = (e: Event) => {
    const target = e.target;
    if (!(target instanceof Node)) return;
    // Pointer down that landed outside this sheet's portal container (e.g.,
    // in another screen's tree when navigating) should not close the drawer.
    if (portalContainer && !portalContainer.contains(target)) {
      e.preventDefault();
      return;
    }
    if (!(target instanceof Element)) return;
    const wrapper = drawerContentRef.current?.closest('[data-vaul-detached-wrapper]');
    if (!wrapper) return;
    // The footer is rendered via vaul's `detachedSiblings` as a sibling of
    // Drawer.Content inside [data-vaul-detached-wrapper], so Radix treats
    // clicks on it as "outside" the content. Don't dismiss for clicks that
    // landed inside the wrapper.
    if (wrapper.contains(target)) {
      e.preventDefault();
      return;
    }
    // Every sheet runs Radix non-modal and portals its overlay + wrapper as
    // siblings into the shared container, so a press on a sheet stacked above
    // this one (its content or its dim overlay) is also delivered here as
    // "outside". Sheets present in document order, so anything after our
    // wrapper belongs to a descendant. Radix may dispatch on the deferred
    // click (touch), after a dismissing descendant has left the DOM — treat
    // disconnected as above too.
    /* eslint-disable no-bitwise */
    const above = Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_DISCONNECTED;
    if (wrapper.compareDocumentPosition(target) & above) {
      e.preventDefault();
    }
    /* eslint-enable no-bitwise */
  };

  const dismissAboveRef = useRef<(animated?: boolean) => Promise<void>>(async () => {});
  const dismissDescendantsRef = useRef<() => void>(() => {});

  const presentSheet = useCallback(async (index: number) => {
    const detent = validDetentsRef.current[index];
    if (detent === undefined) {
      throw new Error(
        `TrueSheet: present index (${index}) is out of bounds. detents array has ${validDetentsRef.current.length} item(s)`
      );
    }
    if (phaseRef.current !== 'dismissed') {
      console.warn(ALREADY_PRESENTED_WARNING);
      return;
    }
    phaseRef.current = 'presenting';
    isPresentingRef.current = true;
    presentRequestRef.current += 1;
    setPresentRequest(presentRequestRef.current);
    setDisplayedBackgroundIndex(index);
    setActiveSnapPoint(detent);
    setIsOpen(true);
    await new Promise<void>((resolve) => {
      resolvePresentRef.current = resolve;
    });
  }, []);

  const methods = useMemo<TrueSheetMethods>(
    () => ({
      present: (index = 0) => presentSheet(index),
      dismiss: async () => {
        const dismissal = dismissSheet();
        if (!dismissal) {
          console.warn(ALREADY_DISMISSED_WARNING);
          return;
        }
        await dismissal;
      },
      resize: async (index) => {
        const detent = validDetentsRef.current[index];
        if (detent === undefined) {
          throw new Error(
            `TrueSheet: resize index (${index}) is out of bounds. detents array has ${validDetentsRef.current.length} item(s)`
          );
        }
        setActiveSnapPoint(detent);
      },
      dismissStack: async (animated) => {
        if (phaseRef.current === 'dismissed' || phaseRef.current === 'dismissing') {
          console.warn(ALREADY_DISMISSED_WARNING);
          return;
        }
        await dismissAboveRef.current(animated);
      },
    }),
    [presentSheet, dismissSheet]
  );

  useImperativeHandle(ref, () => methods, [methods]);

  useEffect(() => {
    if (!shouldAutoPresent || didInitiallyPresentRef.current) return;
    didInitiallyPresentRef.current = true;
    if (phaseRef.current === 'dismissed') {
      presentSheet(initialDetentIndex);
    }
  }, [initialDetentIndex, shouldAutoPresent, presentSheet]);

  // Unmounted mid-transition: don't leave callers awaiting forever
  useEffect(
    () => () => {
      settle(resolvePresentRef);
      settle(resolveDismissRef);
    },
    []
  );

  const handleRef = useRef<SheetHandle>({
    methods,
    dismissQuietly: async () => {
      await dismissSheet();
    },
  });
  useRegisterSheet(name, handleRef);

  const drawerContentRef = useRef<HTMLDivElement | null>(null);
  const [drawerContent, setDrawerContent] = useState<HTMLDivElement | null>(null);
  const handleDrawerRef = useCallback((node: HTMLDivElement | null) => {
    drawerContentRef.current = node;
    setDrawerContent(node);
  }, []);

  // Measured header/footer heights drive the 'peek' snap point — mirrors
  // native, where the controller tracks headerHeight/footerHeight.
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  const handleHeaderLayout = useCallback((e: LayoutChangeEvent) => {
    setHeaderHeight(e.nativeEvent.layout.height);
  }, []);

  const handleFooterLayout = useCallback((e: LayoutChangeEvent) => {
    setFooterHeight(e.nativeEvent.layout.height);
  }, []);

  // DOM refs for live 'peek' measurement in computeDetentGeometry — the
  // state above (which drives vaul's `peekHeight` prop) comes from RN-web
  // `onLayout`, which dispatches a frame after mount: too late for the first
  // willPresent.
  const headerElRef = useRef<View>(null);
  const footerElRef = useRef<View>(null);

  // Distance from the content top to the bottom of a `TrueSheetPeek` rendered
  // within the content — measured by the peek against `contentRef`.
  const [peekContentHeight, setPeekContentHeight] = useState(0);
  const contentRef = useRef<View>(null);
  const peekElRef = useRef<View | null>(null);

  const measurePeek = useCallback(() => {
    const peekEl = getDOMElement(peekElRef.current);
    const contentEl = getDOMElement(contentRef.current);
    if (peekEl && contentEl) {
      setPeekContentHeight(measurePeekContentHeight(peekEl, contentEl));
    }
  }, []);

  // Last-attached wins — during a screen swap the incoming peek mounts before
  // the outgoing one unmounts, so the outgoing detach must not clear it.
  const peekContext = useMemo<TrueSheetPeekContextValue>(
    () => ({
      contentRef,
      attachPeek: (view) => {
        peekElRef.current = view;
        measurePeek();
      },
      detachPeek: (view) => {
        if (peekElRef.current !== view) return;
        peekElRef.current = null;
        setPeekContentHeight(0);
      },
      measurePeek: (view) => {
        if (peekElRef.current === view) measurePeek();
      },
    }),
    [measurePeek]
  );

  // The peek's own onLayout only fires when *it* resizes. Content added above
  // it moves it without resizing it, so re-measure its offset whenever the
  // content view's layout changes.
  const handleContentLayout = measurePeek;

  // An absolute (floating) header overlaps the content, so it contributes no
  // height to the 'auto' detent measurement.
  const absoluteHeader = headerOptions?.position === 'absolute';
  const resolvedHeaderStyle = absoluteHeader ? [absoluteHeaderStyle, headerStyle] : headerStyle;

  // Same for an absolute (floating) footer — rendered via vaul's
  // `detachedSiblings` instead of in the content flow.
  const absoluteFooter = footerOptions?.position === 'absolute';
  const absoluteFooterRef = useRef(absoluteFooter);
  absoluteFooterRef.current = absoluteFooter;

  // The footer owns the sheet's bottom edge, so it absorbs the bottom
  // safe-area inset as padding (on top of its own) — mirrors native, where the
  // footer shadow node pads the inset so its background fills it.
  const footerOwnsInset = Boolean(footer) && insetAdjustment === 'automatic';
  const resolvedFooterStyle = useMemo(() => {
    if (!footerOwnsInset) return footerStyle;

    const flat = StyleSheet.flatten(footerStyle);
    const base = flat?.paddingBottom ?? flat?.paddingVertical ?? flat?.padding;
    const baseCss =
      typeof base === 'number' ? `${base}px` : typeof base === 'string' ? base : '0px';
    return [
      footerStyle,
      {
        // RN types don't model CSS calc(), but RN-web passes it through
        paddingBottom: `calc(${baseCss} + env(safe-area-inset-bottom, 0px))` as DimensionValue,
      },
    ];
  }, [footerOwnsInset, footerStyle]);

  // A relative footer is laid out below the content, so it's pushed off-screen
  // at the peek detent and contributes no height.
  const peekHeight =
    (header ? headerHeight : 0) +
      (footer && absoluteFooter ? footerHeight : 0) +
      peekContentHeight || DEFAULT_PEEK_HEIGHT;

  const [measuredContentHeight, setMeasuredContentHeight] = useState(0);
  const naturalHeightRef = useRef(0);
  const insetBehavior = scrollableOptions?.contentInsetAdjustment ?? 'automatic';
  const footerInsetAdjustment =
    Boolean(footer) &&
    absoluteFooter &&
    (insetBehavior === 'automatic' || insetBehavior === 'footer');
  const measureContent = validDetents.includes('auto') || isFormSheet;

  useLayoutEffect(() => {
    const layoutEl = sizedLayoutRef.current;
    if (!isOpen || !drawerContent || !layoutEl?.isConnected) return undefined;

    setHeaderHeight(getDOMElement(headerElRef.current)?.offsetHeight ?? 0);
    setFooterHeight(getDOMElement(footerElRef.current)?.offsetHeight ?? 0);
    measurePeek();

    const observer = observeSheetLayout({
      drawer: drawerContent,
      layout: layoutEl,
      getContent: () => getDOMElement(contentRef.current),
      getHeader: () => getDOMElement(headerElRef.current),
      getFooter: () => getDOMElement(footerElRef.current),
      getScrollable: () => getScrollableElement(scrollableRef?.current),
      absoluteHeader,
      absoluteFooter,
      footerInsetAdjustment,
      measureContent,
      onHeightChange: (height) => {
        naturalHeightRef.current = height;
        setMeasuredContentHeight(height);
      },
    });

    return () => observer.disconnect();
  }, [
    isOpen,
    drawerContent,
    measurePeek,
    absoluteHeader,
    absoluteFooter,
    footerInsetAdjustment,
    measureContent,
    scrollableRef,
  ]);

  // Re-reveal the focused field once the sheet settles above the keyboard
  useEffect(() => {
    const drawer = drawerContentRef.current;
    if (!keyboardViewport || !drawer) return undefined;
    let canceled = false;
    // Flush styles so this commit's snap transition shows up in getAnimations()
    // eslint-disable-next-line no-void
    void drawer.offsetHeight;
    Promise.allSettled(drawer.getAnimations().map((a) => a.finished)).then(() => {
      if (!canceled) revealFocusedElement(drawer);
    });
    return () => {
      canceled = true;
    };
  }, [keyboardViewport]);

  // Below the last detent a vertical touch pan moves the sheet, not the
  // content — `[data-vaul-scroll-locked]` disables vertical touch panning on
  // the scroll container and everything inside it (see vaul/style.css).
  const isScrollLocked =
    validDetents.length > 0 && activeSnapPoint !== validDetents[validDetents.length - 1];

  const effectiveMaxContentHeight = useMemo<number | undefined>(() => {
    if (maxContentHeight !== undefined) return maxContentHeight;
    if (!isFormSheet) return undefined;
    const min = windowHeight * DEFAULT_FORM_SHEET_HEIGHT_RATIO;
    const max = Math.max(min, windowHeight - 2 * detachedOffset);
    if (measuredContentHeight <= 0) return min;
    return Math.max(min, Math.min(measuredContentHeight, max));
  }, [maxContentHeight, isFormSheet, windowHeight, detachedOffset, measuredContentHeight]);

  // Center the form sheet using the actual visible drawer height. Vaul
  // auto-sizes to content (capped by `maxContentHeight`), so when content is
  // shorter than `effectiveMaxContentHeight`'s min-clamped floor, using that
  // for the offset would push a small sheet below the viewport center.
  const effectiveDetachedOffset = useMemo(() => {
    if (!isFormSheet) return detachedOffset;
    const max = Math.max(0, windowHeight - 2 * detachedOffset);
    const visibleHeight =
      measuredContentHeight > 0
        ? Math.min(measuredContentHeight, max)
        : (effectiveMaxContentHeight ?? 0);
    return Math.max(0, (windowHeight - visibleHeight) / 2);
  }, [isFormSheet, windowHeight, detachedOffset, measuredContentHeight, effectiveMaxContentHeight]);

  // Present/dismiss events. The sheet settles via a CSS `transform` transition
  // on either the drawer (snap-points on autopresent) or the wrapper (whole-
  // card slide on reopen/dismiss). `Animation.finished` from the Web Animations
  // API tracks whichever is actually running — reflects what the browser is
  // doing, doesn't miss when no transition runs (same-value change), and
  // handles interruptions correctly (a drag/resnap mid-present resolves only
  // once all transform animations drain).
  const onWillPresentRef = useRef(onWillPresent);
  const onDidPresentRef = useRef(onDidPresent);
  const onWillDismissRef = useRef(onWillDismiss);
  const onDidDismissRef = useRef(onDidDismiss);
  const onDetentChangeRef = useRef(onDetentChange);
  const onDragBeginRef = useRef(onDragBegin);
  const onDragChangeRef = useRef(onDragChange);
  const onDragEndRef = useRef(onDragEnd);
  const onPositionChangeRef = useRef(onPositionChange);
  const activeSnapPointRef = useRef(activeSnapPoint);
  useEffect(() => {
    onWillPresentRef.current = onWillPresent;
    onDidPresentRef.current = onDidPresent;
    onWillDismissRef.current = onWillDismiss;
    onDidDismissRef.current = onDidDismiss;
    onDetentChangeRef.current = onDetentChange;
    onDragBeginRef.current = onDragBegin;
    onDragChangeRef.current = onDragChange;
    onDragEndRef.current = onDragEnd;
    onPositionChangeRef.current = onPositionChange;
    activeSnapPointRef.current = activeSnapPoint;
    committedPresentRequestRef.current = presentRequest;
  });

  // Detent geometry — target top-Y (`positions`) and height ratio (`values`)
  // per detent. Mirrors vaul's snap-offset math exactly (same effective
  // height, ceiling, and 'auto'/'peek' resolution) so computed targets match
  // where the drawer actually settles. Numeric detent d → top-Y =
  // (1 - d) * effectiveH. 'auto' and 'peek' are measured live from the DOM
  // (see below). Inputs live in a render-synced ref so the compute callbacks
  // stay referentially stable for the event effects.
  const geometryInputsRef = useRef({
    effectiveDetached,
    effectiveDetachedOffset,
    effectiveMaxContentHeight,
    peekHeight,
    peekContentHeight,
    keyboardViewport,
  });
  geometryInputsRef.current = {
    effectiveDetached,
    effectiveDetachedOffset,
    effectiveMaxContentHeight,
    peekHeight,
    peekContentHeight,
    keyboardViewport,
  };

  const computeDetentGeometry = useCallback(() => {
    const inputs = geometryInputsRef.current;
    const windowH = inputs.keyboardViewport?.height ?? window.innerHeight;
    const bottomGap = inputs.effectiveDetached ? inputs.effectiveDetachedOffset : 0;
    const effectiveH = windowH - bottomGap;
    // Above a keyboard, fractions keep their full-height size (see vaul).
    const fractionH = inputs.keyboardViewport
      ? inputs.keyboardViewport.layoutHeight - bottomGap
      : effectiveH;
    // Matches vaul's height ceiling: min(effectiveH, maxContentHeight).
    const ceiling =
      inputs.effectiveMaxContentHeight !== undefined
        ? Math.min(effectiveH, inputs.effectiveMaxContentHeight)
        : effectiveH;
    // Reuse the intrinsic measurement during position events so animation
    // frames don't clone the content tree again.
    const measuredHeight = naturalHeightRef.current;
    const autoHeight = Math.min(measuredHeight > 0 ? measuredHeight : effectiveH / 2, ceiling);

    // 'peek' is measured live from the DOM (offsetHeight is layout-based, so
    // in-flight transforms don't skew it): the state-driven `peekHeight` prop
    // comes from RN-web onLayout, which dispatches a frame after mount — too
    // late for the first willPresent on autopresent. Ref callbacks can't
    // measure either: they fire while the portal subtree is still detached.
    // Geometry only runs while the drawer is mounted, so the elements are
    // measurable here; fall back to the state value when they're absent.
    const headerEl = getDOMElement(headerElRef.current);
    // A relative footer is pushed off-screen at the peek detent — excluded
    const footerEl = absoluteFooterRef.current ? getDOMElement(footerElRef.current) : null;
    const peekEl = getDOMElement(peekElRef.current);
    const contentEl = getDOMElement(contentRef.current);
    const livePeekContentHeight =
      peekEl && contentEl ? measurePeekContentHeight(peekEl, contentEl) : inputs.peekContentHeight;
    const livePeekHeight =
      headerEl || footerEl || peekEl
        ? (headerEl?.offsetHeight ?? 0) + (footerEl?.offsetHeight ?? 0) + livePeekContentHeight ||
          DEFAULT_PEEK_HEIGHT
        : inputs.peekHeight;

    const positions: number[] = [];
    const values: number[] = [];
    for (const d of validDetentsRef.current) {
      const h =
        typeof d === 'number'
          ? Math.min(d * fractionH, ceiling)
          : d === 'peek'
            ? Math.min(livePeekHeight, ceiling)
            : autoHeight;
      positions.push(roundSnapPointOffset(effectiveH - h, 'bottom'));
      values.push(effectiveH > 0 ? h / effectiveH : 0);
    }
    return { windowH, effectiveH, ceiling, positions, values };
  }, []);

  // Detent info for lifecycle events. Position/detent come from the active
  // detent's target geometry — not the live DOM rect — so willPresent (drawer
  // not mounted yet), detentChange (animation just started), and didPresent
  // all emit the settled detent position, matching iOS/Android. Drag events
  // pass `live: true` to report the in-flight rect position instead, also
  // matching native.
  const computeDetentInfo = useCallback(
    (live = false): DetentInfoEventPayload => {
      const snap = activeSnapPointRef.current;
      const index = snap != null ? validDetentsRef.current.indexOf(snap) : -1;
      const { windowH, positions, values } = computeDetentGeometry();
      const target = index >= 0 ? positions[index] : undefined;
      const position = live
        ? (drawerContentRef.current?.getBoundingClientRect().top ?? target ?? windowH)
        : (target ?? windowH);
      return { index, position, detent: index >= 0 ? (values[index] ?? 0) : 0 };
    },
    [computeDetentGeometry]
  );

  // Mirror Android: interpolate fractional index and detent from the drawer's
  // top-Y so continuous position updates (drag, animation) carry smooth values
  // between detent boundaries.
  const interpolateFromPosition = useCallback(
    (position: number): { index: number; detent: number } => {
      const { windowH, positions, values } = computeDetentGeometry();
      const count = positions.length;
      if (count === 0) return { index: -1, detent: 0 };

      // Absorb subpixel drift from getBoundingClientRect so at-rest positions
      // don't sneak into the below-first branch and emit near-zero negatives
      // like `-1e-8` (which render as "-1" via JS scientific-notation toString).
      const epsilon = 0.5;
      const firstPos = positions[0]!;
      const lastPos = positions[count - 1]!;

      if (position > firstPos + epsilon) {
        // Two ranges: index spans the full animation (windowH of wrapper
        // travel) so it's smooth for driving dependent animations end-to-end;
        // detent tracks the sheet's visible-height ratio (windowH - firstPos)
        // so its 0–values[0] fade has fine resolution while the sheet is still
        // in view. Both clamp to keep outputs in [-1, 0].
        const indexRaw = (position - firstPos) / windowH;
        const detentRaw = (position - firstPos) / Math.max(1, windowH - firstPos);
        const indexProgress = Math.max(0, Math.min(1, indexRaw));
        const detentProgress = Math.max(0, Math.min(1, detentRaw));
        return {
          index: -indexProgress,
          detent: Math.max(0, values[0]! * (1 - detentProgress)),
        };
      }

      if (count === 1) return { index: 0, detent: values[0]! };

      // Clamp into the segment range so subpixel drift at the boundaries
      // resolves cleanly to the nearest segment edge (index 0 or count-1).
      const clamped = Math.max(lastPos, Math.min(firstPos, position));

      for (let i = 0; i < count - 1; i++) {
        const pos = positions[i]!;
        const nextPos = positions[i + 1]!;
        if (clamped >= nextPos && clamped <= pos) {
          const range = pos - nextPos;
          const progress = range > 0 ? (pos - clamped) / range : 0;
          const clampedProgress = Math.max(0, Math.min(1, progress));
          return {
            index: i + clampedProgress,
            detent: values[i]! + clampedProgress * (values[i + 1]! - values[i]!),
          };
        }
      }

      return { index: count - 1, detent: values[count - 1]! };
    },
    [computeDetentGeometry]
  );

  const sizedLayoutRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);

  const handlePositionChange = useCallback(
    (position: number) => {
      const { index, detent } = interpolateFromPosition(position);
      if (isOpenRef.current && !isPresentingRef.current) {
        const { effectiveH, positions } = computeDetentGeometry();
        setDisplayedBackgroundIndex((current) =>
          getDetentBackgroundIndex(
            effectiveH - position,
            positions.map((top) => effectiveH - top),
            current
          )
        );
      }
      onPositionChangeRef.current?.({
        nativeEvent: { index, position, detent, realtime: true },
      } as PositionChangeEvent);
    },
    [interpolateFromPosition, computeDetentGeometry]
  );

  // Fire onMount once after first render. React-mount is the earliest point
  // the component is ready for imperative calls, matching the native
  // "ready for present" contract. Declared before the present/dismiss effect
  // so it fires first during autopresent (onMount → onWillPresent).
  const onMountRef = useRef(onMount);
  useEffect(() => {
    onMountRef.current = onMount;
  });
  useEffect(() => {
    onMountRef.current?.({ nativeEvent: null } as MountEvent);
  }, []);

  // Start at `false` so a mount with `isOpen=true` (autopresent via
  // `initialDetentIndex`) is detected as a false→true transition and fires
  // `onWillPresent`.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (isOpen === wasOpen) return undefined;

    const present = isOpen;
    if (!present) {
      // Mirror native: dismissing a sheet takes every sheet stacked above it
      // (iOS dismisses from the presenter; Android runs dismissStack first).
      dismissDescendantsRef.current();
      // Mirror native's lazy-mount cancel: dismissed before willPresent, no events
      if (!didEmitWillPresentRef.current) {
        setIsServerRendered(false);
        return undefined;
      }
      didEmitWillPresentRef.current = false;
      // Pair willBlur with willDismiss on dismiss — mirrors native iOS
      // emitWillDismissEvents (blur fires before dismiss). willPresent is
      // deferred to `start()` below (needs the mounted drawer's geometry).
      onWillBlurRef.current?.({ nativeEvent: null } as WillBlurEvent);
      onWillDismissRef.current?.({ nativeEvent: null } as WillDismissEvent);
    }

    const fireDone = () => {
      if (present) {
        isPresentingRef.current = false;
        // A dismiss may already be underway (it lands on the next commit)
        if (phaseRef.current === 'presenting') phaseRef.current = 'presented';
        onDidPresentRef.current?.({ nativeEvent: computeDetentInfo() } as DidPresentEvent);
        onDidFocusRef.current?.({ nativeEvent: null } as DidFocusEvent);
        settle(resolvePresentRef);
      } else {
        phaseRef.current = 'dismissed';
        setIsServerRendered(false);
        onDidBlurRef.current?.({ nativeEvent: null } as DidBlurEvent);
        onDidDismissRef.current?.({ nativeEvent: null } as DidDismissEvent);
        settle(resolveDismissRef);
      }
    };

    let canceled = false;
    let rafId = 0;

    const start = () => {
      if (canceled) return;
      const drawer = drawerContentRef.current;
      // Drawer hasn't mounted yet (Radix Presence defers the portal mount
      // past the first effect pass), or its subtree isn't attached to the
      // document yet (autopresent commits the portal before the app tree
      // attaches, so nothing is measurable). Poll until it's live.
      // Also poll while a dismiss before willPresent has canceled the present
      // but its close hasn't committed: the commit cleans this up, or a
      // present() batched with the close reuses this cycle once its detent commits.
      if (
        !drawer ||
        !drawer.isConnected ||
        (present &&
          (phaseRef.current !== 'presenting' ||
            committedPresentRequestRef.current !== presentRequestRef.current))
      ) {
        rafId = window.requestAnimationFrame(start);
        return;
      }
      if (present) {
        // Emit will-events only once the drawer is mounted and attached —
        // detent geometry ('auto' height, 'peek', form-sheet sizing) is
        // measurable from the DOM here; a synchronous emission would use the
        // pre-measure fallbacks on first present. Pairing willFocus with
        // willPresent mirrors native iOS where viewWillAppear dispatches
        // both; the descendant-stack focus effect handles subsequent
        // transitions.
        didEmitWillPresentRef.current = true;
        onWillPresentRef.current?.({ nativeEvent: computeDetentInfo() } as WillPresentEvent);
        onWillFocusRef.current?.({ nativeEvent: null } as WillFocusEvent);
      }
      const wrapper = drawer.closest<HTMLElement>('[data-vaul-detached-wrapper]') ?? null;
      const targets = wrapper ? [drawer, wrapper] : [drawer];

      const waitForSettle = (): void => {
        if (canceled) return;
        // Force style recalc so transitions queued by vaul's effects this
        // commit are registered in `getAnimations()`. RAF callbacks run BEFORE
        // the frame's style recalc, and ignoring this returns a stale empty
        // list — we'd fire `did` immediately with nothing queued.

        drawer.offsetHeight;
        const pending = targets.flatMap((el) =>
          el.getAnimations().filter((a) => a.playState !== 'finished')
        );
        if (pending.length === 0) {
          fireDone();
          return;
        }
        // allSettled: resolve even when a transition is canceled (drag /
        // resnap), then re-check — a replacement transition may have started.
        Promise.allSettled(pending.map((a) => a.finished)).then(() => {
          if (!canceled) waitForSettle();
        });
      };

      waitForSettle();
    };

    rafId = window.requestAnimationFrame(start);

    return () => {
      canceled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, computeDetentInfo]);

  // Fire onDetentChange only while open→open, whenever the detent or its index
  // changes — including detents added or removed around the active one.
  // Present/dismiss have their own events and carry detent info via
  // onDidPresent, so we skip those edges.
  const activeDetentIndex = activeSnapPoint != null ? validDetents.indexOf(activeSnapPoint) : -1;
  const detentChangeStateRef = useRef({
    isOpen,
    activeSnapPoint,
    activeDetentIndex,
    presentRequest,
  });
  useEffect(() => {
    // A removed active detent reads -1 until its fallback lands
    if (isOpen && activeDetentIndex < 0) return;
    const prev = detentChangeStateRef.current;
    detentChangeStateRef.current = { isOpen, activeSnapPoint, activeDetentIndex, presentRequest };
    // A present() batched with a canceled present's close keeps the sheet open,
    // but its detent belongs to the new presentation, not a resize
    if (!prev.isOpen || !isOpen || prev.presentRequest !== presentRequest) return;
    if (prev.activeSnapPoint === activeSnapPoint && prev.activeDetentIndex === activeDetentIndex) {
      return;
    }
    onDetentChangeRef.current?.({ nativeEvent: computeDetentInfo() } as DetentChangeEvent);
  }, [isOpen, activeSnapPoint, activeDetentIndex, presentRequest, computeDetentInfo]);

  // Vaul's `onDrag` fires once per pointermove while dragging; the first tick
  // after an idle gap marks the drag boundary, so track it via a ref.
  const handleDrag = useCallback(() => {
    if (!isDraggingRef.current) {
      isDraggingRef.current = true;
      onDragBeginRef.current?.({ nativeEvent: computeDetentInfo(true) } as DragBeginEvent);
    }
    onDragChangeRef.current?.({ nativeEvent: computeDetentInfo(true) } as DragChangeEvent);
  }, [computeDetentInfo]);
  const handleRelease = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    onDragEndRef.current?.({ nativeEvent: computeDetentInfo(true) } as DragEndEvent);
  }, [computeDetentInfo]);

  const { isNested, dismissAbove, descendants, getAbove } = useSheetStack(
    handleRef,
    drawerContentRef,
    isOpen,
    isFormSheet
  );
  dismissAboveRef.current = dismissAbove;
  const getSheetsAbove = useCallback(
    () => getAbove().map((entry) => entry.nodeRef.current),
    [getAbove]
  );
  // Captured per render: by the time the dismiss effect runs, this sheet has
  // already been popped from the stack, so `dismissAbove` can't find it.
  dismissDescendantsRef.current = () => {
    for (let i = descendants.length - 1; i >= 0; i--) {
      descendants[i]!.ref.current?.dismissQuietly();
    }
  };

  // Mirror Android: translate this sheet down to match the deepest descendant's
  // top so the whole stack visually aligns. Cascades because every ancestor
  // re-runs whenever the stack (and thus its descendants) changes.
  const wasCascadedRef = useRef(false);
  useEffect(() => {
    const parent = drawerContentRef.current;
    if (!parent) return;
    // Skip while dismissing: this sheet's stack pop changes `descendants`,
    // which would re-fire the effect and write `wrapper.style.transition =
    // 'clip-path …'`, clobbering vaul's just-written `'transform …'` for the
    // dismiss animation. Vaul fully owns this sheet's transitions on the way
    // out — nothing to align with anymore.
    if (!isOpen) return;
    const parentWrapper = parent.closest<HTMLElement>('[data-vaul-detached-wrapper]');

    const transition = `transform ${TRANSITIONS.DURATION}s cubic-bezier(${TRANSITIONS.EASE.join(',')}), --snap-point-height ${TRANSITIONS.DURATION}s cubic-bezier(${TRANSITIONS.EASE.join(',')})`;
    const wrapperTransition = `clip-path ${TRANSITIONS.DURATION}s cubic-bezier(${TRANSITIONS.EASE.join(',')})`;
    const CLIP_NONE = 'inset(0px round 0px)';

    // Animate clip-path on the wrapper. Dedupes via DOM read so repeat ticks
    // (mutation observer) skip identical writes. Seeds CLIP_NONE before the
    // first inset() so the browser interpolates between two inset() shapes —
    // `none → inset()` interpolates inconsistently.
    const setClip = (next: string) => {
      if (!parentWrapper) return;
      const current = parentWrapper.style.clipPath;
      if (current === next) return;
      if (next === CLIP_NONE && !current) return;
      if (!current) {
        parentWrapper.style.transition = '';
        parentWrapper.style.clipPath = CLIP_NONE;
        // eslint-disable-next-line no-void
        void parentWrapper.offsetHeight;
      }
      parentWrapper.style.transition = wrapperTransition;
      parentWrapper.style.clipPath = next;
    };

    if (descendants.length === 0) {
      if (!wasCascadedRef.current) return;
      wasCascadedRef.current = false;
      parent.style.transition = transition;
      parent.style.transform = '';
      setClip(CLIP_NONE);
      return;
    }
    wasCascadedRef.current = true;

    // Track the immediate child's *actual* top: its cascade transform when it
    // was itself pushed behind a grandchild, else its own snap point. Mirrors
    // Android's addTranslation propagating extra translation up the stack —
    // a grandchild opening pushes this sheet only as far as our child moved.
    const readTranslateY = (el: HTMLElement) => {
      const match = el.style.transform.match(/translate3d\([^,]*,\s*(-?\d*\.?\d+)px/);
      return match ? Number.parseFloat(match[1]!) : null;
    };
    const computeTargetY = () => {
      const parentSnap =
        Number.parseFloat(parent.style.getPropertyValue('--snap-point-height')) || 0;
      const node = descendants[0]?.nodeRef.current;
      if (!node) return parentSnap;
      const childTop =
        readTranslateY(node) ??
        (Number.parseFloat(node.style.getPropertyValue('--snap-point-height')) || 0);
      return Math.max(parentSnap, childTop);
    };

    // When a form-sheet parent has a form-sheet descendant, clip the parent to
    // the child card's viewport box so it doesn't peek above/around. Only
    // applies when this sheet is itself form — a page parent should remain
    // visible behind/around a floating form child. Geometry comes from the
    // child's inline styles (not getBoundingClientRect) to read the at-rest
    // box, unskewed by vaul's slide-in.
    const applyFormClip = () => {
      const form = isFormSheet ? descendants.find((d) => d.isFormSheetRef.current) : undefined;
      if (!form) {
        setClip(CLIP_NONE);
        return;
      }
      const childDrawer = form.nodeRef.current;
      const childWrapper = childDrawer?.closest<HTMLElement>('[data-vaul-detached-wrapper]');
      if (!parentWrapper || !childDrawer || !childWrapper) return;
      const snapY =
        Number.parseFloat(childDrawer.style.getPropertyValue('--snap-point-height')) || 0;
      const childBottomGap = Number.parseFloat(childWrapper.style.bottom) || 0;
      const childMaxW = Number.parseFloat(childWrapper.style.maxWidth) || window.innerWidth;
      const formLeft = (window.innerWidth - childMaxW) / 2;
      const formRight = (window.innerWidth + childMaxW) / 2;
      const formBottom = window.innerHeight - childBottomGap;
      const rect = parentWrapper.getBoundingClientRect();
      const top = Math.max(0, snapY - rect.top);
      const left = Math.max(0, formLeft - rect.left);
      const right = Math.max(0, rect.right - formRight);
      const bottom = Math.max(0, rect.bottom - formBottom);
      const radius = cornerRadius ?? DEFAULT_CORNER_RADIUS;
      setClip(`inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`);
    };

    const apply = () => {
      applyFormClip();
      // Mirror iPad/Android (`isExpanded`): a parent at full height (detent 1)
      // stays put and the child simply overlays it. Full height is the sheet's
      // own ceiling — the viewport for a page sheet, the capped content-fit
      // height for a form sheet — so compare against where detent 1 lands.
      const parentSnap =
        Number.parseFloat(parent.style.getPropertyValue('--snap-point-height')) || 0;
      const { effectiveH, ceiling } = computeDetentGeometry();
      if (parentSnap <= effectiveH - ceiling + 0.5) {
        parent.style.transition = transition;
        parent.style.transform = '';
        return;
      }
      // Mirror Android: stay put while the child is being dragged (its live
      // transform would drag us along during drag-to-dismiss). The release
      // snap rewrites the child's style and re-applies.
      if (descendants[0]?.nodeRef.current?.classList.contains(DRAG_CLASS)) return;
      const targetY = computeTargetY();
      const currentY = readTranslateY(parent) ?? 0;
      if (Math.abs(currentY - targetY) < 0.5) return;
      parent.style.transition = transition;
      parent.style.transform = `translate3d(0, ${targetY}px, 0)`;
    };

    const raf = requestAnimationFrame(apply);
    // Vaul re-runs snapToPoint on window resize (e.g., mobile keyboard open)
    // which clobbers the cascade transform. Re-apply whenever the parent's
    // inline style changes.
    const observer = new MutationObserver(apply);
    observer.observe(parent, { attributes: true, attributeFilter: ['style'] });
    // The child's own cascade lands in a later frame — follow it when it moves.
    const childNode = descendants[0]?.nodeRef.current;
    if (childNode) observer.observe(childNode, { attributes: true, attributeFilter: ['style'] });

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [descendants, activeSnapPoint, cornerRadius, isFormSheet, isOpen, computeDetentGeometry]);

  // Focus/blur events fire when a descendant sheet appears on top of this one
  // (blur) or when all descendants are dismissed (focus). will-events fire
  // synchronously at the transition boundary; did-events fire once the cascade
  // transform drains. Intermediate count changes (1↔2) don't re-fire — this
  // sheet stays blurred throughout.
  const onWillBlurRef = useRef(onWillBlur);
  const onDidBlurRef = useRef(onDidBlur);
  const onWillFocusRef = useRef(onWillFocus);
  const onDidFocusRef = useRef(onDidFocus);
  const onDismissAttemptRef = useRef(onDismissAttempt);
  useEffect(() => {
    onWillBlurRef.current = onWillBlur;
    onDidBlurRef.current = onDidBlur;
    onWillFocusRef.current = onWillFocus;
    onDidFocusRef.current = onDidFocus;
    onDismissAttemptRef.current = onDismissAttempt;
  });
  const handleDismissAttempt = useCallback(() => {
    onDismissAttemptRef.current?.({ nativeEvent: null } as DismissAttemptEvent);
  }, []);

  const prevDescendantCountRef = useRef(0);
  useEffect(() => {
    const prevCount = prevDescendantCountRef.current;
    const count = descendants.length;
    prevDescendantCountRef.current = count;
    if (!isOpen) return;
    const gained = count > 0 && prevCount === 0;
    const lost = count === 0 && prevCount > 0;
    if (!gained && !lost) return;

    if (gained) {
      onWillBlurRef.current?.({ nativeEvent: null } as WillBlurEvent);
    } else {
      onWillFocusRef.current?.({ nativeEvent: null } as WillFocusEvent);
    }

    const drawer = drawerContentRef.current;
    if (!drawer) return;

    let canceled = false;
    const fireDone = () => {
      if (canceled) return;
      if (gained) onDidBlurRef.current?.({ nativeEvent: null } as DidBlurEvent);
      else onDidFocusRef.current?.({ nativeEvent: null } as DidFocusEvent);
    };
    const rafId = window.requestAnimationFrame(() => {
      if (canceled) return;
      // Force style recalc so the cascade effect's queued transform registers.

      drawer.offsetHeight;
      const pending = drawer.getAnimations().filter((a) => a.playState !== 'finished');
      if (pending.length === 0) {
        fireDone();
        return;
      }
      Promise.allSettled(pending.map((a) => a.finished)).then(() => {
        if (!canceled) fireDone();
      });
    });

    return () => {
      canceled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, descendants.length]);

  const effectiveCornerRadius = cornerRadius ?? DEFAULT_CORNER_RADIUS;

  // Shadow cast upward from the sheet's top edge toward the background. Matches
  // Android's `elevation` semantics roughly — the sheet "lifts" off whatever is
  // behind it. Scales linearly so higher elevation reads as more separation.
  // Applied to the vaul wrapper (not the drawer) as `filter: drop-shadow`: the
  // wrapper clips the drawer (overflow: hidden + contain: paint), which would
  // cut off `box-shadow` on the drawer at the wrapper edges — visible in
  // detached mode (bottom blur clipped in the floating gap) and when the
  // wrapper is narrowed by maxWidth/anchor margins (lateral blur clipped at
  // wrapper edges). drop-shadow on the wrapper follows the post-clip silhouette
  // and isn't clipped by the wrapper itself.
  const dropShadow =
    elevation > 0
      ? `drop-shadow(0 ${-elevation}px ${elevation * 3}px rgba(0, 0, 0, 0.15))`
      : undefined;

  const backgroundLayerStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    backgroundColor: backgroundColor as string,
    transition: isPresentingRef.current ? 'none' : 'background-color 200ms',
  };

  // Vaul fades the overlay through its opacity, so the dim opacity goes into the color
  const resolvedOverlayStyle = useMemo<React.CSSProperties>(() => {
    const opacity = Math.min(1, Math.max(0, dimOpacity ?? DEFAULT_DIM_OPACITY));
    if (dimBlur) {
      const blurStyle = getDimBlurStyle(dimBlur, opacity, colorScheme === 'dark');
      if (colorScheme !== undefined) return { ...overlayStyle, ...blurStyle };
      // Until hydrated, the system's color scheme picks the tint, like the default colors in
      // `serverRenderingCss`
      const darkTint = getDimBlurStyle(dimBlur, opacity, true).backgroundColor;
      return {
        ...overlayStyle,
        ...blurStyle,
        colorScheme: 'light dark',
        backgroundColor: `light-dark(${blurStyle.backgroundColor}, ${darkTint})`,
      };
    }
    if (dimColor == null && dimOpacity == null) return overlayStyle;
    return {
      ...overlayStyle,
      backgroundColor: `color-mix(in srgb, ${String(dimColor ?? 'black')} ${opacity * 100}%, transparent)`,
    };
  }, [dimColor, dimOpacity, dimBlur, colorScheme]);

  const mergedContentStyle = useMemo<React.CSSProperties>(
    () => ({
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      display: 'flex',
      flexDirection: 'column',
      borderTopLeftRadius: effectiveCornerRadius,
      borderTopRightRadius: effectiveCornerRadius,
      // Clip children to the rounded top so headers/content with their own
      // background don't bleed past the corners. `clip` (not `hidden`): a
      // hidden box is still a scroll container, so browser focus-reveal (e.g.
      // tapping a button near the sheet bottom) can scroll-offset the drawer —
      // shifting content and blocking vaul's shouldDrag walk (scrollTop > 0).
      overflow: 'clip',
      // Lift content above iOS home indicator / bottom safe area when enabled.
      // A relative footer owns the inset instead (see resolvedFooterStyle); an
      // absolute footer floats over the content, so the content keeps its lift.
      // A plugged scrollable keeps the lift too (contentInsetAdjustment
      // 'automatic' | 'safe-area') — 'footer' | 'never' scroll edge-to-edge
      // behind the indicator with user-applied content padding.
      paddingBottom:
        insetAdjustment === 'automatic' &&
        !(footerOwnsInset && !absoluteFooter) &&
        (!scrollableRef || insetBehavior === 'automatic' || insetBehavior === 'safe-area')
          ? 'env(safe-area-inset-bottom, 0px)'
          : 0,
    }),
    [
      effectiveCornerRadius,
      insetAdjustment,
      footerOwnsInset,
      absoluteFooter,
      scrollableRef,
      insetBehavior,
    ]
  );

  const defaultGrabberColor =
    colorScheme === undefined
      ? `var(${DEFAULT_GRABBER_COLOR_VARIABLE})`
      : colorScheme === 'dark'
        ? DEFAULT_GRABBER_COLOR_DARK
        : DEFAULT_GRABBER_COLOR_LIGHT;

  const grabberHeight = grabberOptions?.height ?? DEFAULT_GRABBER_HEIGHT;

  // Footer is rendered inside the wrapper via `detachedSiblings`, so it
  // follows the wrapper on dismiss and drag-overshoot. Positioning is
  // relative to the wrapper (contain: paint creates the containing block).
  const footerFloatStyle = useMemo<React.CSSProperties>(
    () => ({
      position: 'fixed',
      left: 0,
      right: 0,
      bottom: 0,
      // Wrapper has `pointer-events: none` to let clicks fall through; the
      // footer must opt back in.
      pointerEvents: 'auto',
    }),
    []
  );

  // Form-sheet style (presentation='form'): centered floating card with a
  // default width and a height fit to content. We reuse the existing detached
  // mechanic so drag/snap math stays correct — the wrapper is bottom-attached
  // with a computed offset (`effectiveDetachedOffset`, declared above) that
  // centers it vertically. `presentation` is absolute: when 'form',
  // `maxContentWidth` is ignored and the card uses DEFAULT_FORM_SHEET_WIDTH.

  // The wrapper holds all horizontal sizing/anchoring so its rounded-bottom
  // clip (when detached) aligns with the drawer's horizontal bounds on
  // desktop — otherwise its corners sit at the far viewport edges.
  // - presentation='form' → DEFAULT_FORM_SHEET_WIDTH on tablet/landscape;
  //   `maxContentWidth` is ignored ('form' is absolute).
  // - presentation='page' → `maxContentWidth` (any viewport) or
  //   DEFAULT_MAX_WIDTH (tablet/landscape readability cap).
  // Detached without a width constraint applies placementOffset on both edges so
  // the floating card breathes from the viewport sides.
  const wrapperStyle = useMemo<React.CSSProperties | undefined>(() => {
    const getWrapperStyle = (isWide: boolean) => {
      const isWideFormSheet = isWide && presentation === 'form';
      // Mobile portrait ignores width sizing entirely (matches iOS/Android:
      // both apply `maxContentWidth` only when not on a portrait phone).
      // `detached` + `detachedOffset` are still respected via the wrapper.
      const maxWidth = isWide
        ? presentation === 'form'
          ? DEFAULT_FORM_SHEET_WIDTH
          : (maxContentWidth ?? DEFAULT_MAX_WIDTH)
        : undefined;

      const needsMargins = maxWidth != null || isWideFormSheet || detached;
      if (!needsMargins && !dropShadow) return undefined;

      const next: React.CSSProperties = {};
      if (dropShadow) next.filter = dropShadow;
      if (!needsMargins) return next;

      let marginInlineStart: number | string;
      let marginInlineEnd: number | string;
      if (isWideFormSheet) {
        marginInlineStart = 'auto';
        marginInlineEnd = 'auto';
      } else if (maxWidth == null) {
        marginInlineStart = placementOffset;
        marginInlineEnd = placementOffset;
      } else {
        marginInlineStart = placement === 'leading' ? placementOffset : 'auto';
        marginInlineEnd = placement === 'trailing' ? placementOffset : 'auto';
      }

      if (maxWidth != null) next.maxWidth = maxWidth;
      next.marginInlineStart = marginInlineStart;
      next.marginInlineEnd = marginInlineEnd;
      return next;
    };

    if (isHydrated) return getWrapperStyle(isLandscapeOrTablet);

    // The window's size is unknown until hydrated: both sizings go in CSS variables, which
    // `serverRenderingCss` applies in the window they're for.
    const next: Record<string, unknown> = dropShadow ? { filter: dropShadow } : {};
    for (const [isWide, variables] of [
      [false, WRAPPER_VARIABLES],
      [true, WIDE_WRAPPER_VARIABLES],
    ] as const) {
      const sizing = getWrapperStyle(isWide) ?? {};
      for (const [key, variable] of Object.entries(variables)) {
        const value = sizing[key as keyof typeof variables];
        if (value != null) next[variable] = typeof value === 'number' ? `${value}px` : value;
      }
    }
    return next as React.CSSProperties;
  }, [
    isHydrated,
    isLandscapeOrTablet,
    maxContentWidth,
    presentation,
    placement,
    placementOffset,
    detached,
    dropShadow,
  ]);

  // Absolute-position the grabber so it overlays the content top-edge
  // instead of consuming flow height — mirrors native iOS/Android, where
  // the grabber sits in the rounded corner zone above the content and
  // doesn't push the header down or inflate the 'auto' detent measurement.
  const handleStyle = useMemo<React.CSSProperties>(
    () => ({
      position: 'absolute',
      top: grabberOptions?.topMargin ?? DEFAULT_GRABBER_TOP_MARGIN,
      left: '50%',
      transform: 'translateX(-50%)',
      height: grabberHeight,
      width: grabberOptions?.width ?? DEFAULT_GRABBER_WIDTH,
      borderRadius: grabberOptions?.cornerRadius ?? grabberHeight / 2,
      backgroundColor: (grabberOptions?.color ?? defaultGrabberColor) as string,
      opacity: 1,
      // Above absolute-positioned headers (which often use zIndex:1 to overlay
      // scroll content) so the grabber stays draggable — critical when
      // `handleOnly` mode means only the grabber can drag the sheet.
      zIndex: 2,
    }),
    [grabberOptions, grabberHeight, defaultGrabberColor]
  );

  return (
    <TrueSheetPeekContext.Provider value={peekContext}>
      <Drawer.Root
        open={isOpen}
        onOpenChange={handleOpenChange}
        onPositionChange={handlePositionChange}
        onDrag={handleDrag}
        onRelease={handleRelease}
        dismissible={dismissible}
        dismissThreshold={dismissThreshold}
        onDismissAttempt={handleDismissAttempt}
        draggable={draggable}
        repositionInputs={false}
        modal={dimmed}
        nested={isNested}
        detached={effectiveDetached}
        detachedOffset={effectiveDetachedOffset}
        detachedRadius={effectiveCornerRadius}
        maxContentHeight={effectiveMaxContentHeight}
        peekHeight={peekHeight}
        initialAnimated={shouldAutoPresent ? initialDetentAnimated && !isServerRendered : true}
        detachedWrapperStyle={wrapperStyle}
        contentHeight={measuredContentHeight}
        keyboardViewport={keyboardViewport}
        activeSnapPoint={activeSnapPoint}
        setActiveSnapPoint={handleSetActiveSnapPoint}
        {...snapPointsProps}
      >
        <SheetPortal container={portalContainer ?? undefined} getSheetsAbove={getSheetsAbove}>
          {!isHydrated && (
            <style href="true-sheet-server-rendering" precedence="default">
              {serverRenderingCss}
            </style>
          )}
          <Drawer.Overlay style={resolvedOverlayStyle} />
          <Drawer.Content
            ref={handleDrawerRef}
            style={mergedContentStyle}
            onPointerDownOutside={handlePointerDownOutside}
            detachedSiblings={
              footer && absoluteFooter ? (
                <div style={footerFloatStyle}>
                  <View ref={footerElRef} style={resolvedFooterStyle} onLayout={handleFooterLayout}>
                    {isValidElement(footer) ? footer : createElement(footer)}
                  </View>
                </div>
              ) : undefined
            }
          >
            <div aria-hidden style={backgroundLayerStyle} />
            <Drawer.Title style={visuallyHiddenStyle}>
              {accessibilityOptions?.paneTitle ?? 'Sheet'}
            </Drawer.Title>
            {grabber && <Drawer.Handle style={handleStyle} />}
            <div
              ref={sizedLayoutRef}
              style={sizedLayoutStyle}
              data-vaul-scroll-locked={isScrollLocked ? '' : undefined}
            >
              <TrueSheetBackground background={background} backgroundStyle={backgroundStyle} />
              {header && (
                <View ref={headerElRef} style={resolvedHeaderStyle} onLayout={handleHeaderLayout}>
                  {isValidElement(header) ? header : createElement(header)}
                </View>
              )}
              <View ref={contentRef} style={[contentStyle, style]} onLayout={handleContentLayout}>
                {children}
              </View>
              {footer && !absoluteFooter && (
                <View
                  ref={footerElRef}
                  style={[relativeFooterStyle, resolvedFooterStyle]}
                  onLayout={handleFooterLayout}
                >
                  {isValidElement(footer) ? footer : createElement(footer)}
                </View>
              )}
            </div>
          </Drawer.Content>
        </SheetPortal>
      </Drawer.Root>
    </TrueSheetPeekContext.Provider>
  );
});

type SheetPortalProps = {
  children?: React.ReactNode;
  container?: HTMLElement;
  // The drawers of the sheets stacked above (only ServerRenderedPortal places itself)
  getSheetsAbove: () => (HTMLDivElement | null)[];
};

// `moveBefore` keeps the moved nodes' state (focus, scroll) where supported
const moveLayer = (container: HTMLElement, layer: HTMLElement, before: Element | null) => {
  const parent = container as HTMLElement & {
    moveBefore?: (node: Node, child: Node | null) => void;
  };
  if (parent.moveBefore) {
    parent.moveBefore(layer, before);
    return;
  }
  const focused = document.activeElement;
  container.insertBefore(layer, before);
  if (focused instanceof HTMLElement && layer.contains(focused)) {
    focused.focus({ preventScroll: true });
  }
};

// Rendered in place on the server, where a portal renders nothing. Once hydrated, its layer moves
// to the portal container, where a portal renders, without remounting what it renders (input,
// state, effects): React keeps the layer's children in it, wherever it is. It's back in place
// before React removes it, once the sheet is dismissed (see isServerRendered). Without a
// provider's container, it stays in place.
const ServerRenderedPortal = ({ children, container, getSheetsAbove }: SheetPortalProps) => {
  const isHydrated = useIsHydrated();
  const placeholderRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const placeholder = placeholderRef.current!;
    const layer = layerRef.current!;
    return () => {
      if (layer.parentNode !== placeholder) placeholder.appendChild(layer);
    };
  }, []);

  // A passive effect: the provider attaches its container in a layout effect, after this one
  useEffect(() => {
    const layer = layerRef.current!;
    if (!isHydrated || !container?.isConnected || layer.parentNode === container) return;
    // Below the sheets stacked above it already in the container, such as a form sheet presented
    // from the start, which is portaled once hydrated
    let before: Element | null = null;
    for (const drawer of getSheetsAbove()) {
      let node: Element | null = drawer;
      while (node && node.parentElement !== container) node = node.parentElement;
      if (!node) continue;
      // A portaled sheet's dim is the container's child before its wrapper
      const overlay = node.previousElementSibling;
      before =
        node.hasAttribute('data-vaul-detached-wrapper') &&
        overlay?.hasAttribute('data-vaul-overlay')
          ? overlay
          : node;
      break;
    }
    moveLayer(container, layer, before);
  }, [isHydrated, container, getSheetsAbove]);

  return (
    <div ref={placeholderRef} style={layerStyle}>
      <div ref={layerRef} style={layerStyle}>
        {children}
      </div>
    </div>
  );
};

const layerStyle: React.CSSProperties = { display: 'contents' };

const NotHydrated: React.FC<SheetPortalProps> = () => null;

const WRAPPER_VARIABLES = {
  maxWidth: '--true-sheet-max-width',
  marginInlineStart: '--true-sheet-margin-inline-start',
  marginInlineEnd: '--true-sheet-margin-inline-end',
} as const;

const WIDE_WRAPPER_VARIABLES = {
  maxWidth: '--true-sheet-wide-max-width',
  marginInlineStart: '--true-sheet-wide-margin-inline-start',
  marginInlineEnd: '--true-sheet-wide-margin-inline-end',
} as const;

const getWrapperSizingRule = (
  variables: typeof WRAPPER_VARIABLES | typeof WIDE_WRAPPER_VARIABLES
) =>
  `[data-vaul-detached-wrapper] {
  max-width: var(${variables.maxWidth}, none);
  margin-inline-start: var(${variables.marginInlineStart}, 0);
  margin-inline-end: var(${variables.marginInlineEnd}, 0);
}`;

const SERVER_WINDOW = { width: 0, height: 0 };

const DEFAULT_BACKGROUND_VARIABLE = '--true-sheet-default-background';
const DEFAULT_GRABBER_COLOR_VARIABLE = '--true-sheet-default-grabber-color';

// Until hydrated: the wrapper's sizing (see wrapperStyle), the wide one for the same window as
// `isLandscapeOrTablet`, and the default colors of the color scheme. Without the wrapper's
// variables (once hydrated), it's the wrapper's default sizing.
const serverRenderingCss = `${getWrapperSizingRule(WRAPPER_VARIABLES)}
@media (min-width: 600px), (orientation: landscape) {
${getWrapperSizingRule(WIDE_WRAPPER_VARIABLES)}
}
:root {
  ${DEFAULT_BACKGROUND_VARIABLE}: ${COLOR_SURFACE_CONTAINER_LOW_LIGHT};
  ${DEFAULT_GRABBER_COLOR_VARIABLE}: ${DEFAULT_GRABBER_COLOR_LIGHT};
}
@media (prefers-color-scheme: dark) {
  :root {
    ${DEFAULT_BACKGROUND_VARIABLE}: ${COLOR_SURFACE_CONTAINER_LOW_DARK};
    ${DEFAULT_GRABBER_COLOR_VARIABLE}: ${DEFAULT_GRABBER_COLOR_DARK};
  }
}`;

const DEFAULT_DIM_OPACITY = 0.5;

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(0, 0, 0, 0.5)',
};

// Pinned to the sheet's bottom edge — takes up layout space below the content
const relativeFooterStyle = {
  marginTop: 'auto',
} as const;

// Floats over the content so it doesn't take up layout space
const absoluteHeaderStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  zIndex: 1,
} as const;

const SIZED_LAYOUT_HEIGHT = 'calc(100% - var(--snap-point-height, 0px))';

const sizedLayoutStyle: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: SIZED_LAYOUT_HEIGHT,
  display: 'flex',
  flexDirection: 'column',
  boxSizing: 'border-box',
  paddingBottom: 'inherit',
};

const contentStyle = { flexShrink: 1, minHeight: 0 } as const;

const visuallyHiddenStyle: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

type SheetPhase = 'dismissed' | 'presenting' | 'presented' | 'dismissing';

const settle = (resolveRef: RefObject<(() => void) | null>) => {
  const resolve = resolveRef.current;
  resolveRef.current = null;
  resolve?.();
};

// Same as native
const ALREADY_PRESENTED_WARNING =
  'TrueSheet: sheet is already presented. Use resize() to change detent.';
const ALREADY_DISMISSED_WARNING =
  'TrueSheet: sheet is already dismissed. No need to dismiss it again.';

const STATIC_METHOD_ERROR =
  'Static methods are not supported on web. Use the useTrueSheet() hook instead.';

export const TrueSheet = TrueSheetComponent as typeof TrueSheetComponent & TrueSheetStaticMethods;

const rejectStatic = async (): Promise<never> => {
  throw new Error(STATIC_METHOD_ERROR);
};

TrueSheet.present = rejectStatic;
TrueSheet.dismiss = rejectStatic;
TrueSheet.dismissStack = rejectStatic;
TrueSheet.resize = rejectStatic;
TrueSheet.dismissAll = rejectStatic;
