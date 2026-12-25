import { useLayoutEffect, useRef } from 'react';
import type { DrawerState } from './drawer';
import { SHEET_DURATION, SHEET_EASING } from './constants';
import { closestIndex, nextIndex } from './detents';
import { getVisibleSlide, revealFocusedElement } from './keyboard';

const EDITABLE = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
const SCROLL_UP_KEYS = new Set(['PageUp', 'Home', 'ArrowUp']);
const SCROLL_DOWN_KEYS = new Set(['PageDown', 'End', 'ArrowDown']);
const ATTEMPT_DISTANCE = 24;
// Browsers take any fling to the next snap point. Below this, a drag returns to its detent.
const HOLD_DISTANCE = 56;
const FLICK_SPEED = 0.6; // px/ms
const FLICK_TRAVEL = 300; // ms
const SAMPLE_TIME = 8; // ms
const IDLE_DELAY = 120; // ms
// With less left to see, the sheet is as good as gone. The browser is slow over the last pixels.
const EXIT_DISTANCE = 24;

export interface ScrollGeometry {
  // Scroll offset of each detent
  points: number[];
  // Revealed height at scroll offset 0. Like all revealed heights, it includes the bottom gap.
  origin: number;
  dismissDistance: number;
  // How far an attached sheet goes on under the keyboard
  covered: number;
}

const getSlide = (element: Element) =>
  Number.parseFloat(getComputedStyle(element).translate.split(' ')[1] ?? '0');

const getKeyframes = (y: number) => ({ translate: [`0 ${y}px`, '0 0'] });

const slideFrom = (element: Element, y: number) =>
  element.animate(
    getKeyframes(y),
    // Without the fill, the sheet can flash at the end position before the first frame
    { duration: SHEET_DURATION, easing: SHEET_EASING, fill: 'backwards' }
  );

/**
 * The sheet is the scroller's content and its detents are snap points, so the browser moves it
 * without waiting for the main thread. This follows the scroll offset with everything that can be
 * a frame late, and moves the sheet itself only for handle drags, some wheels, and `resize()`.
 */
