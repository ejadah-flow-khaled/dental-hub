/**
 * The demo tour (docs/DEMO-TOUR.md): the step bar tells a screen what to open, through this small note in the session storage of the tab.
 * A screen reads its part once (takeFocus) when it opens or when the address changes, then forgets it, so a normal visit is never affected.
 */
const KEY = 'dh-tour-focus';
const read = (): Record<string, string> => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { return {}; } };
export function setFocus(f: Record<string, string>) { try { sessionStorage.setItem(KEY, JSON.stringify(f)); } catch { /* the step still navigates */ } }
export function takeFocus(k: string): string | null {
  const f = read(), v = f[k];
  if (v === undefined) return null;
  delete f[k]; try { sessionStorage.setItem(KEY, JSON.stringify(f)); } catch { /* ignore */ }
  return v;
}
