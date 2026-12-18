import { useLayoutEffect, useRef } from 'react';
import type { DrawerState } from './drawer';
import { closestIndex } from './detents';
import { revealFocusedElement } from './keyboard';

export function useSheetScroll(
  scroller: HTMLDivElement | null,
  drawerState: DrawerState,
  offsets: number[],
  origin: number
) {
  const inputs = { state: drawerState, points: offsets, base: origin };
  const current = useRef(inputs);
  const { open, index: activeIndex } = drawerState;
  const target = offsets[activeIndex] ?? 0;
  const moving = useRef(false);
  const sync = useRef<(() => void) | null>(null);
  const previous = useRef<number | null>(null);

  useLayoutEffect(() => {
    current.current = inputs;
  });

  useLayoutEffect(() => {
    if (!scroller) return;
    const wrapper = scroller.parentElement!;
    const drawer = scroller.querySelector<HTMLElement>('[data-truesheet-drawer]')!;
    let frame = 0;
    let timer = 0;
    let position = NaN;
    let touch: { offset: number; time: number } | undefined;
    let dragging = false;
    let attempted = false;
    let mouse: { y: number; offset: number; time: number } | undefined;
    let wheelStart: number | undefined;
    let suppressClick = false;

    const emit = () => {
      const top = drawer.getBoundingClientRect().top;
      if (top === position) return;
      position = top;
      current.current.state.onPositionChange(top);
    };

    const update = () => {
      const { state, points, base } = current.current;
      const offset = scroller.scrollTop;
      scroller.style.setProperty('--truesheet-reveal', `${offset + base}px`);
      const overlay = state.overlay.current;
      if (overlay) {
        const end = points[state.fadeFromIndex]!;
        const start = points[state.fadeFromIndex - 1] ?? 0;
        const progress =
          end > start
            ? (offset - start) / (end - start)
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
        drawer.getAnimations().some((a) => a.playState === 'running')
      ) {
        frame = requestAnimationFrame(trackAnimation);
      } else {
        frame = 0;
      }
    };
    const startTracking = (event: Event) => {
      if (!frame && (event.target === wrapper || event.target === drawer)) {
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
    const settle = (direction: number) => {
      const { state, points } = current.current;
      const offset = scroller.scrollTop;
      let index = closestIndex(points, offset, state.index);
      if (index === state.index && direction) {
        index = Math.max(0, Math.min(points.length - 1, index + direction));
      }
      if (index !== state.index) {
        state.setActiveSnapPoint(state.snapPoints[index]!);
      } else if (Math.abs(offset - points[index]!) > 1) {
        moving.current = true;
        scroller.scrollTo({ top: points[index], behavior: 'smooth' });
      } else {
        scroller.style.scrollSnapType = '';
      }
    };

    const finish = () => {
      if (touch || mouse) return;
      window.clearTimeout(timer);
      const { state, points } = current.current;
      if (!state.open || !points.length || !scroller.clientHeight) return;
      release();
      update();
      if (state.keyboardViewport) revealFocusedElement(drawer);
      const offset = scroller.scrollTop;
      const start = wheelStart;
      wheelStart = undefined;
      // Ignore scrollend from a previous scroll interrupted by a programmatic resize.
      if (moving.current) {
        if (Math.abs(offset - points[state.index]!) <= 1) {
          moving.current = false;
          scroller.style.scrollSnapType = '';
        }
        return;
      }
      if (state.dismissible && offset < Math.min(...points) / 2) {
        state.onDismiss();
      } else {
        const delta = start == null ? 0 : offset - start;
        settle(Math.abs(delta) >= 56 ? Math.sign(delta) : 0);
      }
      attempted = false;
    };

    // Older browsers lack scrollend. A pause with a finger still down is not a release.
    const scheduleFinish = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, 120);
    };

    const onScroll = () => {
      const { state, points } = current.current;
      if (!state.open || !points.length || !scroller.clientHeight) return;
      update();
      if (!moving.current && state.draggable && (touch || mouse)) {
        dragging = true;
        state.onDrag();
        if (!state.dismissible && points[0]! - scroller.scrollTop >= 24 && !attempted) {
          attempted = true;
        }
      }
      scheduleFinish();
    };

    const startTouch = (event: TouchEvent) => {
      wheelStart = undefined;
      scroller.style.scrollSnapType = 'y mandatory';
      touch = { offset: scroller.scrollTop, time: event.timeStamp };
      moving.current = false;
      attempted = false;
    };
    const dismissOnRelease = (start: { offset: number; time: number }, time: number) => {
      const { state, points, base } = current.current;
      const below = points[0]! - scroller.scrollTop;
      if (!state.dismissible || below <= 0) return false;
      const velocity = (start.offset - scroller.scrollTop) / Math.max(1, time - start.time);
      const short = state.dismissThreshold === 'short';
      const distance = short ? 56 : (points[0]! + base - state.gap) / 2;
      if (below <= distance && velocity <= (short ? 0.125 : 0.4)) return false;
      state.onDismiss();
      return true;
    };
    const endTouch = (event: TouchEvent) => {
      const start = touch;
      touch = undefined;
      const dragged = dragging;
      release();
      if (dragged && start && event.type === 'touchend' && dismissOnRelease(start, event.timeStamp))
        return;
      if (dragged) scheduleFinish();
    };

    // Desktop browsers don't pan overflow containers on a mouse drag.
    const startMouse = (event: PointerEvent) => {
      suppressClick = false;
      if (event.pointerType !== 'mouse' || event.button !== 0 || !current.current.state.draggable)
        return;
      if ((event.target as Element).closest('input,textarea,select,[contenteditable=true]')) return;
      mouse = { y: event.clientY, offset: scroller.scrollTop, time: event.timeStamp };
    };
    const moveMouse = (event: PointerEvent) => {
      if (!mouse) return;
      const delta = mouse.y - event.clientY;
      if (!suppressClick) {
        if (Math.abs(delta) < 4) return;
        suppressClick = true;
        wheelStart = undefined;
        moving.current = false;
        scroller.style.scrollSnapType = 'none';
        scroller.setPointerCapture(event.pointerId);
      }
      scroller.scrollTop = mouse.offset + delta;
    };
    const endMouse = (event: PointerEvent) => {
      if (!mouse) return;
      const start = mouse;
      mouse = undefined;
      if (!suppressClick) {
        if (wheelStart != null) scheduleFinish();
        return;
      }
      const velocity = (start.y - event.clientY) / Math.max(1, event.timeStamp - start.time);
      release();
      if (dismissOnRelease(start, event.timeStamp)) return;
      settle(Math.abs(velocity) > 0.4 ? Math.sign(velocity) : 0);
    };

    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY || event.ctrlKey || mouse || !current.current.state.draggable) return;
      scroller.style.scrollSnapType = 'none';
      wheelStart ??= scroller.scrollTop;
      moving.current = false;
      scheduleFinish();
    };

    const controller = new AbortController();
    const { signal } = controller;
    scroller.addEventListener('scroll', onScroll, { signal });
    scroller.addEventListener(
      'scrollend',
      () => {
        if (wheelStart == null) finish();
      },
      { signal }
    );
    scroller.addEventListener('wheel', onWheel, { passive: false, signal });
    scroller.addEventListener('touchstart', startTouch, { passive: true, signal });
    scroller.addEventListener('touchend', endTouch, { signal });
    scroller.addEventListener('touchcancel', endTouch, { signal });
    scroller.addEventListener('pointerdown', startMouse, { signal });
    window.addEventListener('pointermove', moveMouse, { signal });
    window.addEventListener('pointerup', endMouse, { signal });
    window.addEventListener('pointercancel', endMouse, { signal });
    scroller.addEventListener('click', onClick, { capture: true, signal });
    wrapper.addEventListener('animationstart', startTracking, { signal });
    wrapper.addEventListener('transitionrun', startTracking, { signal });
    frame = requestAnimationFrame(trackAnimation);
    return () => {
      controller.abort();
      previous.current = null;
      sync.current = null;
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [scroller]);

  useLayoutEffect(() => {
    if (!scroller || !open) return;
    const animate = previous.current != null && previous.current !== activeIndex;
    previous.current = activeIndex;
    moving.current = animate && Math.abs(scroller.scrollTop - target) > 1;
    if (!moving.current) scroller.style.scrollSnapType = '';
    scroller.scrollTo({ top: target, behavior: animate ? 'smooth' : 'instant' });
    sync.current?.();
  }, [scroller, open, activeIndex, target, origin]);
}
