/**
 * Hub compute step (HUB-COMPUTE-SERVICE S3) — WHICH rows and calls may aggregate: the refuse-list, then the opt-in
 * (DESIGN-v0.2 §4.2 step 4, §7.5; SO-F-3, H5, TA-F5, BC-F17; ordering SYNTHESIS C-6; the row list in S0-TRACE §4).
 *
 * The refuse-list wins even on an opted-in row. Reasons (AGGREGATE_NOT_SUPPORTED + reason):
 *   internal-service  the internal branch returns before the post-call seam
 *   platform-drift    the platform drift call, or its platform-only compare tool
 *   git-file-source   a row with a Git pin (platform `github-service`, or a registrant `gitPin`)
 *   held-grant        access to this row came through a held grant (INTERNAL-FIT IF-3)
 *   declared-source   a row a held-capture lane reads: a name-keyed platform descriptor service, a row with a registrant
 *                     `heldFiles` declaration, or a service named by the CALLING leg's Device- or Config-sources lines
 *                     (fail closed when the leg or its declaration cannot be read)
 *   change-leg        (S5b, execution-facts G3) the CALLING leg is a change leg (held-capable, Git file source, Device or Config
 *                     sources, or a Device-sources protocol before its snapshot): producers there read every raw result
 *                     whether or not the service is declared (quoteFidelity device reads, the rollback witness,
 *                     validationToolCalls), so no aggregate is ever handed to them. Report legs (artifact-synthesis) pass.
 *   not-opted-in      the row lacks `configuration.aggregate === true` (admin or seed only — no hub path writes it, S0 T-6)
 *   route-not-built   the admin REST workflow route (mcpOrchestrationHandler.ts; refused there)
 *
 * The TS readers (held-bytes descriptors, owning-leg resolution, Device / Config sources) are loaded LAZILY, only on a call
 * that carries `aggregate` with the flag on — the flag-off hub never loads them from here.
 */
'use strict';

const { gitPinForRow } = require('./git-file-source-pin');
const platformDrift = require('./platform-drift-call');

/** The opt-in: set by an admin or the seed only (S0 T-6: registry register / update never write this key). */
function rowOptedIn(row) {
  const cfg = row && row.configuration && typeof row.configuration === 'object' ? row.configuration : null;
  return !!cfg && cfg.aggregate === true;
}

let descriptorsMod = null;
function platformDescriptorServices() {
  if (!descriptorsMod) descriptorsMod = require('../../../agents/harness/held-bytes/descriptors');
  return new Set(descriptorsMod.PLATFORM_DEFAULT_DESCRIPTORS.map((d) => d.service));
}

function hasRegistrantDeclaration(row) {
  const hf = row && row.heldFiles;
  return !!(hf && typeof hf === 'object' && Array.isArray(hf.files) && hf.files.length > 0);
}

let endpointsMod = null;
function descriptorEndpoints() {
  if (!endpointsMod) endpointsMod = require('../../../agents/harness/held-bytes/declared-descriptor-endpoints');
  return endpointsMod;
}
function rowEndpoint(row) {
  const cfg = row && row.configuration && typeof row.configuration === 'object' ? row.configuration : {};
  return typeof cfg.endpoint === 'string' ? descriptorEndpoints().normalisedEndpoint(cfg.endpoint) : null;
}

/**
 * Does a declared `service` token name this row? Its name, its id, its `descriptorUrl` — or (S5b, execution-facts G2) the descriptor
 * URL capture's ONE resolver (`registrationsByDescriptorUrl`) ties to a HAND registration: the row's endpoint equals, as an endpoint,
 * the endpoint `DECLARED_DESCRIPTOR_ENDPOINTS` lists for exactly that URL (`descriptorUrlByEndpoint`, the same ambiguity rule).
 */
function namesRow(token, row) {
  if (typeof token !== 'string' || !token) return false;
  const cfg = row.configuration && typeof row.configuration === 'object' ? row.configuration : {};
  if (token === row.name || token === row.id || (typeof cfg.descriptorUrl === 'string' && token === cfg.descriptorUrl)) return true;
  const n = rowEndpoint(row);
  return !!n && descriptorEndpoints().descriptorUrlByEndpoint().get(n) === token;
}

/** S5b (G2 b): a row at an endpoint a platform-published descriptor declares (the cEOS, k8s, observability and terraform labs) is a
 *  device / config source wherever it is called from — refused with no leg read, on every route, whoever calls. */
function isDeclaredDescriptorEndpoint(row) {
  const n = rowEndpoint(row);
  if (!n) return false;
  const m = descriptorEndpoints();
  return Object.values(m.DECLARED_DESCRIPTOR_ENDPOINTS).some((e) => m.normalisedEndpoint(e) === n);
}

/** S5b (G3): is the owning leg a CHANGE leg? Any capture flag the resolution carries, else the leg's protocol has a Device-sources
 *  lane (a value leg before its snapshot carries no flag). `readLegRow` reads the leg's title + metadata. */
async function isChangeLeg(leg, task, prisma, deps) {
  if (leg.heldCapable === true || leg.gitFileSource === true || leg.deviceSource === true
    || (typeof leg.configSourceProtocol === 'string' && leg.configSourceProtocol)) return true;
  const legRow = leg.kind === 'self' ? task
    : (deps.readLegRow ? await deps.readLegRow(leg.legId) : await prisma.task.findUnique({ where: { id: leg.legId }, select: { title: true, metadata: true } }));
  if (!legRow) return null; // unreadable ⇒ the caller fails closed
  const { resolveTaskProtocol } = require('../../../agents/harness/program-protocol');
  const { deviceSourceLaneOf } = require('../../../agents/harness/held-bytes/variant');
  return deviceSourceLaneOf(resolveTaskProtocol(legRow).protocol) !== null;
}

