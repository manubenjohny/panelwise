/**
 * A stand-in for a browser page, for tests that mount a component with `react-dom/client` and use it: no DOM
 * library is installed. It holds the elements React makes, their attributes, properties, style and text, so
 * a test can find an element by its test id, read what it shows, and call the handler a click or a change
 * would reach. Nothing is laid out or painted: every element says it is 640 × 480.
 *
 *     const page = installStandInPage();
 *     const root = createRoot(page.container);
 *     root.render(<Dialog />);
 *     await page.until(() => page.find('done'));
 *     page.fire('done', 'onClick');
 *
 * Call `vi.unstubAllGlobals()` afterward.
 */
import { vi } from 'vitest';

type Handler = (event: Record<string, unknown>) => void;

export class StandInNode {
  parentNode: StandInNode | null = null;
  childNodes: StandInNode[] = [];
  attributes = new Map<string, string>();
  style: Record<string, unknown> = {
    setProperty(this: Record<string, unknown>, name: string, value: string) {
      this[name] = value;
    },
    removeProperty(this: Record<string, unknown>, name: string) {
      delete this[name];
    },
  };
  nodeValue: string | null = null;
  innerHTML = '';
  clientWidth = 640;
  clientHeight = 480;
  private held: unknown;
  private chosen = false;
  [key: string]: unknown;

  constructor(
    readonly ownerDocument: unknown,
    readonly nodeType: number,
    readonly nodeName: string,
    readonly namespaceURI = 'http://www.w3.org/1999/xhtml',
  ) {
    if (nodeType === 3) this.nodeValue = '';
  }
  get tagName(): string {
    return this.nodeName;
  }
  get firstChild(): StandInNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): StandInNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): StandInNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get previousSibling(): StandInNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) - 1] ?? null;
  }
  /** The value of a field: what was set last, else its attribute. */
  get value(): unknown {
    return this.held ?? this.attributes.get('value') ?? '';
  }
  set value(v: unknown) {
    this.held = v;
  }
  /** Whether an option is the chosen one. Choosing it lets the other options of its select go, as a browser does. */
  get selected(): boolean {
    return this.chosen;
  }
  set selected(on: boolean) {
    if (on) {
      let select = this.parentNode;
      while (select && select.nodeName !== 'SELECT') select = select.parentNode;
      if (select && !select.attributes.has('multiple')) for (const o of select.options) o.chosen = false;
    }
    this.chosen = on === true;
  }
  /** The options of a select. */
  get options(): StandInNode[] {
    return this.all().filter((n) => n.nodeName === 'OPTION');
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? '') : this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(text: string) {
    if (this.nodeType === 3) {
      this.nodeValue = text;
      return;
    }
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (text) {
      const t = new StandInNode(this.ownerDocument, 3, '#text');
      t.nodeValue = text;
      this.appendChild(t);
    }
  }
  appendChild(child: StandInNode): StandInNode {
    return this.insertBefore(child, null);
  }
  insertBefore(child: StandInNode, before: StandInNode | null): StandInNode {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    if (at < 0) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: StandInNode): StandInNode {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  contains(node: StandInNode | null): boolean {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  setAttributeNS(_ns: string | null, name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  removeAttributeNS(_ns: string | null, name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  /** Counted, like `click`: a test can tell that a field was given the cursor. */
  focus(): void {
    this.focused = ((this.focused as number | undefined) ?? 0) + 1;
  }
  blur(): void {}
  /** Selecting the text of a field, counted. */
  select(): void {
    this.textSelected = ((this.textSelected as number | undefined) ?? 0) + 1;
  }
  click(): void {
    this.clicked = ((this.clicked as number | undefined) ?? 0) + 1;
  }
  /** This element and everything in it, in the order of the page. */
  all(): StandInNode[] {
    return [this as StandInNode, ...this.childNodes.flatMap((c) => c.all())];
  }
  /** The props React gave this element last, with its handlers. */
  get props(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? (this[key] as Record<string, unknown>) : {};
  }
}

export interface StandInPage {
  container: StandInNode;
  /** The element with this test id, or undefined. */
  find: (testId: string) => StandInNode | undefined;
  /** Every element whose test id starts with this. */
  findAll: (testIdStart: string) => StandInNode[];
  /** The text of the element with this test id; '' when it is not there. */
  text: (testId?: string) => string;
  /** Calls a handler of the element with this test id, as the event would. */
  fire: (testId: string, handler: string, event?: Record<string, unknown>) => void;
  /** Waits until `check` gives something, letting timers and React run. Throws after about four seconds. */
  until: <T>(check: () => T | undefined | null | false | '', what?: string) => Promise<T>;
}

export interface StandInOptions {
  /**
   * True: updates are drawn inside React's `act`, and the window's timers never fire (for a test that drives
   * the store and must not depend on the clock). Default: React works as in a browser, with real timers.
   */
  act?: boolean;
}

export function installStandInPage(options: StandInOptions = {}): StandInPage {
  const noop = (): void => {};
  let timer = 0;
  const document: Record<string, unknown> = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
    body: null,
    title: '',
    documentElement: { setAttribute: noop, style: {} },
    createElement: (name: string) => new StandInNode(document, 1, name.toUpperCase()),
    createElementNS: (ns: string, name: string) => new StandInNode(document, 1, name, ns),
    createTextNode: (text: string) => {
      const t = new StandInNode(document, 3, '#text');
      t.nodeValue = text;
      return t;
    },
  };
  class FakeIFrame {}
  /** Who listens on the window, by kind of event. */
  const heard = new Map<string, Set<(event: unknown) => void>>();
  const window: Record<string, unknown> = {
    document,
    HTMLIFrameElement: FakeIFrame,
    addEventListener: (type: string, fn: (event: unknown) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (event: unknown) => void) => void heard.get(type)?.delete(fn),
    dispatchEvent: (event: { type: string }) => {
      for (const fn of [...(heard.get(event.type) ?? [])]) fn(event);
      return true;
    },
    setTimeout: options.act ? () => ++timer : (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: options.act ? noop : (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 1),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    location: { search: '', hash: '', hostname: 'panelwise.test', pathname: '/', href: 'http://panelwise.test/' },
    history: { replaceState: noop },
    innerWidth: 1440,
    innerHeight: 900,
    event: undefined,
  };
  document.defaultView = window;
  const store = new Map<string, string>();
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('indexedDB', undefined);
  // Without `act`, React works as it does in a browser: updates are drawn when its own scheduler gets to them.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', options.act === true);

  const container = new StandInNode(document, 1, 'DIV');
  const find = (testId: string): StandInNode | undefined => container.all().find((n) => n.attributes.get('data-testid') === testId);
  return {
    container,
    find,
    findAll: (start) => container.all().filter((n) => n.attributes.get('data-testid')?.startsWith(start)),
    text: (testId) => (testId === undefined ? container.textContent : (find(testId)?.textContent ?? '')),
    fire: (testId, handler, event = {}) => {
      const node = find(testId);
      const fn = node?.props[handler] as Handler | undefined;
      if (!node || typeof fn !== 'function') throw new Error(`There is no ${handler} on "${testId}"`);
      fn({ target: node, currentTarget: node, preventDefault: noop, stopPropagation: noop, nativeEvent: { stopPropagation: noop }, ...event });
    },
    until: async (check, what = 'what was waited for') => {
      for (let i = 0; i < 800; i++) {
        const got = check();
        if (got) return got;
        await new Promise((done) => setTimeout(done, 5));
      }
      throw new Error(`Never happened: ${what}`);
    },
  };
}
