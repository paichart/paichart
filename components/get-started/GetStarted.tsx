'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/lib/hooks/useAuth';
import { CLAUDE_CODE_STEPS, claudeCodeRequest, CODEX_STEPS, codexSettings, KEY_NOTE, GET_HELPERS, HELPERS, INSTALL_VIDEO, KEY_DAYS, OAUTH_GUIDE, OTHER_ASSISTANTS, questions, SIGN_IN_NOTE, whyNot } from '@/lib/get-started/guides';
import { CopyText } from './CopyText';

interface Status { signIn: { github: boolean; microsoft: boolean }; hasKey: boolean; connected: boolean; example: { id: string; title: string } | null }
const HIDDEN = 'getStartedHidden';

/** Read once a visit: making a key must not make the panel disappear while its sentence is being copied. */
export function useGetStarted() {
  return useQuery<Status>({
    queryKey: ['get-started'], staleTime: Infinity, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => { const res = await fetch('/api/get-started', { signal }); if (!res.ok) throw new Error(`API error: ${res.status}`); return (await res.json()).data; },
  });
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{n}</span>
      <div className="min-w-0 flex-1 space-y-2"><h3 className="font-semibold leading-7 text-foreground">{title}</h3>{children}</div>
    </li>
  );
}

function ConnectWithKey({ url, hasKey }: { url: string; hasKey: boolean }) {
  const { user } = useAuth(); const [codex, setCodex] = useState(false); const text = codex ? codexSettings : claudeCodeRequest; const [key, setKey] = useState<string | null>(null); const [asking, setAsking] = useState(false); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const create = async () => {
    if (!user) return; setBusy(true); setFailed(null); setAsking(false);
    try {
      const res = await fetch(`/api/admin/users/${(user as { id?: string; userId?: string }).id ?? (user as { userId?: string }).userId}/api-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'get-started', expirationDays: KEY_DAYS }) });
      const body = await res.json().catch(() => null); if (!res.ok || !body?.data?.apiKey?.token) throw new Error(body?.error?.message ?? 'The key could not be created. Try again.');
      setKey(body.data.apiKey.token);
    } catch (e) { setFailed(e instanceof Error ? e.message : 'The key could not be created. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Which assistant do you use?" className="flex gap-2">{[false, true].map((c) => <Button key={String(c)} type="button" size="sm" variant={codex === c ? 'default' : 'outline'} aria-pressed={codex === c} onClick={() => setCodex(c)}>{c ? 'Codex' : 'Claude Code'}</Button>)}</div>
      {!key && !asking && <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => (hasKey ? setAsking(true) : create())} disabled={busy || !user}>{busy ? 'Creating…' : hasKey ? 'Create a new key' : 'Create my key'}</Button>
        <span className="text-sm text-muted-foreground">{hasKey ? 'You already have a key. If you kept it, put it in the text below.' : `It lasts ${KEY_DAYS} days and goes into the text below.`}</span>
      </div>}
      {asking && <div role="alert" className="space-y-2 rounded-md border border-destructive/50 p-3 text-sm">
        <p className="text-foreground">You have one key at a time. A new one replaces it, and anything that uses the old key stops working at once.</p>
        <div className="flex gap-2"><Button type="button" variant="destructive" size="sm" onClick={create}>Replace my key</Button><Button type="button" variant="outline" size="sm" onClick={() => setAsking(false)}>Keep my key</Button></div>
      </div>}
      {failed && <p role="alert" className="text-sm text-destructive">{failed}</p>}
      <div className="flex items-start gap-3 rounded-md border border-border bg-muted/50 p-3">
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-xs text-foreground">{text(url, key ? `${key.slice(0, 12)}…${key.slice(-6)}` : '<your key>')}</p>
        <CopyText text={text(url, key ?? '<your key>')} label={codex ? 'the lines for Codex' : 'the sentence for Claude Code'} disabled={!key && !hasKey} />
      </div>
      {key && <p className="text-sm text-muted-foreground">Copy it now: the key is shown only once, and the copied text holds all of it. Whoever has the key can act as you in pAIchart, so do not share it.</p>}
      <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground">{(codex ? CODEX_STEPS : CLAUDE_CODE_STEPS).map((x) => <li key={x}>{x}</li>)}</ol>
      {!codex && <p className="text-sm"><a className="text-primary underline" href={INSTALL_VIDEO} target="_blank" rel="noopener noreferrer">Watch how it is done</a></p>}
      <p className="text-sm font-medium text-foreground">{KEY_NOTE}</p>
    </div>
  );
}

/** The assistants that sign people in. Closed at first: most installs have no sign-in set up, and Claude Code and Codex need none. */
function OtherAssistants({ url, signIn }: { url: string; signIn: Status['signIn'] }) {
  const none = !signIn.github && !signIn.microsoft;
  return (
    <details className="rounded-md border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium text-foreground">Use another assistant (Claude Desktop, ChatGPT, Gemini CLI)</summary>
      <div className="mt-3 space-y-3">
        <p className="text-foreground">These do not use the key. They sign you in (OAuth), so they work only where that has been set up{none ? '. ' : ' and give them this address: '}{none && <strong>It is not set up on this install.</strong>}</p>
        {none ? <p className="text-muted-foreground">Use Claude Code or Codex with a key, or ask whoever runs this install to <a className="text-primary underline" href={OAUTH_GUIDE} target="_blank" rel="noopener noreferrer">set up sign-in</a>. The address to give the assistant is then <code>{url}</code>.</p>
          : <div className="flex items-center gap-3 rounded-md border border-border bg-muted/50 p-3"><code className="min-w-0 flex-1 break-all text-foreground">{url}</code><CopyText text={url} label="the address" /></div>}
        {!none && <ul className="space-y-2">{OTHER_ASSISTANTS.map((a) => { const no = whyNot(a, url, signIn); return (
          <li key={a.name} className="text-foreground"><strong>{a.name}</strong>{no ? <span className="text-muted-foreground">: not here, because {no}.</span> : <>: sign in with {a.signIn}. <a className="text-primary underline" href={a.guide} target="_blank" rel="noopener noreferrer">How to add it (their guide)</a>{a.seen && <span className="block text-muted-foreground">{a.seen} The menus change often.</span>}</>}</li>); })}</ul>}
        {signIn.github && signIn.microsoft && <p className="text-muted-foreground">{SIGN_IN_NOTE}</p>}
      </div>
    </details>
  );
}

export function ConnectGuides({ status }: { status?: Status }) {
  const [url, setUrl] = useState('https://<your pAIchart>/mcp'); useEffect(() => { setUrl(`${window.location.origin}/mcp`); }, []);
  return (
    <div className="space-y-3">
      <ConnectWithKey url={url} hasKey={!!status?.hasKey} />
      {status && <OtherAssistants url={url} signIn={status.signIn} />}
    </div>
  );
}

/** `short`: above a list of projects, only the steps that lead somewhere at once; the rest is one click away. */
export function GetStartedSteps({ status, short }: { status?: Status; short?: boolean }) {
  return (
    <ol className="space-y-6">
      <Step n={1} title="Connect Claude Code or Codex with an API key"><ConnectGuides status={status} /></Step>
      {status?.example && <Step n={2} title="See a finished run"><p className="text-sm text-muted-foreground">The change package, who approved it, and what it cost: <Link className="text-primary underline" href={`/pov/view/${status.example.id}`}>{status.example.title}</Link></p></Step>}
      {!short && <Step n={status?.example ? 3 : 2} title="Ask your first question">
        <ul className="space-y-2">{questions(status?.example?.title ?? null).map((q) => <li key={q} className="flex items-start justify-between gap-3 text-sm text-foreground"><span className="min-w-0 flex-1 break-words">{q}</span><CopyText text={q} label={q} /></li>)}</ul>
      </Step>}
      {!short && <Step n={status?.example ? 4 : 3} title="Let a helper agent guide you (Claude Code)">
        <p className="text-sm text-muted-foreground">Two agents come with pAIchart and run in Claude Code on your computer. Get them once, then restart Claude Code.</p>
        <div className="flex items-start gap-3 rounded-md border border-border bg-muted/50 p-3"><p className="min-w-0 flex-1 break-words font-mono text-xs text-foreground">{GET_HELPERS}</p><CopyText text={GET_HELPERS} label="get the helper agents" /></div>
        <ul className="grid gap-3 md:grid-cols-2">{HELPERS.map((h) => (
          <li key={h.name} className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm"><strong className="text-foreground">{h.name}</strong><span className="text-foreground">{h.does}</span>
            <span className="text-muted-foreground">How it works</span><ol className="flex-1 list-decimal space-y-1 pl-5 text-muted-foreground">{h.how.map((x) => <li key={x}>{x}</li>)}</ol>
            <span className="flex items-start justify-between gap-3 border-t border-border pt-2"><span className="min-w-0 flex-1 break-words font-mono text-xs text-foreground">{h.ask}</span><CopyText text={h.ask} label={h.ask} /></span></li>
        ))}</ul>
        <p className="text-sm text-muted-foreground">Running a program needs a standard account. With a demo account you can look at finished runs.</p>
      </Step>}
    </ol>
  );
}

/**
 * Above the project list for a newcomer: until an assistant is connected, the panel is hidden, or they have more than one project of their own (owner,
 * 2026-12-31; demo projects do not count, or a new demo user would never see it). With no projects at all it is always there. After that it is under Help
 * in the profile menu.
 */
export function GetStartedPanel({ noProjects, ownProjects }: { noProjects: boolean; ownProjects: number }) {
  const { data, isLoading } = useGetStarted(); const [hidden, setHidden] = useState(true);
  useEffect(() => { try { setHidden(localStorage.getItem(HIDDEN) === '1'); } catch { setHidden(false); } }, []);
  if (isLoading || (!noProjects && (hidden || !data || data.connected || ownProjects > 1))) return null;
  const hide = () => { try { localStorage.setItem(HIDDEN, '1'); } catch { /* hidden for this visit only */ } setHidden(true); };
  return (
    <section aria-label="Get started" className="mb-6 rounded-lg border border-border bg-card p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div><h2 className="text-xl font-bold text-foreground">Get started</h2><p className="text-sm text-muted-foreground">{noProjects ? 'You have no projects yet. You make one by asking your assistant, so connect it first.' : 'You use pAIchart by talking to your AI assistant. This page shows the results.'}</p></div>
        {!noProjects && <Button type="button" variant="ghost" size="sm" onClick={hide} title="You find it again under Help, in the menu at the top right">Hide</Button>}
      </div>
      <GetStartedSteps status={data} short={!noProjects} />
      {!noProjects && <p className="mt-5 border-t border-border pt-3 text-sm"><Link className="text-primary underline" href="/get-started">What to ask, and two agents that guide you</Link></p>}
    </section>
  );
}
