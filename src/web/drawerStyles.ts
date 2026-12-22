export const drawerStyles = /* css */ `
[data-truesheet-wrapper] {
  position: fixed;
  left: 0;
  right: 0;
  pointer-events: none;
}

/* Follows the drawer's stacking transform so the clipped hit area moves with it. */
@property --sheet-shift {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}

/* Mobile browsers need the scrollport itself to accept touches. Clip its hit
   area so the page stays interactive behind an undimmed sheet. */
[data-truesheet-scroll] {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  clip-path: inset(
    calc(100% - var(--truesheet-reveal) + var(--sheet-shift, 0px)) 0
      clamp(0px, var(--truesheet-reveal) - var(--sheet-min), var(--sheet-gap))
  );
  transition: --sheet-shift var(--sheet-transition);
  scroll-snap-type: y mandatory;
  overflow-x: hidden;
  overflow-anchor: none;
  overscroll-behavior-y: none;
  scrollbar-width: none;
}

[data-truesheet-scroll]::-webkit-scrollbar {
  display: none;
}

[data-truesheet-snap] {
  top: 0;
  position: absolute;
  width: 1px;
  height: 1px;
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

[data-truesheet-hold] > [data-truesheet-snap='far'],
[data-truesheet-hold='active'] > [data-truesheet-snap='near'] {
  scroll-snap-align: none;
}

/* The scroll range is independent of the card. Keep both card edges in
   the same frame even when the compositor scrolls ahead of layout. The
   extra viewport above the largest detent is rubber band travel. */
[data-truesheet-scroll='live']::after {
  content: '';
  display: block;
  height: calc(var(--sheet-max) + var(--sheet-gap) + 100%);
}

[data-truesheet-track] {
  position: sticky;
  top: 0;
  height: 100%;
  overflow: clip;
}

[data-truesheet-size] {
  position: absolute;
  inset: calc(100% - var(--truesheet-reveal)) 0 var(--sheet-gap);
  min-height: var(--sheet-min);
}

/* Keep the hit area and both edges in sync with the stack transform. */
[data-truesheet-resizing] {
  transition: clip-path var(--sheet-transition);
}

[data-truesheet-resizing] [data-truesheet-size] {
  transition: top var(--sheet-transition), bottom var(--sheet-transition),
    min-height var(--sheet-transition);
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
}

[data-truesheet-wrapper][data-open='true'][data-animated='true'] {
  animation: truesheet-enter var(--sheet-transition);
}

[data-truesheet-wrapper][data-open='false'] {
  animation: truesheet-exit var(--sheet-transition) forwards;
}

[data-truesheet-overlay][data-open='true'][data-animated='true'] {
  animation: truesheet-fade-in var(--sheet-transition);
}

[data-truesheet-overlay][data-open='false'] {
  animation: truesheet-fade-out var(--sheet-transition) forwards;
}

@keyframes truesheet-enter {
  from {
    transform: translateY(100%);
  }
}
@keyframes truesheet-exit {
  from {
    transform: var(--sheet-exit-from, none);
  }
  to {
    transform: translateY(100%);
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
  /* Chrome can start snapping before the first wheel event reaches the listener. */
  [data-truesheet-scroll]:has(> [data-truesheet-snap='active']:first-child) {
    scroll-snap-type: none;
  }

  [data-truesheet-handle] {
    cursor: grab;
  }
  [data-truesheet-drawer] {
    -webkit-user-select: none;
    user-select: none;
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
