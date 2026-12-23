/// <reference lib="dom" />

export const FOOTER_INSET = '--truesheet-footer-inset';

// Set while a list extends below the sheet's body. See drawerStyles.
const BLEED = '--truesheet-bleed';

export const getVisibleHeight = (scrollable: HTMLElement) =>
  scrollable.offsetHeight +
  Math.min(0, Number.parseFloat(getComputedStyle(scrollable).marginBottom) || 0);

// The list that fills the content down to its bottom edge
function findList(content: HTMLElement | null) {
  let node = content;
  while (
    node &&
    !(node.firstElementChild && /auto|scroll/.test(getComputedStyle(node).overflowY))
  ) {
    node = node.lastElementChild as HTMLElement | null;
  }
  if (!node) return null;
  const bottom = node.getBoundingClientRect().top + getVisibleHeight(node);
  return Math.abs(bottom - content!.getBoundingClientRect().bottom) < 1 ? node : null;
}

interface SheetLayoutOptions {
  drawer: HTMLElement;
  layout: HTMLElement;
  getContent: () => HTMLElement | null;
  getHeader: () => HTMLElement | null;
  getFooter: () => HTMLElement | null;
  getScrollable: () => HTMLElement | null;
  absoluteHeader: boolean;
  absoluteFooter: boolean;
  footerInsetAdjustment: boolean;
  measureContent: boolean;
  onHeightChange: (height: number) => void;
  measureHeights: () => void;
}

// A cloned iframe loads its page again under the same name, so embeds that look
// themselves up by name, such as Stripe Elements, fail in the copy. An empty
// `srcdoc` takes precedence over `src`, so the copy loads a blank page and keeps
// `src` for styles that select on it. It drops `name`, and gains `srcdoc` if it
// had none.
function cloneForMeasurement(content: HTMLElement) {
  // Pages that require Trusted Types reject a plain string for `srcdoc`.
  const emptySrcdoc =
    (globalThis as { trustedTypes?: { emptyHTML: string } }).trustedTypes?.emptyHTML ?? '';
  const clone = content.cloneNode(true) as HTMLElement;
  for (const iframe of clone.querySelectorAll('iframe')) {
    iframe.setAttribute('srcdoc', emptySrcdoc);
    iframe.removeAttribute('name');
  }
  return clone;
}