const FAIL_CLOSED_STATES = new Set(['could-not-check', 'unparseable', 'conflict', 'snapshot-absent', 'snapshot-unreadable', 'snapshot-changed', 'snapshot-text-reverted']);

/**
 * Is this row a declared device or config source of the CALLING run's leg? → null | { detail }.
 * `deps` is injectable for tests: { prisma, resolveOwningLegProtocol, readLegDeviceSources, readLegConfigSources }.
 */
async function declaredSourceOfCallingLeg(row, context, deps) {
  const execId = context && context.callingExecutionId;
  if (!execId) return null;
  const d = deps || {};
  const prisma = d.prisma;
  const resolveOwningLegProtocol = d.resolveOwningLegProtocol || require('../../../agents/harness/held-bytes/variant').resolveOwningLegProtocol;
  const readLegDeviceSources = d.readLegDeviceSources || require('../../../agents/harness/device-sources-read').readLegDeviceSources;
  const readLegConfigSources = d.readLegConfigSources || require('../../../agents/harness/config-sources-read').readLegConfigSources;
  let task;
  try {
    const exec = await prisma.agentExecution.findUnique({ where: { id: execId }, select: { taskId: true } });
    // S5b (G4): a server-set callingExecutionId whose row cannot be found is an anomaly — fail closed.
    if (!exec) return { detail: 'the calling execution could not be found (fail closed)' };
    if (!exec.taskId) return null; // an execution with no task is not a leg
    task = await prisma.task.findUnique({ where: { id: exec.taskId }, select: { id: true, type: true, title: true, metadata: true } });
  } catch {
    return { detail: 'the calling run could not be checked for declared sources (fail closed)' };
  }
  if (!task) return { detail: 'the calling run\'s task could not be read (fail closed)' };
  const leg = await resolveOwningLegProtocol(prisma, task);
  if (!leg || leg.kind === 'could-not-check') return { detail: 'the calling run\'s leg could not be resolved (fail closed)' };
  if (leg.kind === 'no-leg') return null;
  let change;
  try { change = await isChangeLeg(leg, task, prisma, d); } catch { change = null; }
  if (change === null) return { detail: 'the calling leg could not be read (fail closed)' };
  if (change) return { reason: 'change-leg', detail: 'the calling run is a change leg; its facts read every raw result, so nothing is aggregated there' };
  if (leg.deviceSource === true) {
    const dev = await readLegDeviceSources(prisma, leg);
    if (FAIL_CLOSED_STATES.has(dev.state)) return { detail: `the calling leg's Device sources could not be read (${dev.state}; fail closed)` };
    if (dev.state === 'parsed' && dev.entries.some((e) => namesRow(e.service, row))) return { detail: 'this service is a declared Device source of the calling leg' };
  }
  if (typeof leg.configSourceProtocol === 'string' && leg.configSourceProtocol) {
    const cfg = await readLegConfigSources(prisma, leg);
    if (FAIL_CLOSED_STATES.has(cfg.state)) return { detail: `the calling leg's Config sources could not be read (${cfg.state}; fail closed)` };
    if (cfg.state === 'parsed' && cfg.entries.some((e) => namesRow(e.service, row))) return { detail: 'this service is a declared Config source of the calling leg' };
  }
  return null;
}

/**
 * The refuse-list then the opt-in, for a RESOLVED row. → null (allowed) | { reason, detail }.
 *   phase 'pre-branch' — decided before the internal and platform-drift branches return (no grant known yet)
 *   phase 'post-access' — the rest, once access (and any grant) is decided
 */
function preBranchRefusal({ row, tool, internal, isPlatformDriftCall }) {
  if (internal) return { reason: 'internal-service', detail: 'Internal pAIchart services return their own results; they are not aggregated.' };
  if (isPlatformDriftCall || tool === platformDrift.PLATFORM_DRIFT_TOOL) return { reason: 'platform-drift', detail: 'The platform drift call and its compare tool are never aggregated.' };
  if (gitPinForRow(row)) return { reason: 'git-file-source', detail: 'A Git file source is never aggregated.' };
  return null;
}

async function postAccessRefusal({ row, context, grant, deps }) {
  if (grant) return { reason: 'held-grant', detail: 'Access to this service came through a held grant; such a call is never aggregated.' };
  const name = row && row.name;
  if (typeof name === 'string' && platformDescriptorServices().has(name)) return { reason: 'declared-source', detail: 'This service is read by a held-capture lane; it is never aggregated.' };
  if (hasRegistrantDeclaration(row)) return { reason: 'declared-source', detail: 'This service declares held files; it is never aggregated.' };
  if (isDeclaredDescriptorEndpoint(row)) return { reason: 'declared-source', detail: 'This service is at an endpoint a published device or config descriptor declares; it is never aggregated.' };
  const declared = await declaredSourceOfCallingLeg(row, context, deps);
  if (declared) return { reason: declared.reason || 'declared-source', detail: `${declared.detail[0].toUpperCase()}${declared.detail.slice(1)}.` };
  if (!rowOptedIn(row)) return { reason: 'not-opted-in', detail: 'This service is not enabled for aggregation (an administrator opts a service in).' };
  return null;
}

/** Hub-wide per-user aggregation limit (H8), independent of any service's own rateLimit. */
const AGGREGATE_RATE_LIMIT = Object.freeze({ requests: 30, windowMs: 60000, key: '__hub-aggregate__' });

module.exports = { rowOptedIn, preBranchRefusal, postAccessRefusal, declaredSourceOfCallingLeg, AGGREGATE_RATE_LIMIT, _internal: { namesRow, hasRegistrantDeclaration, isDeclaredDescriptorEndpoint, isChangeLeg } };
