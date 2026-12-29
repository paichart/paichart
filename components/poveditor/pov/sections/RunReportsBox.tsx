'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { chatRequests, historyUrl, usable, type RunReport, type RunReports, type RunState } from '@/lib/pov/services/run-reports';

const STATE: Record<RunState, string> = {
  released: '✅ Released', approved: '✅ Approved', 'not-released': '⛔ Not released: do not apply', 'changed-since': '⛔ A step ran again after the release: do not apply', unfinished: '⏳ Not finished: do not apply yet',
};

function ReportView({ povId, report, state, onClose }: { povId: string; report: RunReport; state: RunState; onClose: () => void }) {
  const { data, isError } = useQuery<string>({
    queryKey: ['run-report', povId, report.artifactId],
    queryFn: async ({ signal }) => { const res = await fetch(`/api/pov/${povId}/reports/${report.artifactId}`, { signal }); if (!res.ok) throw new Error(`API error: ${res.status}`); return res.text(); },
    staleTime: Infinity,
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{report.label}</DialogTitle><DialogDescription>{STATE[state]} · {report.fileName}</DialogDescription></DialogHeader>
        {isError ? <p className="text-sm text-muted-foreground">The report could not be read. Try again.</p> : data === undefined ? <p className="text-sm text-muted-foreground">Loading…</p> : <MarkdownRenderer content={data} />}
      </DialogContent>
    </Dialog>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState('Copy');
  const copy = async () => { try { await navigator.clipboard.writeText(text); setSaid('Copied'); } catch { setSaid('Select the text to copy it'); } setTimeout(() => setSaid('Copy'), 2500); };
  return <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={`Copy: ${label}`}><span aria-live="polite">{said}</span></Button>;
}

function AskInChat({ run }: { run: RunReports }) {
  const kept = run.reports.flatMap((r) => r.keptFiles);
  return (
    <div className="mt-4 p-4 rounded-lg bg-muted/50">
      <h4 className="font-medium text-foreground">Ask in chat</h4>
      <p className="mt-1 text-sm text-muted-foreground">Copy one of these into Claude, or another assistant connected to pAIchart. The ids it needs are already filled in.</p>
      <div className="mt-3 space-y-2">
        {chatRequests(run).map((c) => (
          <div key={c.title} className="flex items-start justify-between gap-3 border border-border rounded-md bg-card p-3">
            <details className="min-w-0 flex-1 text-sm"><summary className="cursor-pointer text-foreground">{c.title}</summary>
              <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-muted-foreground font-sans">{c.text}</pre></details>
            <CopyButton text={c.text} label={c.title} />
          </div>
        ))}
      </div>
      {kept.length > 0 && (
        <div className="mt-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">What {kept.map((k) => k.handle).filter((h, i, a) => a.indexOf(h) === i).join(', ')} means</p>
          <p className="mt-1">pAIchart keeps two copies of each configuration file it works on: one as it was read, one with the change. The change package calls them H1, H2 and so on.</p>
          <ul className="mt-2 space-y-1">
            {kept.map((k) => { const url = historyUrl(k); return (
              <li key={`${k.executionId}-${k.handle}`} className="break-words"><strong className="text-foreground">{k.handle}</strong> is <code>{k.path}</code>: {k.edits} {k.edits === 1 ? 'edit' : 'edits'}, {k.linesBefore} lines before and {k.linesAfter} after{k.revision && `, read at commit ${k.revision.slice(0, 7)}`}.
                {url && <> <a className="text-primary underline" href={url} target="_blank" rel="noopener noreferrer">Has it changed since? See its history on GitHub</a>.</>}</li>); })}
          </ul>
          {kept.some((k) => k.secretsRemoved > 0) && <p className="mt-2">Passwords and keys are taken out of these copies. Use them to compare, never to load onto a system.</p>}
        </div>
      )}
    </div>
  );
}

function Run({ povId, run }: { povId: string; run: RunReports }) {
  const [open, setOpen] = useState<RunReport | null>(null); const ok = usable(run.state);
  return (<>
    <p className="font-medium text-foreground">{run.title}</p>
    <p className={`mt-1 text-sm ${ok ? 'text-muted-foreground' : 'font-semibold text-destructive'}`}>{STATE[run.state]}{ok && run.approvedBy.length > 0 && ` · approved by ${run.approvedBy.map((a) => `${a.name}, ${format(new Date(a.at), 'd MMM yyyy')}`).join('; ')}`}</p>
    <ul className="mt-3 divide-y divide-border border-y border-border">
      {run.reports.map((r) => (
        <li key={r.artifactId} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 flex-1"><span className="font-medium text-foreground">{r.label}</span><span className="text-sm text-muted-foreground"> · {r.about}</span></div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(r)} aria-label={`View ${r.fileName}`}>View</Button>
            <Button asChild variant="outline" size="sm"><a href={`/api/pov/${povId}/reports/${r.artifactId}?download=1`} aria-label={`Download ${r.fileName}`}>Download</a></Button>
          </div>
        </li>
      ))}
    </ul>
    {ok && run.reports.filter((r) => r.kind === 'package').length > 1 && <p className="mt-2 text-sm text-muted-foreground">There is more than one change package. The program report says which order to apply them in.</p>}
    <AskInChat run={run} />
    {open && <ReportView povId={povId} report={open} state={run.state} onClose={() => setOpen(null)} />}
  </>);
}

export function RunReportsSection({ povId }: { povId: string }) {
  const { data, isError } = useQuery<RunReports[]>({
    queryKey: ['run-reports', povId],
    queryFn: async ({ signal }) => { const res = await fetch(`/api/pov/${povId}/reports`, { signal }); if (!res.ok) throw new Error(`API error: ${res.status}`); return (await res.json()).data; },
    staleTime: 60_000, refetchOnWindowFocus: false,
  });
  if (isError) return <p className="mt-6 text-sm text-muted-foreground">The reports could not be listed right now.</p>;
  if (!data?.length) return null;
  return (
    <div className="mt-6 p-4 border rounded-lg border-border">
      <h3 className="text-lg font-semibold mb-3 text-foreground">Reports</h3>
      <Run povId={povId} run={data[0]} />
      {data.slice(1).map((run) => (
        <details key={run.taskId} className="mt-4 border-t border-border pt-3"><summary className="cursor-pointer text-sm text-foreground">{run.title} <span className="text-muted-foreground">· {STATE[run.state]}</span></summary>
          <div className="mt-3"><Run povId={povId} run={run} /></div></details>
      ))}
    </div>
  );
}
