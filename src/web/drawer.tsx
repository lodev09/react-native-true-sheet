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
import { SHEET_TRANSITION } from './constants';
import { adjacentStops, getDetentGeometry, getServerHeight } from './detents';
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
  onPositionChange: (position: number) => void;
  draggable: boolean;
  dismissible: boolean;
  dismissThreshold: DismissThreshold;
  dimmed: boolean;
  fadeFromIndex: number;
  detachedWrapperStyle?: CSSProperties;
  gap: number;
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

function Overlay({ style }: { style: CSSProperties }) {
  const {
    open,
    overlay,
    dimmed,
    index,
    fadeFromIndex,
    animated,
    dismissible,
    onDismiss,
    setActiveSnapPoint,
    snapPoints,
  } = useContext(Context)!;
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
            '--sheet-transition': SHEET_TRANSITION,
            'opacity': visible ? 1 : 0,
            'pointerEvents': visible ? 'auto' : 'none',
          } as CSSProperties
        }
        onClick={() => {
          if (dismissible) onDismiss();
          else if (fadeFromIndex > 0) setActiveSnapPoint(snapPoints[fadeFromIndex - 1]!);
        }}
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
    keyboardViewport,
    gap,
    maxContentHeight,
    detachedWrapperStyle,
    setActiveSnapPoint,
    onDismissAttempt,
  } = state;
  const hydrated = useIsHydrated();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { windowH, effectiveH, positions } = getDetentGeometry(
    snapPoints,
    hydrated ? window.innerHeight : 0,
    state
  );

  // scrollTop is the revealed height plus the bottom gap
  const heights = positions.map((y) => effectiveH - y);
  const min = heights.length ? Math.min(...heights) : 0;
  const max = heights.length ? Math.max(...heights) : 0;
  const points = positions.map((y) => windowH - y);
  const target = points[index] ?? 0;
  const { lower, upper } = adjacentStops(points, target);
  const serverHeight = getServerHeight(snapPoints[index] ?? 1, gap, maxContentHeight);
  useSheetScroll(scroller, state, points, windowH);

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
            'height': keyboardViewport?.height,
            'bottom': keyboardViewport ? undefined : 0,
            '--sheet-transition': SHEET_TRANSITION,
            '--sheet-gap': `${gap}px`,
            '--sheet-min': `${min}px`,
            '--sheet-max': `${max}px`,
          } as CSSProperties
        }
      >
        <div
          data-truesheet-scroll={hydrated ? 'live' : 'server'}
          ref={setScroller}
          style={
            {
              'overflowY': draggable ? 'auto' : 'hidden',
              // With nothing to scroll, a swipe would pan the page behind. Inner scroll views still pan.
              'touchAction': draggable ? undefined : 'pinch-zoom',
              '--truesheet-reveal': hydrated ? `${target}px` : `calc(${serverHeight} + ${gap}px)`,
            } as CSSProperties
          }
        >
          {points.map((point, i) => (
            <div
              key={i}
              data-truesheet-snap={
                point === target ? 'active' : point < lower || point > upper ? 'far' : 'near'
              }
              style={{ top: point }}
            />
          ))}
          <div data-truesheet-track="">
            <div data-truesheet-size="">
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
        </div>
      </div>
    </Presence>
  );
});

export const Drawer = { Root, Portal, Overlay, Content, Handle, Title: Dialog.Title };
