import {
  createContext,
  forwardRef,
  useContext,
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { Presence } from '@radix-ui/react-presence';
import type { DismissThreshold, SheetDetent } from '../TrueSheet.types';
import { SHEET_EXIT_TRANSITION, SHEET_TRANSITION } from './constants';
import { getDetentGeometry, getServerHeight } from './detents';
import { useIsHydrated } from './hydration';
import type { KeyboardViewport } from './keyboard';
import { useSheetScroll } from './scroll';
import { adoptDrawerStyles, canAdoptStyles, drawerStyles } from './drawerStyles';

interface DrawerProps {
  open: boolean;
  initialAnimated: boolean;
  snapPoints: SheetDetent[];
  activeSnapPoint: SheetDetent | null;
  setActiveSnapPoint: (point: SheetDetent) => void;
  onDismiss: () => void;
  onDismissAttempt: () => void;
  onDrag: () => void;
  onRelease: () => void;
  // `lift` is the part of the position that's only the keyboard moving the sheet
  onPositionChange: (position: number, lift: number, activeIndex: number) => void;
  draggable: boolean;
  dismissible: boolean;
  dismissThreshold: DismissThreshold;
  dimmed: boolean;
  fadeFromIndex: number;
  detachedWrapperStyle?: CSSProperties;
  gap: number;
  shadowSize: number;
  contentHeight: number;
  peekHeight: number;
  maxContentHeight?: number;
  keyboardViewport?: KeyboardViewport;
  children: ReactNode;
}

export interface DrawerState extends DrawerProps {
  overlay: RefObject<HTMLDivElement | null>;
  index: number;
  animated: boolean;
}

const SHORT_DISMISS_DISTANCE = 56;

const Context = createContext<DrawerState | null>(null);

function Root(props: DrawerProps) {
  const overlay = useRef<HTMLDivElement>(null);
  const hydrated = useIsHydrated();
  // When the active detent is replaced, the parent falls back to the same index a commit later.
  const lastIndex = useRef(0);
  const found = props.activeSnapPoint == null ? 0 : props.snapPoints.indexOf(props.activeSnapPoint);
  if (found >= 0) lastIndex.current = found;
  const index = Math.max(0, Math.min(lastIndex.current, props.snapPoints.length - 1));
  const presented = useRef(false);
  const animated = useRef(props.initialAnimated);
  if (!props.open) animated.current = presented.current || props.initialAnimated;
  useLayoutEffect(() => {
    if (props.open) presented.current = true;
  }, [props.open]);
  useInsertionEffect(adoptDrawerStyles, []);

  return (
    <Dialog.Root open={props.open} modal={false} onOpenChange={props.onDismiss}>
      {(!hydrated || !canAdoptStyles()) && (
        <style href="true-sheet-drawer" precedence="default">
          {drawerStyles}
        </style>
      )}
      <Context.Provider value={{ ...props, overlay, index, animated: animated.current }}>
        {props.children}
      </Context.Provider>
    </Dialog.Root>
  );
}

function Portal({ children, container }: { children?: ReactNode; container?: HTMLElement }) {
  return createPortal(children, container ?? document.body);
}

function pressDim({
  dimmed,
  index,
  fadeFromIndex,
  dismissible,
  onDismiss,
  setActiveSnapPoint,
  snapPoints,
}: DrawerState) {
  if (!dimmed || index < fadeFromIndex) return;
  if (dismissible) onDismiss();
  else if (fadeFromIndex > 0) setActiveSnapPoint(snapPoints[fadeFromIndex - 1]!);
}

function Overlay({ style }: { style: CSSProperties }) {
  const state = useContext(Context)!;
  const { open, overlay, dimmed, index, fadeFromIndex, animated } = state;
  if (!dimmed) return null;
  const visible = index >= fadeFromIndex;
  return (
    <Presence present={open}>
      <div
        ref={overlay}
        data-truesheet-overlay=""
        data-open={open}
        data-animated={animated}
        style={
          {
            ...style,
            '--sheet-transition': open ? SHEET_TRANSITION : SHEET_EXIT_TRANSITION,
            'opacity': visible ? 1 : 0,
            'pointerEvents': visible ? 'auto' : 'none',
          } as CSSProperties
        }
        onClick={() => pressDim(state)}
      />
    </Presence>
  );
}

function Handle({ style }: { style: CSSProperties }) {
  const { snapPoints, index, setActiveSnapPoint, dismissible, onDismiss, onDismissAttempt } =
    useContext(Context)!;
  return (
    <div
      data-truesheet-handle=""
      aria-hidden
      style={style}
      onClick={() => {
        const next = snapPoints[index + 1];
        if (next != null) setActiveSnapPoint(next);
        else if (dismissible) onDismiss();
        else if (snapPoints.length === 1) onDismissAttempt();
      }}
    />
  );
}

interface ContentProps {
  style: CSSProperties;
  children: ReactNode;
}

const Content = forwardRef<HTMLDivElement, ContentProps>(({ children, style }, ref) => {
  const state = useContext(Context)!;
  const {
    open,
    animated,
    snapPoints,
    index,
    draggable,
    dismissible,
    dismissThreshold,
    keyboardViewport,
    gap,
    shadowSize,
    maxContentHeight,
    detachedWrapperStyle,
    setActiveSnapPoint,
    onDismissAttempt,
  } = state;
  const hydrated = useIsHydrated();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { effectiveH, positions } = getDetentGeometry(
    snapPoints,
    hydrated ? window.innerHeight : 0,
    state
  );

  const heights = positions.map((y) => effectiveH - y);
  const min = Math.min(...heights);
  const max = Math.max(...heights);
  // The scroll starts with the sheet hidden or, when it can't be dismissed, at its lowest detent.
  const origin = dismissible ? 0 : min + gap;
  const points = heights.map((height) => height + gap - origin);
  const dismissDistance =
    dismissThreshold === 'short' ? Math.min(SHORT_DISMISS_DISTANCE, min / 2) : min / 2;
  const scrollable = draggable && hydrated;
  // An attached sheet goes on under the keyboard, which can be translucent or only cover it partly
  const covered =
    keyboardViewport && !gap
      ? Math.max(0, keyboardViewport.layoutHeight - keyboardViewport.top - keyboardViewport.height)
      : 0;
  useSheetScroll(scroller, state, { points, origin, dismissDistance, covered });

  const serverHeight = getServerHeight(snapPoints[index] ?? 1, gap, maxContentHeight);
  const px = (value: number, server = serverHeight) => (hydrated ? `${value}px` : server);

  return (
    <Presence present={open}>
      <div
        data-truesheet-wrapper=""
        data-open={open}
        data-animated={animated}
        style={
          {
            ...detachedWrapperStyle,
            'top': keyboardViewport?.top ?? 0,
            'height': keyboardViewport && keyboardViewport.height + covered,
            'bottom': keyboardViewport && 'auto',
            '--sheet-covered': `${covered}px`,
            '--sheet-transition': open ? SHEET_TRANSITION : SHEET_EXIT_TRANSITION,
            '--sheet-gap': `${gap}px`,
            '--sheet-min': px(min),
            '--sheet-max': px(max),
            '--sheet-height': px(heights[index]!),
            '--sheet-origin': px(origin, `calc(${serverHeight} + ${gap}px)`),
            '--sheet-shadow': `${shadowSize}px`,
            '--sheet-radius': `${style.borderBottomLeftRadius ?? 0}px`,
          } as CSSProperties
        }
      >
        <div
          data-truesheet-scroll={hydrated ? 'live' : 'server'}
          data-truesheet-detached={gap > 0 ? '' : undefined}
          ref={setScroller}
          data-truesheet-fixed={scrollable ? undefined : ''}
          // On Mobile Safari, around the sheet while it moves and over its shadow at rest
          onClick={(e) => {
            if (e.target === e.currentTarget) pressDim(state);
          }}
        >
          {dismissible && <div data-truesheet-snap="exit" />}
          {points.map((point, i) => (
            <div
              key={i}
              data-truesheet-snap={point === points[index] ? 'active' : 'near'}
              style={{ top: point }}
            />
          ))}
          <Dialog.Content
            forceMount
            ref={ref}
            data-truesheet-drawer=""
            data-truesheet-scroll-locked={draggable && heights[index] !== max ? '' : undefined}
            aria-describedby={undefined}
            style={{ ...style, '--sheet-top': `${positions[index]}px` } as CSSProperties}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            onEscapeKeyDown={(e) => {
              if (dismissible) return;
              e.preventDefault();
              if (index > 0) setActiveSnapPoint(snapPoints[0]!);
              else onDismissAttempt();
            }}
          >
            {children}
          </Dialog.Content>
        </div>
      </div>
    </Presence>
  );
});

/** The visible part of the sheet, which ends at the bottom edge. */
function Body({ children }: { children: ReactNode }) {
  return <div data-truesheet-body="">{children}</div>;
}

/**
 * Pinned to the bottom edge while the sheet moves, down to its lowest detent. In a sheet shorter
 * than `minBottom`, the footer is pushed off that edge instead of covering what's above it.
 */
function Footer({ minBottom, children }: { minBottom: number; children: ReactNode }) {
  return (
    <div data-truesheet-footer-track="" style={{ top: `max(var(--sheet-min), ${minBottom}px)` }}>
      <div data-truesheet-footer="">
        <div>{children}</div>
      </div>
    </div>
  );
}

export const Drawer = { Root, Portal, Overlay, Content, Body, Footer, Handle, Title: Dialog.Title };
