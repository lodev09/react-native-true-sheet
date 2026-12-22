import { useLayoutEffect, useRef } from 'react';
import type { DrawerState } from './drawer';
import { adjacentStops, closestIndex, rubberBand } from './detents';
import { revealFocusedElement } from './keyboard';

const EDITABLE = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);
const FLICK_DISTANCE = 56;
const FLICK_SPEED = 0.6; // px/ms
const PULL_DISTANCE = 24;
const SHORT_DISMISS_DISTANCE = 56;
const VELOCITY_WINDOW = 100; // ms
const WHEEL_RESISTANCE = 0.08;
const WHEEL_TICK_GAP = 90; // ms
const WHEEL_SETTLE_DURATION = 180; // ms

const getUserSelect = (element: Element) => {
  const { userSelect, webkitUserSelect } = getComputedStyle(element);
  return userSelect || webkitUserSelect;
};

// Text that opts back into selection, like `<Text selectable>`. Not every browser
// inherits `user-select`, so 'auto' defers to the parent.
const isSelectable = (pressed: Element, drawer: Element) => {
  if (!drawer.contains(pressed)) return false;
  let element = pressed;
  while (element !== drawer && getUserSelect(element) === 'auto') {
    element = element.parentElement!;
  }
  if (element === drawer) return false;
  const value = getUserSelect(element);
  return value !== 'none' && value !== getUserSelect(drawer);
};

