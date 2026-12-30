/**
 * Every project the user may see, for the project list and the project pickers. `/api/pov` answers one page at a time (at most 100), so this asks
 * until there is no more. Asking once showed only the newest 50, and nothing said so (owner, 2026-12-30).
 */
const PAGE = 100;
const MAX_PAGES = 100;

export async function fetchAllPovs<T extends { id: string }>(filter: Record<string, string> = {}, get: (url: string) => Promise<Response> = (url) => fetch(url)): Promise<T[]> {
  const all = new Map<string, T>();   // by id: a project created while the pages are read moves the others along by one
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await get(`/api/pov?${new URLSearchParams({ ...filter, limit: String(PAGE), offset: String(page * PAGE) })}`);
    if (!res.ok) throw new Error('Failed to fetch POVs');
    const body = await res.json() as { data?: T[]; pagination?: { hasMore?: boolean } };
    const rows = body.data ?? [];
    for (const p of rows) if (!all.has(p.id)) all.set(p.id, p);
    if (!body.pagination?.hasMore || !rows.length) break;
  }
  return [...all.values()];
}
