/**
 * A screen of phone size: narrow, or low and used with a finger (a phone held sideways). The layout for it is in
 * styles/phone.css, which asks the same question; on any other screen nothing here changes anything.
 */
import { useSyncExternalStore } from 'react';

export const PHONE_QUERY = '(max-width: 640px), (max-height: 480px) and (pointer: coarse)';

const query = (): MediaQueryList | undefined => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : undefined);

export function onPhone(): boolean {
  return query()?.matches ?? false;
}
function subscribe(tell: () => void): () => void {
  const q = query();
  q?.addEventListener?.('change', tell);
  return () => q?.removeEventListener?.('change', tell);
}
export function useOnPhone(): boolean {
  return useSyncExternalStore(subscribe, onPhone, () => false);
}

/**
 * Safari on an iPhone enlarges the whole page when a field with small letters is tapped and leaves it enlarged.
 * With this it does not; two fingers still enlarge the page there as always. Other browsers do not need it (and
 * on Android it would switch enlarging off).
 */
export function keepPageSizeInSafari(): void {
  if (typeof navigator === 'undefined' || !/iPhone|iPod/.test(navigator.userAgent)) return;
  const meta = document.querySelector('meta[name="viewport"]');
  const now = meta?.getAttribute('content') ?? '';
  if (meta && !/maximum-scale/.test(now)) meta.setAttribute('content', `${now}, maximum-scale=1`);
}
