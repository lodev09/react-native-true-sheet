import { Platform } from 'react-native';

const STEP = 8; // px

/**
 * Lets the browser move `view` with the sheet until the drag settles.
 * `content` is any view inside the sheet.
 */
export function followSheet(
  view: unknown,
  content: unknown,
  getTranslateY: (position: number) => number
) {
  if (Platform.OS !== 'web' || !('ScrollTimeline' in window)) return;

  const sheet = (content as HTMLElement).closest('[data-truesheet-drawer]');
  const scroller = sheet?.closest('[data-truesheet-scroll]');
  if (!sheet || !scroller) return;

  // The sheet's position is `start` minus the scroll offset
  const start = sheet.getBoundingClientRect().top + scroller.scrollTop;
  const distance = scroller.scrollHeight - scroller.clientHeight;
  const steps = Math.ceil(distance / STEP);
  const transform = Array.from({ length: steps + 1 }, (_, i) => {
    return `translateY(${getTranslateY(start - (distance * i) / steps)}px)`;
  });
  const animation = (view as HTMLElement).animate(
    { transform },
    { timeline: new ScrollTimeline({ source: scroller }), fill: 'both' }
  );

  let settled = false;
  scroller.addEventListener('scrollend', () => (settled = true), { once: true });

  // Hand back to the animated style when something other than the scroll moves the sheet,
  // or when Safari bounces past the scroll range
  const check = () => {
    const offset = scroller.scrollTop;
    const slides = Math.abs(sheet.getBoundingClientRect().top + offset - start) > 1;
    if (settled || slides || offset < 0 || offset > distance) animation.cancel();
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}