export function observeSheetLayout({
  drawer,
  layout,
  getContent,
  getHeader,
  getFooter,
  getScrollable,
  absoluteHeader,
  absoluteFooter,
  footerInsetAdjustment,
  measureContent,
  onHeightChange,
  measureHeights,
}: SheetLayoutOptions) {
  let frame = 0;
  let disposed = false;
  let width = -1;
  let height = -1;
  let scroller: HTMLElement | null = null;
  let list: HTMLElement | null = null;
  let originalPadding = '';
  let insetPadding = '';
  let appliedInset = 0;
  let contentChanged = true;
  const observed = new Set<Element>();

  // This tree has no viewport constraint or injected footer inset. Its resize
  // observer catches intrinsic changes without observing the live flex layout.
  const measurement = measureContent ? document.createElement('div') : null;
  if (measurement) {
    Object.assign(measurement.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      display: 'flex',
      flexDirection: 'column',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    measurement.style.setProperty(FOOTER_INSET, '0px');
    measurement.inert = true;
    measurement.setAttribute('aria-hidden', 'true');
    measurement.setAttribute('data-truesheet-measure', '');
    drawer.appendChild(measurement);
  }

  const measure = () => {
    if (!measurement?.isConnected) return;
    if (width !== layout.clientWidth) {
      width = layout.clientWidth;
      measurement.style.width = `${width}px`;
    }
    if (contentChanged) {
      // A virtualized list replaces rows as it scrolls. While both the measured
      // content and live rows exceed the viewport, the auto detent stays capped.
      const rows = scroller?.firstElementChild;
      const capped =
        rows &&
        rows.clientHeight >= window.innerHeight &&
        measurement.offsetHeight >= window.innerHeight;
      if (!capped) {
        const content = getContent();
        if (content) measurement.replaceChildren(cloneForMeasurement(content));
        contentChanged = false;
      }
    }
    const headerHeight = absoluteHeader ? 0 : (getHeader()?.offsetHeight ?? 0);
    const footerHeight =
      !absoluteFooter || (footerInsetAdjustment && scroller) ? (getFooter()?.offsetHeight ?? 0) : 0;
    const next = measurement.offsetHeight + headerHeight + footerHeight;
    if (height === next) return;
    height = next;
    onHeightChange(next);
  };

  const updateInset = () => {
    let inset = 0;
    const footer = getFooter();
    if (footerInsetAdjustment && scroller && footer) {
      let bottom = scroller.offsetTop + getVisibleHeight(scroller);
      let parent = scroller.offsetParent;
      while (parent instanceof HTMLElement && parent !== layout) {
        bottom += parent.offsetTop;
        parent = parent.offsetParent;
      }
      if (parent === layout) {
        inset = Math.min(
          footer.offsetHeight,
          Math.max(0, bottom - (layout.clientHeight - footer.offsetHeight))
        );
      }
    }
    if (inset === appliedInset) return;
    appliedInset = inset;
    layout.style.setProperty(FOOTER_INSET, `${inset}px`);
  };

  const refresh = () => {
    // Everything measures 0 on a hidden screen
    if (!layout.clientWidth) return;
    updateInset();
    measure();
    measureHeights();
  };

  const resizeObserver = new ResizeObserver(refresh);
  const measurementObserver = new ResizeObserver(refresh);
  if (measurement) measurementObserver.observe(measurement);

  const resetList = () => {
    list?.removeAttribute('data-truesheet-list');
    if (list && list.style.paddingBottom === insetPadding) {
      list.style.paddingBottom = originalPadding;
    }
  };

  const sync = () => {
    if (disposed) return;
    const nextScroller = getScrollable();
    if (nextScroller !== scroller) {
      contentChanged = true;
      scroller?.removeAttribute('data-truesheet-scrollable');
      scroller = nextScroller;
      scroller?.setAttribute('data-truesheet-scrollable', '');
    }
    const nextList = scroller ?? findList(getContent());
    if (nextList !== list) {
      resetList();
      list = nextList;
      list?.setAttribute('data-truesheet-list', '');
      insetPadding = '';
    }
    if (list && (!insetPadding || list.style.paddingBottom !== insetPadding)) {
      originalPadding = list.style.paddingBottom;
      const base = getComputedStyle(list).paddingBottom;
      insetPadding = `calc(${base} + var(${FOOTER_INSET}, 0px) + var(${BLEED}, 0px))`;
      list.style.paddingBottom = insetPadding;
      insetPadding = list.style.paddingBottom;
    }

    const nodes = new Set<Element>([layout]);
    for (const node of [
      getHeader(),
      getFooter(),
      scroller,
      measurement && scroller?.firstElementChild,
      // The sheet caps the content's own height, so only its children show that it changed
      ...(getContent()?.children ?? []),
    ]) {
      if (node) nodes.add(node);
    }
    for (const node of observed) {
      if (!nodes.has(node)) {
        resizeObserver.unobserve(node);
        observed.delete(node);
      }
    }
    for (const node of nodes) {
      if (!observed.has(node)) {
        resizeObserver.observe(node);
        observed.add(node);
      }
    }

    refresh();
  };

  const mutationObserver = new MutationObserver((mutations) => {
    const changed = mutations.some(
      (mutation) => mutation.target !== layout || mutation.type === 'childList'
    );
    if (!changed) return;
    if (measurement && !contentChanged) {
      const content = getContent();
      contentChanged = mutations.some(({ target }) => content?.contains(target));
    }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  });

  sync();
  mutationObserver.observe(layout, {
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['style', 'class'],
    subtree: true,
  });
  const footer = getFooter();
  if (footer) {
    mutationObserver.observe(footer, { childList: true, characterData: true, subtree: true });
  }

  return {
    measure,
    disconnect: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      measurementObserver.disconnect();
      resetList();
      scroller?.removeAttribute('data-truesheet-scrollable');
      layout.style.removeProperty(FOOTER_INSET);
      measurement?.remove();
    },
  };
}
