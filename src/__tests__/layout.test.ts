import { observeSheetLayout } from '../web/layout';

const iframe = (attributes: Record<string, string>, offsetHeight = 0) => ({
  attributes: { ...attributes },
  offsetHeight,
  style: {} as Record<string, string>,
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  },
  removeAttribute(name: string) {
    delete this.attributes[name];
  },
});
type MockIframe = ReturnType<typeof iframe>;

interface MockTree {
  iframes: MockIframe[];
  querySelectorAll: () => MockIframe[];
  cloneNode: () => MockTree;
}

const tree = (iframes: MockIframe[]): MockTree => ({
  iframes,
  querySelectorAll: () => iframes,
  cloneNode: () => tree(iframes.map((live) => iframe(live.attributes))),
});

let copy: MockTree | null;
const measureHeights = jest.fn();

beforeEach(() => {
  copy = null;
  measureHeights.mockClear();
  global.document = {
    createElement: () => ({
      isConnected: true,
      offsetHeight: 0,
      style: { setProperty: jest.fn() },
      setAttribute: jest.fn(),
      remove: jest.fn(),
      replaceChildren: (next: MockTree) => {
        copy = next;
      },
    }),
  } as unknown as Document;
  global.getComputedStyle = (() => ({
    paddingBottom: '0px',
  })) as unknown as typeof getComputedStyle;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  global.MutationObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof MutationObserver;
});

function observeContent(content: MockTree, scroller: HTMLElement | null = null, clientWidth = 390) {
  return observeSheetLayout({
    drawer: { appendChild: jest.fn() } as unknown as HTMLElement,
    layout: {
      clientWidth,
      style: { setProperty: jest.fn(), removeProperty: jest.fn() },
    } as unknown as HTMLElement,
    getContent: () => content as unknown as HTMLElement,
    getHeader: () => null,
    getFooter: () => null,
    getScrollable: () => scroller,
    absoluteHeader: false,
    absoluteFooter: false,
    footerInsetAdjustment: false,
    measureContent: true,
    onHeightChange: jest.fn(),
    measureHeights,
  });
}

function measureIframe(live: MockIframe) {
  observeContent(tree([live]));
  return copy!.iframes[0]!;
}

describe('web content measurement', () => {
  it('skips virtualized row changes until the list can fit the viewport again', () => {
    const rows = { clientHeight: 1500 };
    const scroller = { firstElementChild: rows, setAttribute: jest.fn(), style: {} };
    const content = { ...tree([]), contains: () => true };
    const measurement = document.createElement('div');
    const mutate = jest.fn();
    const { innerHeight } = window;
    jest.useFakeTimers();
    try {
      Object.assign(window, { innerHeight: 800 });
      global.document.createElement = jest.fn(() => measurement);
      global.MutationObserver = class {
        constructor(callback: MutationCallback) {
          mutate.mockImplementation(callback);
        }
        observe() {}
      } as unknown as typeof MutationObserver;
      const observer = observeContent(content, scroller as unknown as HTMLElement);
      const first = copy;
      expect(first).not.toBeNull();
      Object.assign(measurement, { offsetHeight: 1500 });
      mutate([{ type: 'childList', target: rows }]);
      jest.runOnlyPendingTimers();
      expect(copy).toBe(first);
      rows.clientHeight = 400;
      observer.measure();
      expect(copy).not.toBe(first);
    } finally {
      Object.assign(window, { innerHeight });
      jest.useRealTimers();
    }
  });

  it('measures iframes on a blank page that keeps their src for styles', () => {
    const measured = measureIframe(
      iframe({ class: 'embed', src: 'https://embed.test/v', srcdoc: '<p></p>', name: 'embed' })
    );

    expect(measured.attributes).toEqual({
      class: 'embed',
      src: 'https://embed.test/v',
      srcdoc: '',
    });
  });

  it('measures an iframe with only a src on a blank page', () => {
    const measured = measureIframe(iframe({ src: 'https://embed.test/v' }));

    expect(measured.attributes).toEqual({ src: 'https://embed.test/v', srcdoc: '' });
  });

  it('blanks srcdoc with the Trusted Types empty HTML, which pages requiring them accept', () => {
    const emptyHTML = { toString: () => '' };
    Object.assign(globalThis, { trustedTypes: { emptyHTML } });
    try {
      const measured = measureIframe(iframe({ src: 'https://embed.test/v' }));

      expect(measured.attributes.srcdoc).toBe(emptyHTML);
    } finally {
      delete (globalThis as { trustedTypes?: unknown }).trustedTypes;
    }
  });

  it('leaves iframe sizes to styles instead of the live iframe, which follows the sheet', () => {
    const measured = measureIframe(iframe({ srcdoc: '<p></p>' }, 357));

    expect(measured.style).toEqual({});
  });
});

it('measures the peek again when a child resizes, as the sheet caps the content itself', () => {
  const observed: unknown[] = [];
  const callbacks: (() => void)[] = [];
  global.ResizeObserver = class {
    constructor(callback: () => void) {
      callbacks.push(callback);
    }
    observe(node: unknown) {
      observed.push(node);
    }
  } as unknown as typeof ResizeObserver;
  const child = {};
  const content = { ...tree([]), children: [child] };
  observeContent(content);
  expect(observed).toContain(child);
  measureHeights.mockClear();
  callbacks[0]!();
  expect(measureHeights).toHaveBeenCalledTimes(1);
});

it('keeps the heights it measured while the screen is hidden', () => {
  observeContent(tree([]), null, 0);
  expect(measureHeights).not.toHaveBeenCalled();
  expect(copy).toBeNull();
});

describe('web list detection', () => {
  const element = (overflowY: string, bottom: number, child: object | null = null) => ({
    ...tree([]),
    overflowY,
    offsetHeight: bottom,
    firstElementChild: child,
    lastElementChild: child,
    getBoundingClientRect: () => ({ top: 0, bottom }),
    setAttribute: jest.fn(),
    removeAttribute: jest.fn(),
    style: { paddingBottom: '' },
  });
  const rows = element('visible', 900);

  beforeEach(() => {
    global.getComputedStyle = ((node: { overflowY: string }) => ({
      overflowY: node.overflowY,
      paddingBottom: '8px',
      marginBottom: '0px',
    })) as unknown as typeof getComputedStyle;
  });

  it('extends a scroll view without a `scrollableRef` but never locks it', () => {
    const list = element('auto', 400, rows);
    const content = element('visible', 400, element('visible', 400, list));
    const observer = observeContent(content);
    expect(list.setAttribute.mock.calls).toEqual([['data-truesheet-list', '']]);
    expect(list.style.paddingBottom).toContain('calc(8px + ');
    observer.disconnect();
    expect(list.removeAttribute).toHaveBeenCalledWith('data-truesheet-list');
    expect(list.style.paddingBottom).toBe('');
  });

  it.each([
    { name: 'a list above the bottom edge', node: element('auto', 380, rows) },
    { name: 'a text area', node: element('auto', 400) },
    { name: 'content that does not scroll', node: element('visible', 400, rows) },
  ])('leaves $name alone', ({ node }) => {
    observeContent(element('visible', 400, node));
    expect(node.setAttribute).not.toHaveBeenCalled();
    expect(node.style.paddingBottom).toBe('');
  });
});