export function useSheetScroll(
  scroller: HTMLDivElement | null,
  drawerState: DrawerState,
  offsets: number[],
  viewportHeight: number
) {
  const inputs = { state: drawerState, points: offsets };
  const current = useRef(inputs);
  const { open, index: activeIndex, keyboardViewport } = drawerState;
  const target = offsets[activeIndex] ?? 0;
  const moving = useRef(false);
  const wheelSnap = useRef(false);
  const touchViewport = useRef<number | null>(null);
  const sync = useRef<(() => void) | null>(null);
  const previous = useRef<number | null>(null);

  useLayoutEffect(() => {
    const prev = current.current;
    if (scroller && open && prev.points[prev.state.index] !== target) {
      const detent = drawerState.snapPoints[activeIndex];
      const prevDetent = prev.state.snapPoints[prev.state.index];
      const contentResized =
        detent === 'auto' &&
        prevDetent === 'auto' &&
        prev.state.contentHeight > 0 &&
        prev.state.contentHeight !== drawerState.contentHeight;
      const detentReplaced = prev.state.index === activeIndex && prevDetent !== detent;
      const resize =
        prev.state.open &&
        prev.state.keyboardViewport === keyboardViewport &&
        (contentResized || detentReplaced);
      scroller.toggleAttribute('data-truesheet-resizing', resize);
    }
    current.current = inputs;
  });

  useLayoutEffect(() => {
    if (!scroller) return;
    const wrapper = scroller.parentElement!;
    const drawer = scroller.querySelector<HTMLElement>('[data-truesheet-drawer]')!;
    const size = drawer.parentElement!;
    let frame = 0;
    let timer = 0;
    let position = NaN;
    let touch: { offset: number; y: number } | undefined;
    let dragging = false;
    let attempted = false;
    let mouse: { x: number; y: number; offset: number } | undefined;
    let wheel: ReturnType<typeof adjacentStops> | undefined;
    let lastWheelTime = 0;
    let wheelInput = false;
    let scrollEnded = true;
    let awaitScrollEnd = false;
    let samples: { offset: number; time: number }[] = [];
    let suppressClick = false;

    const emit = () => {
      const top = drawer.getBoundingClientRect().top;
      if (top === position) return;
      position = top;
      current.current.state.onPositionChange(top);
    };

    // Writing scrollTop mid-snap fights the browser's momentum animation.
    const scrollOffset = () =>
      wheel && !moving.current
        ? Math.max(wheel.lower, Math.min(wheel.upper, scroller.scrollTop))
        : scroller.scrollTop;

    const update = () => {
      const { state, points } = current.current;
      const scrolled = scrollOffset();
      // WebKit rounds scrollTop to whole pixels
      const nearest = points[closestIndex(points, scrolled, state.index)]!;
      const offset = Math.abs(nearest - scrolled) < 1 ? nearest : scrolled;
      const lowest = Math.min(...points);
      const highest = Math.max(...points);
      const resist = (distance: number) =>
        wheelInput ? distance * WHEEL_RESISTANCE : rubberBand(distance, scroller.clientHeight);
      // Past the largest detent, or below the lowest one of a locked sheet, the sheet resists.
      let reveal = offset;
      if (offset > highest) reveal = highest + resist(offset - highest);
      else if (!state.dismissible && offset < lowest) reveal = lowest - resist(lowest - offset);
      reveal = Math.max(0, reveal);
      scroller.style.setProperty('--truesheet-reveal', `${reveal}px`);
      const overlay = state.overlay.current;
      if (overlay) {
        const end = points[state.fadeFromIndex]!;
        const start = points[state.fadeFromIndex - 1] ?? 0;
        const progress =
          end > start
            ? (reveal - start) / (end - start)
            : Number(state.index >= state.fadeFromIndex);
        overlay.style.opacity = String(Math.max(0, Math.min(1, progress)));
      }
      emit();
    };
    sync.current = update;

    const trackAnimation = () => {
      emit();
      if (
        wrapper.getAnimations().some((a) => a.playState === 'running') ||
        drawer.getAnimations().some((a) => a.playState === 'running') ||
        size.getAnimations().some((a) => a.playState === 'running')
      ) {
        frame = requestAnimationFrame(trackAnimation);
      } else {
        frame = 0;
      }
    };
    const startTracking = (event: Event) => {
      if (
        !frame &&
        (event.target === wrapper || event.target === drawer || event.target === size)
      ) {
        frame = requestAnimationFrame(trackAnimation);
      }
    };

    const release = () => {
      if (attempted) {
        attempted = false;
        current.current.state.onDismissAttempt();
      }
      if (!dragging) return;
      dragging = false;
      current.current.state.onRelease();
    };

    // Restoring mandatory snap mid-gesture jumps to the previous marker.
    // Keep it disabled until the smooth scroll reaches its destination.
    const settle = (direction: number, fromWheel = false) => {
      const { state, points } = current.current;
      const offset = scroller.scrollTop;
      let index = state.draggable ? closestIndex(points, offset, state.index) : state.index;
      if (index === state.index && direction) {
        index = Math.max(0, Math.min(points.length - 1, index + direction));
      }
      if (index !== state.index) {
        wheelSnap.current = fromWheel;
        state.setActiveSnapPoint(state.snapPoints[index]!);
      } else if (Math.abs(offset - points[index]!) > 1) {
        moving.current = true;
        scroller.scrollTo({ top: points[index], behavior: 'smooth' });
      } else {
        scroller.style.scrollSnapType = '';
      }
    };

    const sample = (time: number) => {
      samples.push({ offset: scroller.scrollTop, time });
      while (time - samples[0]!.time > VELOCITY_WINDOW) samples.shift();
    };
    // Release speed in px/ms toward the hidden position. A drag that stops before release
    // is not a flick.
    const releaseVelocity = (time: number) => {
      const first = samples.find((item) => time - item.time <= VELOCITY_WINDOW);
      return first ? (first.offset - scroller.scrollTop) / Math.max(1, time - first.time) : 0;
    };

    const shouldDismiss = (velocity: number) => {
      const { state, points } = current.current;
      const below = points[0]! - scrollOffset();
      if (!state.dismissible || below <= 0) return false;
      const short = state.dismissThreshold === 'short';
      const distance = short ? SHORT_DISMISS_DISTANCE : (points[0]! - state.gap) / 2;
      const flick =
        below >= (short ? PULL_DISTANCE : FLICK_DISTANCE) &&
        velocity > (short ? 0.125 : FLICK_SPEED);
      return below > distance || flick;
    };

    const finish = (event?: Event) => {
      if (event) scrollEnded = true;
      if (touch || mouse) return;
      scroller.removeAttribute('data-truesheet-hold');
      window.clearTimeout(timer);
      const { state, points } = current.current;
      if (!state.open || !points.length || !scroller.clientHeight) return;
      const offset = scrollOffset();
      const dismiss = wheel && !moving.current && shouldDismiss(0);
      if (wheel && !moving.current && !dismiss) {
        // Some browsers fire scrollend per tick. Count the gap from the last tick,
        // so a native momentum scroll that has already settled needs no extra wait.
        if (event) {
          const remaining = WHEEL_TICK_GAP - (performance.now() - lastWheelTime);
          if (remaining > 0) {
            timer = window.setTimeout(finish, remaining);
            return;
          }
        }
        if (
          wheel.lower &&
          scroller.style.scrollSnapType !== 'none' &&
          !points.some((point) => Math.abs(offset - point) <= 1)
        )
          return;
        if (offset !== scroller.scrollTop) scroller.scrollTop = offset;
      }
      const delta = wheel ? offset - points[state.index]! : 0;
      wheel = undefined;
      release();
      update();
      if (state.keyboardViewport) revealFocusedElement(drawer);
      touchViewport.current = null;
      // Ignore scrollend from a previous scroll interrupted by a programmatic resize.
      if (moving.current) {
        if (Math.abs(offset - points[state.index]!) <= 1) {
          moving.current = false;
          scroller.style.scrollSnapType = '';
        }
        return;
      }
      if (dismiss) state.onDismiss();
      else settle(Math.abs(delta) >= FLICK_DISTANCE ? Math.sign(delta) : 0, delta !== 0);
      attempted = false;
    };

    // Older browsers lack scrollend. A pause with a finger still down is not a release.
    const scheduleFinish = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, 120);
    };

    const onScroll = (event: Event) => {
      scrollEnded = false;
      const { state, points } = current.current;
      if (!state.open || !points.length || !scroller.clientHeight) return;
      // The browser can still scroll a locked sheet to reveal a focused field.
      if (!state.draggable && !moving.current && !touch && !mouse) {
        const rest = points[state.index]!;
        if (Math.abs(scroller.scrollTop - rest) > 1) scroller.scrollTop = rest;
      }
      const interactive = !moving.current && state.draggable && (touch || mouse || wheel);
      if (interactive) {
        if (Math.abs(scroller.scrollTop - points[state.index]!) > 1) {
          scroller.removeAttribute('data-truesheet-resizing');
        }
        if (touch) touchViewport.current ??= window.innerHeight;
        // Unlock the list now, but keep the wheel bounds until momentum ends.
        if (
          wheel &&
          wheel.upper !== points[state.index] &&
          scroller.scrollTop >= wheel.upper - 1 &&
          wheel.upper === Math.max(...points) &&
          drawer.querySelector('[data-truesheet-scrollable]')
        ) {
          scroller.scrollTop = wheel.upper;
          settle(0, true);
        }
      }
      update();
      if (interactive) {
        const below = points[0]! - scrollOffset();
        if (touch || mouse) {
          dragging = true;
          sample(event.timeStamp);
          state.onDrag();
        }
        if (!state.dismissible && below >= PULL_DISTANCE) attempted = true;
      }
      // Wait for the browser to report release while fingers rest on the trackpad. Past a
      // wheel bound the sheet already rests on its detent, so a pause is enough.
      if (wheel && awaitScrollEnd && scrollOffset() === scroller.scrollTop) {
        window.clearTimeout(timer);
      } else scheduleFinish();
    };

    const startTouch = (event: TouchEvent) => {
      const { state, points } = current.current;
      if (!state.draggable) return;
      wheel = undefined;
      wheelInput = false;
      const offset = scroller.scrollTop;
      scroller.style.scrollSnapType = 'y mandatory';
      // Limit native momentum to the current marker until the drag is deliberate.
      if (points.length > 1 && Math.abs(offset - points[state.index]!) <= 1) {
        scroller.setAttribute('data-truesheet-hold', 'active');
      } else {
        scroller.removeAttribute('data-truesheet-hold');
      }
      touch = { offset, y: event.touches[0]!.clientY };
      samples = [];
      sample(event.timeStamp);
      moving.current = false;
      attempted = false;
      touchViewport.current = null;
      for (const type of ['touchmove', 'touchend', 'touchcancel'] as const) {
        event.target!.addEventListener(type, onDetachedTouch as EventListener, {
          passive: true,
          signal,
        });
      }
    };
    const moveTouch = (event: TouchEvent) => {
      if (!touch) return;
      const hold = scroller.getAttribute('data-truesheet-hold');
      if (!hold) return;
      const { state, points } = current.current;
      const delta = touch.y - event.touches[0]!.clientY;
      const nearest = points[closestIndex(points, touch.offset + delta, state.index)]!;
      const { lower, upper } = adjacentStops(points, points[state.index]!);
      if (nearest < lower || nearest > upper) {
        scroller.removeAttribute('data-truesheet-hold');
      } else if (
        hold === 'active' &&
        (Math.abs(delta) >= FLICK_DISTANCE || nearest !== points[state.index])
      ) {
        scroller.setAttribute('data-truesheet-hold', 'near');
      }
    };
    const endTouch = (event: TouchEvent) => {
      if (!touch) return;
      const remaining = Array.from(event.touches).find((item) =>
        scroller.contains(item.target as Node)
      );
      if (remaining) {
        touch = { offset: scroller.scrollTop, y: remaining.clientY };
        return;
      }
      touch = undefined;
      const dragged = dragging;
      release();
      if (dragged && event.type === 'touchend') {
        if (shouldDismiss(releaseVelocity(event.timeStamp)))
          return current.current.state.onDismiss();
      }
      if (dragged) scheduleFinish();
      else scroller.removeAttribute('data-truesheet-hold');
    };
    // Touch events stay on the element first touched. If a drag unmounts it, they stop
    // bubbling to the scroller.
    const onDetachedTouch = (event: TouchEvent) => {
      if (scroller.contains(event.target as Node)) return;
      if (event.type === 'touchmove') moveTouch(event);
      else endTouch(event);
    };

    // Desktop browsers don't pan overflow containers on a mouse drag.
    const startMouse = (event: PointerEvent) => {
      suppressClick = false;
      if (
        event.defaultPrevented ||
        event.pointerType !== 'mouse' ||
        event.button !== 0 ||
        !current.current.state.draggable
      )
        return;
      const pressed = event.target as HTMLElement;
      const field = pressed.closest(EDITABLE);
      if (field || isSelectable(pressed, drawer)) {
        // A native select's popup can swallow the release that clears this.
        if (field?.tagName !== 'SELECT') scroller.setAttribute('data-truesheet-selecting', '');
        return;
      }
      // A press on an inner scrollbar, between the padding and border edges. Presses outside
      // the box, like on the handle's enlarged hit area, still drag.
      const { offsetX, offsetY } = event;
      if (
        pressed.clientWidth &&
        ((offsetX > pressed.clientWidth && offsetX < pressed.offsetWidth) ||
          (offsetY > pressed.clientHeight && offsetY < pressed.offsetHeight))
      )
        return;
      mouse = { x: event.clientX, y: event.clientY, offset: scroller.scrollTop };
      samples = [];
      sample(event.timeStamp);
    };
    // WebKit autoscrolls during selection outside the viewport. Changing overflow
    // during a sheet drag would restart its smooth scroll at zero on release.
    const onSelectStart = (event: Event) => {
      if (mouse) event.preventDefault();
    };
    const moveMouse = (event: PointerEvent) => {
      // A context menu or native popup can swallow the release.
      if (!event.buttons) return endMouse(event);
      if (!mouse) return;
      const delta = mouse.y - Math.max(0, Math.min(event.clientY, window.innerHeight));
      if (!suppressClick) {
        const dx = event.clientX - mouse.x;
        if (Math.abs(delta) < 4 && Math.abs(dx) < 4) return;
        // Leave horizontal drags and pointers already captured to the content
        if (
          Math.abs(dx) > Math.abs(delta) ||
          (event.target as Element).hasPointerCapture(event.pointerId)
        ) {
          endMouse(event);
          return;
        }
        suppressClick = true;
        wheel = undefined;
        wheelInput = false;
        moving.current = false;
        scroller.style.scrollSnapType = 'none';
        scroller.setPointerCapture(event.pointerId);
      }
      scroller.scrollTop = mouse.offset + delta;
    };
    const endMouse = (event: MouseEvent) => {
      scroller.removeAttribute('data-truesheet-selecting');
      if (!mouse) return;
      const start = mouse;
      mouse = undefined;
      if (!suppressClick) {
        if (wheel) scheduleFinish();
        return;
      }
      const delta = scroller.scrollTop - start.offset;
      const velocity = releaseVelocity(event.timeStamp);
      release();
      if (shouldDismiss(velocity)) return current.current.state.onDismiss();
      const direction = -Math.sign(velocity);
      settle(
        delta * direction >= FLICK_DISTANCE && Math.abs(velocity) > FLICK_SPEED ? direction : 0
      );
    };

    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    };
    // Keyboard scrolling would resize or dismiss the sheet. Inner scroll views keep it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!SCROLL_KEYS.has(event.key)) return;
      const focused = event.target as HTMLElement;
      if (!scroller.contains(focused)) return;
      if (focused.closest(event.key === ' ' ? `${EDITABLE},button,summary` : EDITABLE)) return;
      for (
        let node: HTMLElement | null = focused;
        node && node !== scroller;
        node = node.parentElement
      ) {
        if (
          node.scrollHeight > node.clientHeight &&
          /auto|scroll/.test(getComputedStyle(node).overflowY)
        )
          return;
      }
      event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      const { points, state } = current.current;
      if (!event.deltaY || event.ctrlKey || mouse || !state.draggable) return;
      if (!wheel) {
        wheel = adjacentStops(points, points[state.index]!);
        // WebKit can skip scrollend after a native snap, then skip it for the next gesture too.
        awaitScrollEnd = 'onscrollend' in scroller && scrollEnded;
      }
      // The release picks the detent. Native snapping needs a longer pull, and WebKit can
      // snap back mid-gesture, so only use it to rebound above the largest detent.
      const rebound =
        event.deltaY > 0 &&
        wheel.upper === Infinity &&
        scroller.scrollTop >= points[state.index]! - 1;
      scroller.style.scrollSnapType = rebound ? 'y mandatory' : 'none';
      wheelInput = true;
      lastWheelTime = performance.now();
      moving.current = false;
      scheduleFinish();
    };

    const controller = new AbortController();
    const { signal } = controller;
    scroller.addEventListener('scroll', onScroll, { signal });
    scroller.addEventListener('scrollend', finish, { signal });
    scroller.addEventListener('wheel', onWheel, { passive: false, signal });
    scroller.addEventListener('touchstart', startTouch, { passive: true, signal });
    scroller.addEventListener('touchmove', moveTouch, { passive: true, signal });
    scroller.addEventListener('touchend', endTouch, { signal });
    scroller.addEventListener('touchcancel', endTouch, { signal });
    scroller.addEventListener('pointerdown', startMouse, { signal });
    scroller.addEventListener('selectstart', onSelectStart, { signal });
    window.addEventListener('pointermove', moveMouse, { signal });
    window.addEventListener('pointerup', endMouse, { signal });
    window.addEventListener('pointercancel', endMouse, { signal });
    scroller.addEventListener('click', onClick, { capture: true, signal });
    scroller.addEventListener('contextmenu', endMouse, { signal });
    // On the window, after the content's React handlers have had the key.
    window.addEventListener('keydown', onKeyDown, { signal });
    wrapper.addEventListener('animationstart', startTracking, { signal });
    wrapper.addEventListener('transitionrun', startTracking, { signal });
    size.addEventListener(
      'transitionend',
      (event) => {
        if (event.target === size && event.propertyName === 'top') {
          scroller.removeAttribute('data-truesheet-resizing');
        }
      },
      { signal }
    );
    frame = requestAnimationFrame(trackAnimation);
    return () => {
      controller.abort();
      touchViewport.current = null;
      previous.current = null;
      sync.current = null;
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [scroller]);

  useLayoutEffect(() => {
    if (!scroller || !open) return undefined;
    const animate = previous.current != null && previous.current !== activeIndex;
    // The browser toolbar can resize the viewport mid-fling. Keep the native scroll in flight.
    if (
      !animate &&
      touchViewport.current != null &&
      touchViewport.current !== window.innerHeight &&
      !current.current.state.keyboardViewport
    ) {
      sync.current?.();
      return undefined;
    }
    if (animate) scroller.removeAttribute('data-truesheet-hold');
    previous.current = activeIndex;
    const start = scroller.scrollTop;
    const fromWheel = wheelSnap.current;
    wheelSnap.current = false;
    moving.current = animate && Math.abs(start - target) > 1;
    // Native smooth scrolling grows slower with distance. Bound the remaining
    // travel after a wheel flick from the unsnapped lowest detent.
    if (
      fromWheel &&
      moving.current &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const began = performance.now();
      const step = () => {
        if (!moving.current) return;
        const progress = Math.min(1, (performance.now() - began) / WHEEL_SETTLE_DURATION);
        const remaining = (start - target) * (1 - progress) ** 3;
        if (Math.abs(remaining) < 2) {
          scroller.scrollTop = target;
          return;
        }
        scroller.scrollTop = target + remaining;
        frame = requestAnimationFrame(step);
      };
      sync.current?.();
      let frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
    }
    if (!moving.current) scroller.style.scrollSnapType = '';
    scroller.scrollTo({ top: target, behavior: animate && !fromWheel ? 'smooth' : 'instant' });
    sync.current?.();
    return undefined;
  }, [scroller, open, activeIndex, target]);

  // The sheet's top follows the viewport's bottom edge without scrolling.
  useLayoutEffect(() => {
    if (open) sync.current?.();
  }, [open, viewportHeight, keyboardViewport]);
}
