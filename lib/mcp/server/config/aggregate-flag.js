/**
 * Hub compute step (HUB-COMPUTE-SERVICE) — the ONE flag (DESIGN-v0.2 §10, S0-TRACE §6).
 *
 * `HUB_AGGREGATE_ENABLED=true` turns the feature on; anything else (unset included) is OFF. Read ONCE at module load, so the
 * schema (tool-schemas.js — what every agent holding `services` reads) and every handler see the same value for the life of the
 * process: a switch-on is a restart, and the restart time is the series-cut key.
 *
 * With the flag OFF, every route REFUSES a present `aggregate` (`AGGREGATE_DISABLED`) — it is never silently ignored, so raw
 * data never comes back in place of an aggregate (owner decision §9.3, SO-F-1, H1, owner Q-8). Off in every environment until S6.
 */
'use strict';

const AGGREGATE_ENABLED = process.env.HUB_AGGREGATE_ENABLED === 'true';

function isAggregateEnabled() {
  return AGGREGATE_ENABLED;
}

/** True when a value carries an `aggregate` key of its own (any value, including null / false / an empty object). */
function carriesAggregate(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, 'aggregate');
}

/** The indexes of the steps that carry `aggregate` (an array of anything; non-objects are ignored). */
function stepsCarryingAggregate(steps) {
  if (!Array.isArray(steps)) return [];
  const out = [];
  for (let i = 0; i < steps.length; i++) if (carriesAggregate(steps[i])) out.push(i);
  return out;
}

module.exports = { AGGREGATE_ENABLED, isAggregateEnabled, carriesAggregate, stepsCarryingAggregate };
