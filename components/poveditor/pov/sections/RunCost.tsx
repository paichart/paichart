'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CostLine, CostProgram, CostResultWord, RunCost } from '@/lib/pov/services/run-cost';

export const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);
export const tokens = (n: number) => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
export const minutes = (ms: number | null) => {
  if (ms === null) return '–';
  const m = Math.round(ms / 60_000); if (m < 1) return '<1 min'; if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24); return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
};
/** `claude-opus-5-5-20260926` reads as "Opus 5.5". An id of another shape is shown as it is. */
export const modelName = (id: string) => {
  if (id === '__unknown__' || id === 'unknown') return 'Not recorded';
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m ? `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
};
const models = (ids: string[]) => [...new Set(ids.map(modelName))].join(', ') || '–';

const RESULT: Record<CostResultWord, string> = {
  released: '✅ Released', 'not-released': '⛔ Not released', approved: '✅ Approved', 'needs-revision': '⚠️ Needs changes', running: '⏳ Running', unfinished: 'Not finished',
};

export function useRunCost(povId: string | undefined) {
  return useQuery<RunCost>({
    queryKey: ['run-cost', povId],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/pov/${povId}/run-cost`, { signal });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      return (await res.json()).data;
    },
    enabled: !!povId, staleTime: 60_000, refetchOnWindowFocus: false,
  });
}

export function RunCostCard({ data, isLoading, failed }: { data?: RunCost; isLoading: boolean; failed: boolean }) {
  return (
    <div className="p-4 border rounded-lg border-border">
      <h3 className="font-medium mb-2 text-foreground">Cost</h3>
      <div className="h-32 bg-primary/10 rounded flex flex-col items-center justify-center">
        <span className="text-3xl font-bold text-primary">{data ? (data.runs ? usd(data.costUsd) : '–') : '—'}</span>
        <span className="text-sm text-muted-foreground mt-2">
          {isLoading ? 'Working it out…' : failed || !data ? 'Not available right now' : !data.runs ? 'No agent runs yet'
            : data.releasedChanges ? `${data.releasedChanges} ${data.releasedChanges === 1 ? 'change' : 'changes'} released` : 'estimate, agent work so far'}
        </span>
      </div>
    </div>
  );
}

const num = 'py-2 px-2 text-right whitespace-nowrap tabular-nums';
function Cells({ line }: { line: CostLine }) {
  return (<>
    <td className="py-2 px-2 whitespace-nowrap" title={line.models.join(', ')}>{models(line.models)}</td>
    <td className={num}>{tokens(line.tokensRead)}</td>
    <td className={num}>{tokens(line.tokensWritten)}</td>
    <td className={num}>{usd(line.costUsd)}</td>
  </>);
}

function Lines({ lines, depth }: { lines: CostLine[]; depth: number }) {
  return (<>{lines.map((l, i) => (
    <React.Fragment key={`${depth}-${i}-${l.label}`}>
      <tr className="text-muted-foreground">
        <td className="py-1.5 pr-2" style={{ paddingLeft: `${depth * 1.25 + 0.5}rem` }}>{l.label}</td>
        <Cells line={l} /><td /><td />
      </tr>
      {l.lines && <Lines lines={l.lines} depth={depth + 1} />}
    </React.Fragment>
  ))}</>);
}

function Program({ program, startOpen }: { program: CostProgram; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (<>
    <tr className="border-t border-border text-foreground">
      <td className="py-2 pr-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-left font-medium hover:underline">
          <span aria-hidden="true" className="inline-block w-4">{open ? '▾' : '▸'}</span>{program.label}
        </button>
      </td>
      <Cells line={program} />
      <td className={num}>{minutes(program.elapsedMs)}</td>
      <td className="py-2 pl-2 whitespace-nowrap">{RESULT[program.result]}</td>
    </tr>
    {open && <Lines lines={program.lines} depth={1} />}
  </>);
}

export function RunCostTable({ data }: { data: RunCost }) {
  if (!data.runs && !data.programs.length) return null;
  const left = data.notIncluded.noTokenFacts + data.notIncluded.noPrice;
  return (
    <div className="mt-6 p-4 border rounded-lg border-border">
      <h3 className="text-lg font-semibold mb-3 text-foreground">Cost by program</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-muted-foreground">
            <th scope="col" className="py-2 pr-2 text-left font-medium">Program</th>
            <th scope="col" className="py-2 px-2 text-left font-medium">Model</th>
            <th scope="col" className="py-2 px-2 text-right font-medium">Tokens read</th>
            <th scope="col" className="py-2 px-2 text-right font-medium">Tokens written</th>
            <th scope="col" className="py-2 px-2 text-right font-medium">Cost</th>
            <th scope="col" className="py-2 px-2 text-right font-medium">Time</th>
            <th scope="col" className="py-2 pl-2 text-left font-medium">Result</th>
          </tr></thead>
          <tbody>
            {data.programs.map((p, i) => <Program key={p.taskId} program={p} startOpen={i === 0} />)}
            {[data.other, data.past].map((l) => l && (
              <tr key={l.label} className="border-t border-border text-foreground"><td className="py-2 pr-2">{l.label}</td><Cells line={l} /><td className={num}>–</td><td className="py-2 pl-2">–</td></tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t-2 border-border font-semibold text-foreground">
            <td className="py-2 pr-2" colSpan={2}>Total</td><td className={num}>{tokens(data.tokensRead)}</td><td className={num}>{tokens(data.tokensWritten)}</td><td className={num}>{usd(data.costUsd)}</td><td colSpan={2} />
          </tr></tfoot>
        </table>
      </div>
      {data.costPerReleasedUsd !== null && (
        <p className="mt-3 text-sm font-medium text-foreground">Cost per released change: {usd(data.costPerReleasedUsd)}
          <span className="font-normal text-muted-foreground"> (all program runs, including those not released)</span></p>
      )}
      <div className="mt-3 space-y-1 text-xs text-muted-foreground">
        <p>Estimated from token counts and list prices. Your bill may differ. Tokens read are mostly the same text read again, at a much lower price.</p>
        <p>Time is start to finish, including waiting for approvals.</p>
        {data.past && <p>Older runs are in the total, but no longer say which program they belonged to, so a program above may have cost more than it shows.</p>}
        {left > 0 && <p>{left} {left === 1 ? 'run is' : 'runs are'} not included: no token count or no price is recorded.</p>}
      </div>
    </div>
  );
}
