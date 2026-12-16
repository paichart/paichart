/**
 * platform-service — the ONE definition of "a service the PLATFORM registered" (2026-12-15, moved here from the DAS allow-list capture so
 * that the move 1b D11 carry asks the same question the DAS allow list asks; MOVE1B-D11-RENDER-DESIGN.md § Carry, sec-ops F6).
 *
 * A registered service row (`mcp_tools`) is the platform's when it is OWNERLESS — no `configuration.ownerId` — and ACTIVE. A user's
 * registration always carries `ownerId`, and a registry update cannot change it (service-update-handler.js), so a user's row can never
 * read "the platform". PURE: no prisma, no logger. Two halves, used together:
 *   - `OWNERLESS_SQL` — the SQL expression a reader SELECTs `AS ownerless` (disposition-spec-capture.ts, by name; the D11 carry, by id);
 *   - `isPlatformRegisteredService(row)` — the decision over a row read with it.
 */

/** The SQL text of the ownerless test over a `mcp_tools` row. Wrap with `Prisma.raw(OWNERLESS_SQL)`; it holds no input. */
export const OWNERLESS_SQL = "COALESCE(configuration->>'ownerId', '') = ''";

/** A service row as a reader selects it: `status::text AS status, ${OWNERLESS_SQL} AS ownerless`. */
export interface ServiceRegistrationRow { id: string; name: string; status: string; ownerless: boolean }

/** The platform registered this row: ACTIVE and ownerless. The DAS allow list admits only these rows. */
export function isPlatformRegisteredService(row: Pick<ServiceRegistrationRow, 'status' | 'ownerless'>): boolean {
  return row.status === 'ACTIVE' && !!row.ownerless;
}
