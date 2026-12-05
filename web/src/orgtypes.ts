/**
 * What the caller's organisation type may see: the menu pages and the tabs that differ by type. The list lives on the server
 * (server/src/core/orgtypes.ts, the same list the server enforces) and is read once per organisation from GET /api/org-types.
 */
import { useEffect, useState } from 'react';
import { api } from './lib';

export type OrgRules = { type: string | null; menu: string[]; tabs: Record<string, string[]>; named: Record<string, string[]> };
const cache = new Map<string, Promise<OrgRules>>();
export function loadOrgRules(orgId: string): Promise<OrgRules> {
  if (!cache.has(orgId)) cache.set(orgId, api<OrgRules>('/api/org-types').catch((e) => { cache.delete(orgId); throw e; }));
  return cache.get(orgId)!;
}
/** The rules of the current organisation, or null while they load (then nothing that depends on the type is shown). */
export function useOrgRules(orgId?: string): OrgRules | null {
  const [rules, setRules] = useState<OrgRules | null>(null);
  useEffect(() => { let live = true; setRules(null); if (orgId) loadOrgRules(orgId).then((r) => live && setRules(r)).catch(() => undefined); return () => { live = false; }; }, [orgId]);
  return rules;
}
/** The menu page a path belongs to: /patients/123 belongs to /patients, /invoices/9 to /finances. */
export const pageOf = (path: string) => (path.startsWith('/invoices') ? '/finances' : '/' + (path.split('/')[1] ?? ''));
/** Keeps the tabs of a page that the organisation type may see; a tab the list does not name follows its page. */
export function tabsFor(rules: OrgRules | null, page: string, all: string[]): string[] {
  if (!rules) return [];
  const named = rules.named[page] ?? [], open = rules.tabs[page] ?? []; return all.filter((t) => !named.includes(t) || open.includes(t));
}