export function useSheetScroll(
  scroller: HTMLDivElement | null,
  state: DrawerState,
  geometry: ScrollGeometry
) {
  const current = useRef({ state, geometry });
  const controls = useRef<{
    place: (animate: boolean) => void;
    followKeyboard: () => void;
    uncoverField: () => void;
    follow: () => boolean;
    hasArrived: (next: number) => boolean;
    leave: () => void;
    isShown: () => boolean;
  } | null>(null);
  const placed = useRef<DrawerState | null>(null);
  const { open, index, gap, shadowSize, keyboardViewport, contentHeight, peekHeight, snapPoints } =
    state;

  useLayoutEffect(() => {
    current.current = { state, geometry };
  });

  useLayoutEffect(() => {
    if (!scroller) return;
    const wrapper = scroller.parentElement!;
    const drawer = scroller.querySelector<HTMLElement>('[data-truesheet-drawer]')!;
    const body = drawer.querySelector<HTMLElement>('[data-truesheet-body]')!;
    const controller = new AbortController();
    const { signal } = controller;
    let frame = 0;
    let shown = false;
    let visible = true;
    let idleTimer = 0;
    let wheelTimer = 0;
    let position = NaN;
    let positionIndex = -1;
    let reveal = 0;
    let slides: Animation[] = [];
    // The sheet's bottom edge and its footer's, measured from its top
    let edge = 0;
    let footerEdge: number | undefined;
    // Where the bottom edge was when the slide started
    let slideEdge = Infinity;
    // The bottom of the area above the keyboard, and how far the sheet still is from it
    let ground = 0;
    let lift = 0;
    let lifting: Animation | undefined;
    // The user's scroll, momentum included
    let scrolling = false;
    let dragging = false;
    let deliberate = false;
    let suppressClick = false;
    let touch: { x: number; y: number; offset: number; inner: boolean } | undefined;
    let mouse: { y: number; last: number; offset: number } | undefined;
    let motion = { offset: 0, time: 0, velocity: 0 };
    // The detent the browser took the sheet to, until it's the active one
    let arrived: number | undefined;
    // Where the sheet was when it closed
    let left = 0;
    let wheel: { inner: boolean; offset: number; pull?: number } | undefined;
    // The browser follows the wheel and snaps. Only it knows when the fingers lift.
    let wheeled = false;

    const isBusy = () => Boolean(touch || mouse || wheel || scrolling);
    const isResting = () => !slides.length && !lifting && !isBusy();

    const canScrollInside = (target: EventTarget | null, direction: number) => {
      let node = target as HTMLElement | null;
      for (; node && node !== scroller; node = node.parentElement) {
        const room =
          direction < 0 ? node.scrollTop : node.scrollHeight - node.clientHeight - node.scrollTop;
        if (room >= 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return true;
      }
      return false;
    };

    const getFooter = () => drawer.querySelector('[data-truesheet-footer]');
    const getFooterEdge = () => {
      const footer = getFooter();
      return footer
        ? footer.getBoundingClientRect().top - drawer.getBoundingClientRect().top
        : undefined;
    };

    const getGround = () => {
      const { keyboardViewport: keyboard } = current.current.state;
      return keyboard ? keyboard.top + keyboard.height : scroller.clientHeight;
    };

    const update = (resting = false) => {
      const {
        state: { open: isOpen, onPositionChange, ...props },
        geometry: { points, origin },
      } = current.current;
      if (!scroller.clientHeight) return;
      const { top } = drawer.getBoundingClientRect();
      // WebKit rounds scrollTop to whole pixels
      const nearest = points[closestIndex(points, scroller.scrollTop, props.index)]!;
      const offset = Math.abs(nearest - scroller.scrollTop) < 1 ? nearest : scroller.scrollTop;
      const slide = slides.length ? getSlide(drawer) : 0;
      if (lifting) lift = getSlide(wrapper);
      else ground = getGround();
      const scrollerTop = resting ? scroller.getBoundingClientRect().top : 0;

      // Detents can coincide, so the index can change alone
      if (top !== position || props.index !== positionIndex) {
        position = top;
        positionIndex = props.index;
        onPositionChange(top, lift, props.index);
      }
      if (!isOpen) return;

      if (!slides.length) slideEdge = Infinity;
      footerEdge = getFooterEdge();
      reveal = offset + origin - slide;
      const lowest = origin + Math.min(...points);
      const highest = origin + Math.max(...points);
      // The keyboard can lower the highest detent. The content shrinks along with the sheet.
      const height = Math.max(lowest, lifting ? reveal : Math.min(highest, reveal)) - props.gap;
      body.style.height = `${height}px`;
      if (lifting && props.keyboardViewport) revealFocusedElement(drawer);

      // When the content resizes the sheet, it slides from its old bottom edge to the new one
      const floor = Math.min(lowest, slideEdge);
      edge = Math.max(floor, reveal);
      drawer.style.minHeight = slides.length ? `${edge - props.gap}px` : '';

      // From the first frame of a slide, as the footer needs the full height to rest at the bottom
      const raised = props.gap > 0 && Math.max(reveal, offset + origin) > floor + 1;
      scroller.toggleAttribute('data-truesheet-raised', raised);
      // Not on touch: resizing a list as it's touched moves its indicator, and can stop Safari from
      // scrolling it
      const moving = slides.length > 0 || offset !== points[props.index];
      scroller.toggleAttribute('data-truesheet-moving', moving);
      // Mobile Safari only pans from a scroller that accepts touches itself. At rest, clip its hit
      // area to the sheet and its shadow so the page behind stays interactive. Keep a clip while it
      // moves too: adding or removing one on touch makes Safari pan the sheet instead of the list
      // inside.
      const clipTop = resting ? `calc(${top - scrollerTop}px - var(--sheet-shadow))` : '0px';
      const clipSide = raised ? 'var(--sheet-shadow)' : '0px';
      const shadowBottom = resting ? 'calc(var(--sheet-gap) - var(--sheet-shadow))' : '0px';
      const clipBottom = raised ? 'var(--sheet-gap)' : shadowBottom;
      scroller.style.clipPath = `inset(${clipTop} ${clipSide} ${clipBottom} round 0 0 var(--sheet-radius) var(--sheet-radius))`;

      const overlay = props.overlay.current;
      if (overlay) {
        const end = origin + points[props.fadeFromIndex]!;
        const start = props.fadeFromIndex > 0 ? origin + points[props.fadeFromIndex - 1]! : 0;
        const progress =
          end > start
            ? (reveal - start) / (end - start)
            : Number(props.index >= props.fadeFromIndex);
        overlay.style.opacity = String(Math.max(0, Math.min(1, progress)));
      }
    };

    const track = () => {
      shown = true;
      const animating = [wrapper, drawer].some((element) =>
        element.getAnimations().some((animation) => animation.playState === 'running')
      );
      if (!animating) slides = [];
      update(!animating && !isBusy());
      if (!animating && lifting) {
        lifting = undefined;
        wrapper.style.removeProperty('--sheet-uncovered');
      }
      frame = animating ? requestAnimationFrame(track) : 0;
    };
    const startTracking = () => {
      if (!frame) frame = requestAnimationFrame(track);
    };

    // Jumps to the offset, then plays the distance back as a transform. Unlike a smooth scroll,
    // it has the sheet's own curve in every browser and can't fight snapping.
    const moveTo = (offset: number, animate: boolean) => {
      const props = current.current;
      const from = reveal;
      const to = offset + props.geometry.origin;
      for (const slide of slides) slide.cancel();
      slides = [];
      scroller.scrollTop = offset;
      if (animate && Math.abs(to - from) > 1) {
        slideEdge = edge;
        // The footer stays at the bottom edge while the sheet slides under it
        const footerDistance =
          footerEdge == null ? 0 : footerEdge - (getFooterEdge() ?? footerEdge);
        slides = [slideFrom(drawer, to - from)];
        if (footerDistance) slides.push(slideFrom(getFooter()!, footerDistance));
        startTracking();
      }
      update(isResting());
    };

    // Slides the sheet as a whole from the old bottom edge to the new one
    const followKeyboard = () => {
      const from = ground + lift;
      lifting?.cancel();
      wrapper.style.removeProperty('--sheet-uncovered');
      ground = getGround();
      lift = from - ground;
      if (Math.abs(lift) <= 1) {
        lift = 0;
        lifting = undefined;
        return;
      }
      const {
        state: { gap: detachedGap },
        geometry: { covered },
      } = current.current;
      if (!detachedGap && -lift > covered) {
        wrapper.style.setProperty('--sheet-uncovered', `${-lift - covered}px`);
      }
      lifting = slideFrom(wrapper, lift);
      startTracking();
    };

    const uncoverField = () => {
      if (lifting) {
        const slide = getVisibleSlide(drawer, ground, getSlide(wrapper) + getSlide(drawer));
        if (slide < 1) {
          for (const { effect } of [lifting, ...slides]) {
            const keyframes = effect as KeyframeEffect;
            keyframes.setKeyframes(getKeyframes(getSlide(keyframes.target!) * slide));
          }
          update();
        }
      }
      revealFocusedElement(drawer);
    };

    // Before Safari 27, bringing back the snap points a hold turned off makes the sheet jump to the
    // lowest one, even mid-drag. Snapping has to be off while they come back.
    const resumeSnapping = () => {
      if (scroller.getAttribute('data-truesheet-snapping') === 'hold') {
        scroller.setAttribute('data-truesheet-snapping', 'off');
        // Forces a layout, or Safari only sees the end result
        scroller.getBoundingClientRect();
      }
      scroller.removeAttribute('data-truesheet-snapping');
    };

    // The active detent only changes once the sheet settles. Until then, a quick next swipe would
    // find the list of a fully raised sheet still locked.
    const syncListLock = () => {
      const {
        state: { draggable, index: active },
        geometry: { points },
      } = current.current;
      const highest = Math.max(...points);
      if (!draggable || points[active] === highest) return;
      drawer.toggleAttribute('data-truesheet-scroll-locked', scroller.scrollTop < highest - 1);
    };

    const place = (animate: boolean) => {
      const {
        state: { index: active },
        geometry: { points },
      } = current.current;
      const offset = points[active]!;
      scrolling = false;
      arrived = undefined;
      // When only another detent changes, a slide to this one goes on. Setting the same offset again
      // could also stop a scroll that the page hasn't heard of yet.
      if (!animate && Math.abs(scroller.scrollTop - offset) <= 1) update(isResting());
      else moveTo(offset, animate);
      resumeSnapping();
      syncListLock();
    };

    const goTo = (next: number, animate = true) => {
      const {
        state: { index: active, snapPoints: detents, setActiveSnapPoint },
      } = current.current;
      if (next === active) {
        place(animate);
        return;
      }
      arrived = animate ? undefined : next;
      setActiveSnapPoint(detents[next]!);
    };

    const isPastDismiss = (velocity: number) => {
      const {
        state: { dismissible },
        geometry: { points, dismissDistance },
      } = current.current;
      const pull = Math.min(...points) - scroller.scrollTop;
      return dismissible && pull > 0 && pull - velocity * FLICK_TRAVEL > dismissDistance;
    };

    // Reports a pull of `distance` below the lowest detent of a sheet that can't be dismissed.
    const attemptDismiss = (distance: number) => {
      const {
        state: { dismissible, onDismissAttempt },
      } = current.current;
      if (dismissible || distance < ATTEMPT_DISTANCE) return false;
      onDismissAttempt();
      return true;
    };

    const trackMotion = (time: number) => {
      const { offset, time: lastTime, velocity } = motion;
      if (time - lastTime < SAMPLE_TIME) return;
      const speed = (scroller.scrollTop - offset) / (time - lastTime);
      motion = {
        offset: scroller.scrollTop,
        time,
        velocity: velocity ? (velocity + speed) / 2 : speed,
      };
    };
    const startMotion = (time: number) => {
      motion = { offset: scroller.scrollTop, time, velocity: 0 };
    };

    // Ends a drag. Returns its velocity, or nothing if it dismissed the sheet.
    const release = (time: number) => {
      // A drag that stops before release is not a flick
      const velocity = deliberate && time - motion.time < IDLE_DELAY ? motion.velocity : 0;
      deliberate = false;
      if (!dragging) return velocity;
      dragging = false;
      const { onRelease, onDismiss } = current.current.state;
      onRelease();
      if (!isPastDismiss(velocity)) return velocity;
      onDismiss();
      return undefined;
    };

    // Picks where the browser takes the sheet if the fingers lift now
    const aimWheel = (falling: boolean) => {
      const past = isPastDismiss(falling && wheel ? motion.velocity : 0);
      if (past && falling) scroller.setAttribute('data-truesheet-snapping', 'exit');
      else if (!past && !falling) scroller.removeAttribute('data-truesheet-snapping');
    };

    // With a detent to snap to, the browser takes the sheet up on release before it slides out
    const aimTouch = (velocity: number) => {
      if (isPastDismiss(deliberate ? velocity : 0)) {
        scroller.setAttribute('data-truesheet-snapping', 'off');
      } else if (deliberate) {
        resumeSnapping();
      }
    };

    const trackDrag = (start: number, time: number) => {
      const { onDrag, dismissThreshold } = current.current.state;
      const hold = dismissThreshold === 'short' ? ATTEMPT_DISTANCE : HOLD_DISTANCE;
      if (Math.abs(scroller.scrollTop - start) >= hold) deliberate = true;
      dragging = true;
      trackMotion(time);
      if (touch) aimTouch(motion.velocity);
      onDrag();
    };

    const settle = (scrollEnd?: Event) => {
      window.clearTimeout(idleTimer);
      const {
        state: { open: isOpen, draggable, index: active, keyboardViewport: keyboard },
        geometry: { points },
      } = current.current;
      if (!isOpen || !visible || mouse || (wheel && !wheeled)) return;
      if (touch) {
        // A finger that stops doesn't flick
        aimTouch(0);
        return;
      }
      const next = draggable ? closestIndex(points, scroller.scrollTop, active) : active;
      const atRest = Math.abs(scroller.scrollTop - points[next]!) <= 1;
      if (wheeled) {
        if (!atRest) {
          // The fingers can still be down
          aimWheel(false);
          return;
        }
        // Momentum goes on after the sheet rests
        if (wheel && next === active) return;
      }
      const snaps = scroller.getAttribute('data-truesheet-snapping') !== 'off';
      if (!atRest && !scrollEnd && snaps) {
        // The browser is still moving the sheet. A busy page hears of it late.
        scheduleSettle();
        return;
      }
      scrolling = false;
      if (atRest && next === active && slides.length) return;
      goTo(next, !atRest);
      if (keyboard) revealFocusedElement(drawer);
    };
    // Older browsers lack scrollend
    const scheduleSettle = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(settle, IDLE_DELAY);
    };

    const onScroll = (event: Event) => {
      const {
        state: { open: isOpen, draggable, index: active, onDismiss },
        geometry: { points, origin },
      } = current.current;
      if (!isOpen) {
        // A fling can go on for a frame, but not back up
        if (scroller.scrollTop > left) scroller.scrollTop = left;
        else left = scroller.scrollTop;
        return;
      }
      const rest = points[active]!;
      const moved = Math.abs(scroller.scrollTop - rest) > 1;
      if (!draggable) {
        // The browser can still scroll to reveal a focused field
        if (moved) scroller.scrollTop = rest;
        return;
      }
      if (!moved && !isBusy()) return;
      scrolling = true;
      if (touch) trackDrag(touch.offset, event.timeStamp);
      else if (wheeled) aimWheel(scroller.scrollTop + origin < reveal);
      if (!mouse) scheduleSettle();
      update();
      // Not on touch, as in update()
      if (!touch) syncListLock();
      const exits = scroller.getAttribute('data-truesheet-snapping') === 'exit';
      if (exits && scroller.scrollTop < EXIT_DISTANCE) onDismiss();
    };

    const startTouch = (event: TouchEvent) => {
      if (!current.current.state.draggable) return;
      // Touch events stay on the element first touched, even after a drag unmounts it.
      for (const type of ['touchend', 'touchcancel'] as const) {
        event.target!.addEventListener(type, endTouch as EventListener, { signal });
      }
      if (touch) return;
      const { clientX: x, clientY: y } = event.touches[0]!;
      touch = { x, y, offset: scroller.scrollTop, inner: canScrollInside(event.target, -1) };
      wheeled = false;
      startMotion(event.timeStamp);
      window.clearTimeout(idleTimer);
      // Until the detent the sheet arrived at is active, a hold would take the sheet back to the old one
      if (!scrolling && arrived == null) {
        scroller.setAttribute('data-truesheet-snapping', 'hold');
      }
      update();
    };
    const endTouch = (event: TouchEvent) => {
      if (!touch || Array.from(event.touches).some((t) => scroller.contains(t.target as Node))) {
        return;
      }
      const start = touch;
      touch = undefined;
      const { clientX, clientY } = event.changedTouches[0]!;
      const pull = clientY - start.y;
      if (event.type === 'touchend' && !start.inner && pull > Math.abs(clientX - start.x)) {
        attemptDismiss(pull - start.offset);
      }
      if (release(event.timeStamp) == null) return;
      // A drag can reach the top before lift, with no further scroll or scrollend.
      if (scrolling) syncListLock();
      scheduleSettle();
    };

    // Desktop browsers don't pan overflow containers on a mouse drag. Only the handle does, so the
    // content keeps its own mouse gestures, like selecting text.
    const startMouse = (event: PointerEvent) => {
      suppressClick = false;
      if (event.pointerType !== 'mouse' || event.button !== 0 || !current.current.state.draggable)
        return;
      if (!(event.target as Element).closest('[data-truesheet-handle]')) {
        // Selecting text past the edge would scroll the sheet
        scroller.setAttribute('data-truesheet-selecting', '');
        return;
      }
      const { clientY: y } = event;
      mouse = { y, last: y, offset: 0 };
    };
    const onSelectStart = (event: Event) => {
      if (mouse) event.preventDefault();
    };
    const moveMouse = (event: PointerEvent) => {
      // A context menu or native popup can swallow the release.
      if (!event.buttons) return endMouse(event);
      if (!mouse) return;
      const y = Math.max(0, Math.min(event.clientY, window.innerHeight));
      const starts = !suppressClick;
      if (starts) {
        if (Math.abs(y - mouse.y) < 4) return;
        suppressClick = true;
        wheeled = false;
        scroller.setAttribute('data-truesheet-snapping', 'off');
        scroller.setPointerCapture(event.pointerId);
        // Pick the sheet up where it is, even mid-slide
        moveTo(reveal - current.current.geometry.origin, false);
        mouse.offset = scroller.scrollTop;
      }
      mouse.last = y;
      const offset = scroller.scrollTop;
      scroller.scrollTop = mouse.offset + mouse.y - y;
      if (starts) startMotion(event.timeStamp);
      // Not on scroll, which can come after the release
      if (scroller.scrollTop !== offset) trackDrag(mouse.offset, event.timeStamp);
    };
    const endMouse = (event: PointerEvent) => {
      scroller.removeAttribute('data-truesheet-selecting');
      if (!mouse) return;
      const { offset, y, last } = mouse;
      mouse = undefined;
      if (!suppressClick) return;
      attemptDismiss(last - y - offset);
      const velocity = release(event.timeStamp);
      if (velocity == null) return;
      const {
        state: { index: active },
        geometry: { points },
      } = current.current;
      const closest = closestIndex(points, scroller.scrollTop, active);
      const flicked = closest === active && Math.abs(velocity) > FLICK_SPEED;
      goTo(flicked ? nextIndex(points, active, Math.sign(velocity)) : closest);
    };
    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    const endWheel = () => {
      wheel = undefined;
      settle();
    };
    const onWheel = (event: WheelEvent) => {
      const {
        state: { open: isOpen, draggable, dismissible, onDismiss },
        geometry: { points },
      } = current.current;
      if (!isOpen || !draggable || mouse || event.ctrlKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(endWheel, IDLE_DELAY);
      const delta = event.deltaY * [1, 16, scroller.clientHeight][event.deltaMode]!;
      const lowest = Math.min(...points);
      // Negative while Safari bounces
      const offset = Math.max(0, scroller.scrollTop);
      const starts = !wheel;
      if (!wheel) {
        startMotion(event.timeStamp);
        const inner = canScrollInside(event.target, delta);
        wheel = { inner, offset, pull: !inner && offset <= lowest ? 0 : undefined };
        wheeled = true;
      } else {
        trackMotion(event.timeStamp);
      }
      // A list keeps the gesture when it reaches its edge
      if (wheel.inner && !canScrollInside(event.target, delta)) event.preventDefault();
      if (wheel.pull == null) return;
      wheel.pull -= delta;
      // Safari doesn't move for a mouse wheel step that has no snap point to go to. Unlike the rest
      // of a trackpad gesture, each step is cancelable.
      wheeled = starts || !event.cancelable || !dismissible || wheel.pull <= 0;
      if (!wheeled) {
        event.preventDefault();
        scroller.setAttribute('data-truesheet-snapping', 'off');
        moveTo(lowest - wheel.pull, true);
        if (isPastDismiss(0)) onDismiss();
      } else if (offset !== wheel.offset || attemptDismiss(wheel.pull)) {
        wheel.pull = undefined;
      }
    };

    // Keyboard scrolling would resize or dismiss the sheet. Inner scroll views keep it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const space = event.key === ' ';
      const up = SCROLL_UP_KEYS.has(event.key) || (space && event.shiftKey);
      if (!up && !space && !SCROLL_DOWN_KEYS.has(event.key)) return;
      const focused = event.target as HTMLElement;
      if (!scroller.contains(focused)) return;
      if (focused.closest(space ? `${EDITABLE},button,summary` : EDITABLE)) return;
      if (!canScrollInside(focused, up ? -1 : 1)) event.preventDefault();
    };

    // A hidden screen has no layout. When it shows again, the browser snaps the sheet to any detent
    // and plays its entrance again.
    const visibilityObserver = new ResizeObserver(() => {
      const wasVisible = visible;
      visible = scroller.clientHeight > 0;
      const { open: isOpen, overlay } = current.current.state;
      if (!visible) {
        for (const element of [wrapper, overlay.current]) {
          element?.setAttribute('data-animated', 'false');
        }
      } else if (!wasVisible && isOpen) {
        place(false);
      }
    });
    visibilityObserver.observe(scroller);

    const onAnimationStart = (event: Event) => {
      if (event.target === wrapper || event.target === drawer) startTracking();
    };

    scroller.addEventListener('scroll', onScroll, { signal });
    scroller.addEventListener('scrollend', settle, { signal });
    scroller.addEventListener('wheel', onWheel, { passive: false, signal });
    scroller.addEventListener('touchstart', startTouch, { passive: true, signal });
    scroller.addEventListener('pointerdown', startMouse, { signal });
    scroller.addEventListener('selectstart', onSelectStart, { signal });
    window.addEventListener('pointermove', moveMouse, { signal });
    window.addEventListener('pointerup', endMouse, { signal });
    window.addEventListener('pointercancel', endMouse, { signal });
    scroller.addEventListener('click', onClick, { capture: true, signal });
    // On the window, after the content's React handlers have had the key.
    window.addEventListener('keydown', onKeyDown, { signal });
    wrapper.addEventListener('animationstart', onAnimationStart, { signal });
    wrapper.addEventListener('transitionrun', onAnimationStart, { signal });

    controls.current = {
      place,
      followKeyboard,
      uncoverField,
      follow: () => {
        if (isBusy()) update();
        return isBusy();
      },
      leave: () => {
        left = scroller.scrollTop;
      },
      hasArrived: (next) => arrived === next,
      isShown: () => shown,
    };
    startTracking();
    return () => {
      controller.abort();
      visibilityObserver.disconnect();
      controls.current = null;
      placed.current = null;
      window.clearTimeout(idleTimer);
      window.clearTimeout(wheelTimer);
      cancelAnimationFrame(frame);
    };
  }, [scroller]);

  const { points, origin, covered } = geometry;
  const layoutKey = [...points, origin, gap].join();
  useLayoutEffect(() => {
    if (!scroller) return;
    const previous = placed.current;
    placed.current = open ? state : null;
    // The sheet enters and exits over its revealed height. A longer way would rush a short sheet.
    const setTravel = () => {
      const travel = scroller.scrollTop + origin + shadowSize + covered;
      scroller.parentElement!.style.setProperty('--sheet-travel', `${travel}px`);
    };
    if (!open) {
      controls.current!.leave();
      setTravel();
      return;
    }
    const arrived = controls.current!.hasArrived(index);
    const moved = previous != null && previous.index !== index && !arrived;
    const keyboardChanged = previous?.keyboardViewport !== keyboardViewport;
    // Not when the browser only pans the page
    const lifted =
      previous != null &&
      controls.current!.isShown() &&
      previous.keyboardViewport?.height !== keyboardViewport?.height;
    if (lifted) controls.current!.followKeyboard();
    // The browser's toolbar or the content can resize mid-gesture. Settling catches up with it.
    if (previous && !moved && controls.current!.follow()) return;
    const detent = snapPoints[index];
    // Until its first frame, the sheet is still being measured
    const resized =
      previous != null &&
      !arrived &&
      controls.current!.isShown() &&
      !keyboardChanged &&
      (previous.snapPoints[previous.index] !== detent ||
        (detent === 'auto' && previous.contentHeight !== contentHeight) ||
        (detent === 'peek' && previous.peekHeight !== peekHeight));
    controls.current!.place(moved || resized || lifted);
    if (keyboardChanged && keyboardViewport) controls.current!.uncoverField();
    if (!previous || !controls.current!.isShown()) setTravel();
  }, [scroller, open, index, layoutKey, keyboardViewport]);
}
