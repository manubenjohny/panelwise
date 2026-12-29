/**
 * A drawing (SVG text) on screen. When it changes, only the parts that differ are touched: the
 * other panels of a figure, and pictures already loaded, stay as they are.
 */
import { useLayoutEffect, useRef, type HTMLAttributes } from 'react';

/**
 * Give `old` the attributes of `next`. Names and values are read as plain text: an attribute's
 * own object is asked for only when its value differs, which keeps a graph of tens of thousands
 * of points (each a node with several attributes) quick to bring up to date.
 */
function sameAttributes(old: Element, next: Element): void {
  const names = next.getAttributeNames();
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const value = next.getAttribute(name) ?? '';
    if (old.getAttribute(name) !== value) {
      old.setAttributeNS(next.getAttributeNode(name)?.namespaceURI ?? null, name, value);
    }
  }
  if (old.attributes.length !== names.length) {
    for (const name of old.getAttributeNames()) if (!next.hasAttribute(name)) old.removeAttribute(name);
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
      } else if (n.nodeType === 1) {
        sameAttributes(o as Element, n as Element);
        if (o.firstChild || n.firstChild) sameChildren(o, n);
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
