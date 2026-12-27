/**
 * A drawing (SVG text) on screen. When it changes, only the parts that differ are touched: the
 * other panels of a figure, and pictures already loaded, stay as they are.
 */
import { useLayoutEffect, useRef, type HTMLAttributes } from 'react';

function sameAttributes(old: Element, next: Element): void {
  for (const a of Array.from(next.attributes)) {
    if (old.getAttribute(a.name) !== a.value) old.setAttributeNS(a.namespaceURI, a.name, a.value);
  }
  if (old.attributes.length !== next.attributes.length) {
    for (const a of Array.from(old.attributes)) if (!next.hasAttribute(a.name)) old.removeAttributeNode(a);
  }
}

/** Make `old` hold what `next` holds, keeping every node that can stay. */
function sameChildren(old: Node, next: Node): void {
  let o = old.firstChild;
  let n = next.firstChild;
  while (n) {
    const nextN = n.nextSibling;
    if (!o) {
      old.appendChild(n);
    } else {
      const nextO = o.nextSibling;
      if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) {
        old.replaceChild(n, o);
      } else if (n instanceof Element) {
        sameAttributes(o as Element, n);
        sameChildren(o, n);
      } else if (o.nodeValue !== n.nodeValue) {
        o.nodeValue = n.nodeValue;
      }
      o = nextO;
    }
    n = nextN;
  }
  while (o) {
    const nextO = o.nextSibling;
    old.removeChild(o);
    o = nextO;
  }
}

export function Drawing({ markup, ...rest }: { markup: string } & HTMLAttributes<HTMLDivElement> & { 'data-testid'?: string }) {
  const host = useRef<HTMLDivElement>(null);
  // React writes the first drawing; later ones are worked in below.
  const first = useRef({ __html: markup });
  const shown = useRef(markup);
  useLayoutEffect(() => {
    if (!host.current || shown.current === markup) return;
    shown.current = markup;
    // A template's content is not on the page: nothing in it loads.
    const next = document.createElement('template');
    next.innerHTML = markup;
    sameChildren(host.current, next.content);
  }, [markup]);
  return <div ref={host} {...rest} dangerouslySetInnerHTML={first.current} />;
}
