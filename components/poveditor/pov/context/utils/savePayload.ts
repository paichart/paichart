import type { Task } from '../types';

/**
 * What the POV editor puts on the wire (EDITOR-SAVE-413, 2026-12-27).
 *
 * The editor used to send EVERY task of the POV on every save, twice (nested under its phase/stage AND in the flat `tasks` array).
 * Pipeline tasks carry large run data, so a 23-task POV passed the 1 MB body cap (lib/utils/read-json-body.ts) and adding a phase
 * failed with 413. The cap is right; the request was wrong. The server never reads the nested copies (its phase schema strips them)
 * and PRESERVES a task the request omits (deletion is explicit), so an unchanged task has no reason to be sent.
 *
 * Apply this to the network request only: the optimistic cache update needs the full payload.
 */

/** Ids of the tasks that are identical to the last copy received from the server. No baseline ⇒ none, so everything is sent. */
export function unchangedTaskIds(
  current: Record<string, Task>,
  saved: Record<string, Task> | null
): Set<string> {
  const ids = new Set<string>();
  if (!saved) return ids;
  for (const [id, task] of Object.entries(current)) {
    const before = saved[id];
    if (before && (before === task || JSON.stringify(before) === JSON.stringify(task))) ids.add(id);
  }
  return ids;
}

/** Drop the nested stage/task copies and the unchanged tasks. New tasks (no id) and edited tasks always stay. */
export function trimSavePayload(payload: any, unchanged: Set<string>): any {
  const trimmed = { ...payload };
  if (Array.isArray(payload.phases)) {
    trimmed.phases = payload.phases.map(({ stages: _stages, tasks: _tasks, ...phase }: any) => phase);
  }
  if (Array.isArray(payload.tasks)) {
    trimmed.tasks = payload.tasks.filter((task: any) => !task.id || !unchanged.has(task.id));
  }
  return trimmed;
}
