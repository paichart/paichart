/**
 * What the Result column of the project list says, and the pages of that list (owner, 2026-12-31). Pure: used by the list, its filter and the route.
 *
 * "Not started" is said only when no agent has ever run in the project. A project whose agents ran outside a pipeline says "No pipelines": there is no reviewed result to show.
 */
import type { RunResult } from '@/lib/pov/services/run-reports';

export const RESULT_LABELS = {
  released: '✅ Released', approved: '✅ Approved', 'not-released': '⛔ Not released', 'needs-changes': '⚠️ Needs changes', 'not-finished': '⏳ Not finished', 'ran-no-result': 'No pipelines', 'not-started': 'Not started',
} as const;
export type ResultKey = keyof typeof RESULT_LABELS;
export interface ProjectResult { key: ResultKey; runs: number; good: number }

/** The label without its sign, for sorting and for the filter. */
export const resultWords = (key: ResultKey) => RESULT_LABELS[key].replace(/^[^A-Za-z]+/, '');
export const RESULT_OPTIONS = (Object.keys(RESULT_LABELS) as ResultKey[]).map((value) => ({ value, label: resultWords(value) }));

/** `runs`: the project's pipelines, newest first. `ran`: whether any agent ever ran in it, runs whose details were cleaned up included. */
export function projectResult(runs: RunResult[], ran: boolean): ProjectResult {
  const latest = runs[0]; const good = runs.filter((r) => r.state === 'released' || r.state === 'approved').length;
  const key: ResultKey = !latest ? (ran ? 'ran-no-result' : 'not-started')
    : latest.state === 'unfinished' ? (ran ? 'not-finished' : 'not-started')
    : latest.state === 'changed-since' ? 'not-released'
    : latest.state === 'not-released' && !latest.isProgram ? 'needs-changes' : latest.state;
  return { key, runs: runs.length, good };
}

export const PAGE_SIZES = [25, 50] as const;
/** The page to show: a page that no longer exists (a filter or a deletion shortened the list) becomes the last one. */
export function pageOf(total: number, page: number, size: number): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(total / size)); const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { page: p, pages, from: total ? (p - 1) * size + 1 : 0, to: Math.min(p * size, total) };
}
/** The page numbers to draw; null is a gap. First, last and the neighbours are always there. */
export function pageNumbers(page: number, pages: number): Array<number | null> {
  const want = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return want.flatMap((n, i) => (i && n - want[i - 1] === 2 ? [n - 1, n] : i && n - want[i - 1] > 2 ? [null, n] : [n]));
}
