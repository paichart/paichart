/**
 * PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07; record cline_docs/follow-ups/OPEN-REGISTER-2026-09-23.md).
 *
 * The routes under `/api/pov/[povId]/phase/[phaseId]/…` check access on the URL's POV. An access check on the POV proves nothing
 * about the PHASE unless the phase is tied to that POV. Before this helper, four handlers and two sibling routes never made that tie,
 * so a caller with access to ANY POV could read or write tasks in another tenant's phase by sending that phase's id.
 *
 * One rule, one helper: after the POV access check and before any read or write keyed on the phase, call `assertPhaseInPov`. A
 * mismatch is a 404 ("not found in this PoV"), not a 403, so the answer never confirms that another tenant's phase exists. The
 * same tie the correct siblings already make inline (`phase.findUnique({ where: { id: phaseId, povId } })`).
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError, ErrorCode } from '@/lib/errors';

export const PHASE_NOT_IN_POV_MESSAGE = 'Phase not found in this PoV';

export async function assertPhaseInPov(
  client: Pick<PrismaClient, 'phase'>,
  povId: string,
  phaseId: string,
): Promise<void> {
  const phase = await client.phase.findFirst({ where: { id: phaseId, povId }, select: { id: true } });
  if (!phase) {
    throw new ApiError(ErrorCode.NOT_FOUND, PHASE_NOT_IN_POV_MESSAGE, { povId, phaseId, code: 'PHASE_NOT_IN_POV' });
  }
}
