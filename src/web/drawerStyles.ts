export const drawerStyles = /* css */ `
/* The scroller clips itself. Clipping here too stops Chrome on Android from treating a scroller
   as large as the screen as the page: pulling the sheet would refresh the page or resize it by
   hiding the toolbar. */
[data-truesheet-wrapper] {
  /* How far the sheet goes on under the keyboard, and below the screen while the keyboard leaves */
  --sheet-below: calc(var(--sheet-covered, 0px) + var(--sheet-uncovered, 0px));
  position: fixed;
  left: 0;
  right: 0;
  bottom: calc(-1 * var(--sheet-uncovered, 0px));
  overflow-y: clip;
  pointer-events: none;
}

/* Wider than the sheet to leave room for its shadow. */
[data-truesheet-scroll] {
  position: absolute;
  inset: 0 calc(-1 * var(--sheet-shadow));
  pointer-events: auto;
  scroll-snap-type: y mandatory;
  overflow: hidden auto;
  overflow-anchor: none;
  overscroll-behavior-y: contain;
  scrollbar-width: none;
}

/* While the sheet bounces, the browser gives the next swipe to it instead of the list. */
[data-truesheet-scroll]:has([data-truesheet-scrollable]) {
  overscroll-behavior-y: none;
}

[data-truesheet-scroll]::-webkit-scrollbar {
  display: none;
}

/* With nothing to scroll, a swipe would pan the page behind. Inner scroll views still pan. */
[data-truesheet-fixed] {
  overflow: hidden;
}

/* Hiding the overflow of a closing sheet too would undo the last of its fling in Chrome */
[data-truesheet-fixed],
[data-open='false'] > [data-truesheet-scroll] {
  touch-action: pinch-zoom;
}

[data-truesheet-fixed],
[data-truesheet-snapping='off'],
[data-open='false'] > [data-truesheet-scroll] {
  scroll-snap-type: none;
}

/* Clicks around the sheet reach the page. Mobile Safari only pans from a scroller that accepts
   touches itself, so there the scroller's clip lets them through at rest. */
@supports not (-webkit-touch-callout: none) {
  [data-truesheet-scroll] {
    pointer-events: none;
  }

  [data-truesheet-drawer] {
    pointer-events: auto;
  }
}

[data-truesheet-snap] {
  position: absolute;
  width: 1px;
  height: 1px;
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

[data-truesheet-snapping='hold'] > [data-truesheet-snap='near'],
[data-truesheet-snapping='exit'] > [data-truesheet-snap],
[data-truesheet-snap='exit'] {
  scroll-snap-align: none;
}

[data-truesheet-snapping='exit'] > [data-truesheet-snap='exit'] {
  top: 0;
  scroll-snap-align: start;
}

[data-truesheet-scroll='live']::after {
  content: '';
  display: block;
  height: calc(100% + var(--sheet-max) + var(--sheet-gap) - var(--sheet-origin));
}

/* Always as tall as the largest detent. The part below the bottom edge is out of view.
   Containment keeps layout changes inside from reaching the scroller. When one does after a finger
   stops the sheet on its way to a detent, Safari jumps to that detent. */
[data-truesheet-drawer] {
  contain: layout size;
  position: absolute;
  top: calc(100% - var(--sheet-below) - var(--sheet-origin));
  left: var(--sheet-shadow);
  right: var(--sheet-shadow);
  height: var(--sheet-max);
  will-change: transform;
}

/* A detached sheet shows its bottom edge. It floats as a whole at its lowest detent, and
   the scroller clips it above that. */
[data-truesheet-detached]:not([data-truesheet-raised]) > [data-truesheet-drawer] {
  height: var(--sheet-min);
}

[data-truesheet-body] {
  position: absolute;
  inset: 0 0 auto;
  height: var(--sheet-height);
}

/* The body's height can be a frame late. While it moves, extend a list below it so its rows
   don't end early. The padding cancels out the margin, so nothing else moves. */
[data-truesheet-moving] [data-truesheet-body] {
  --truesheet-bleed: 100vh;
}

[data-truesheet-moving] [data-truesheet-body] [data-truesheet-list] {
  margin-bottom: calc(-1 * var(--truesheet-bleed));
}

[data-truesheet-footer-track] {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  pointer-events: none;
}

[data-truesheet-footer] {
  position: sticky;
  bottom: calc(var(--sheet-gap) + var(--sheet-below));
  height: 0;
}

[data-truesheet-footer] > div {
  position: absolute;
  inset: auto 0 0;
  pointer-events: auto;
}

[data-truesheet-handle]::before {
  content: '';
  position: absolute;
  inset: 50% auto auto 50%;
  width: max(100%, 44px);
  height: max(100%, 44px);
  transform: translate(-50%, -50%);
}

[data-truesheet-overlay] {
  touch-action: none;
  will-change: opacity;
}

[data-truesheet-wrapper][data-open='true'][data-animated='true'] {
  animation: truesheet-enter var(--sheet-transition) backwards;
}

[data-truesheet-wrapper][data-open='false'] {
  animation: truesheet-exit var(--sheet-transition) forwards;
}

[data-truesheet-overlay][data-open='true'][data-animated='true'] {
  animation: truesheet-fade-in var(--sheet-transition) backwards;
}

[data-truesheet-overlay][data-open='false'] {
  animation: truesheet-fade-out var(--sheet-transition) forwards;
}

@keyframes truesheet-enter {
  from {
    transform: translateY(var(--sheet-travel, 100%));
  }
}
@keyframes truesheet-exit {
  from {
    transform: var(--sheet-exit-from, none);
  }
  to {
    transform: translateY(var(--sheet-travel, 100%));
  }
}
@keyframes truesheet-fade-in {
  from {
    opacity: 0;
  }
}
@keyframes truesheet-fade-out {
  to {
    opacity: 0;
  }
}

@supports (height: 100dvh) {
  [data-truesheet-wrapper] {
    --sheet-viewport: 100dvh;
  }
}

[data-truesheet-selecting],
[data-truesheet-scroll-locked] [data-truesheet-scrollable] {
  overflow-y: hidden !important;
}

@media (pointer: fine) {
  [data-truesheet-handle] {
    cursor: grab;
  }
}
`;

export const canAdoptStyles = () =>
  typeof document !== 'undefined' && 'adoptedStyleSheets' in document;

let sheet: CSSStyleSheet | undefined;

// A content security policy can block inline <style> elements, but not adopted sheets.
export const adoptDrawerStyles = () => {
  if (!canAdoptStyles()) return;
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(drawerStyles);
  }
  if (!document.adoptedStyleSheets.includes(sheet)) {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
};
