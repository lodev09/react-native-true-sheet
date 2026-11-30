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

beforeEach(() => {
  copy = null;
  global.document = {
    createElement: () => ({
      isConnected: true,
      offsetHeight: 0,
      style: { setProperty: jest.fn() },
      setAttribute: jest.fn(),
      replaceChildren: (next: MockTree) => {
        copy = next;
      },
    }),
  } as unknown as Document;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  global.MutationObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof MutationObserver;
});

function measureIframe(live: MockIframe) {
  observeSheetLayout({
    drawer: { appendChild: jest.fn() } as unknown as HTMLElement,
    layout: { clientWidth: 390, style: { setProperty: jest.fn() } } as unknown as HTMLElement,
    getContent: () => tree([live]) as unknown as HTMLElement,
    getHeader: () => null,
    getFooter: () => null,
    getScrollable: () => null,
    absoluteHeader: false,
    absoluteFooter: false,
    footerInsetAdjustment: false,
    measureContent: true,
    onHeightChange: jest.fn(),
  });
  return copy!.iframes[0]!;
}

describe('web content measurement', () => {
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
