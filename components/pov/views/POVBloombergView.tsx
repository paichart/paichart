"use client";

import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { ExtendedPoVDetails } from '@/lib/pov/hooks/usePOVList';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { RunState } from '@/lib/pov/services/run-reports';
import { useSettings } from '@/lib/hooks/useSettings';
import { Button } from '@/components/ui/Button';
import {
  BarChart3,
  GitBranch,
  Trash2
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/Tooltip';
import { getStatusSymbol as getSharedStatusSymbol, getPriorityDisplay } from '@/lib/constants/bloomberg-styles';

interface POVBloombergViewProps {
  povs: ExtendedPoVDetails[];
  onPovDeleted?: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  pov: ExtendedPoVDetails;
}

// Format currency - compact Bloomberg style
function formatCurrency(value: number): string {
  if (value >= 1000000) {
    return `${(value / 1000000).toFixed(2)}M`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}K`;
  }
  return value.toString();
}

// Format date - compact MM/DD
function formatDate(date: string | Date): string {
  const d = new Date(date);
  return `${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')}`;
}

// Status symbols now imported from shared bloomberg-styles.ts
const getStatusSymbol = getSharedStatusSymbol;

// Calculate days remaining
function getDaysRemaining(endDate: string | Date): number {
  const end = new Date(endDate);
  const now = new Date();
  return Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

// Get days color
function getDaysColor(days: number): string {
  if (days < 0) return 'text-red-400';
  if (days <= 7) return 'text-amber-400';
  if (days <= 30) return 'text-yellow-400';
  return 'text-green-400';
}

/**
 * UAT 2026-11-04 (owner): the Created column — compact, in the user's timezone and day/month order from their profile
 * (settings.timezone + settings.display.dateFormat; month-first when no format is set). A short month name keeps it
 * unambiguous in ~6 characters: "4 Nov" / "Nov 4", plus a 2-digit year when not this year. Hover shows the full date and time.
 */
function formatCreated(value: Date | string, timeZone: string | undefined, dateFormat: string | undefined) {
  const d = new Date(value);
  if (isNaN(d.getTime())) return { short: '—', full: '' };
  const tz = timeZone || undefined;
  const monthFirst = !dateFormat || dateFormat.trim().toUpperCase().startsWith('M');
  const part = (opts: Intl.DateTimeFormatOptions) => {
    try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(d); }
    catch { return new Intl.DateTimeFormat('en-US', opts).format(d); }
  };
  const day = part({ day: 'numeric' });
  const month = part({ month: 'short' });
  const year = part({ year: 'numeric' });
  const thisYear = part({ year: 'numeric' }) === (() => { try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric' }).format(new Date()); } catch { return String(new Date().getFullYear()); } })();
  const yy = year.slice(-2);
  const short = monthFirst ? `${month} ${day}${thisYear ? '' : ` '${yy}`}` : `${day} ${month}${thisYear ? '' : ` ${yy}`}`;
  const time = part({ hour: '2-digit', minute: '2-digit', hour12: false });
  const full = monthFirst ? `${month} ${day}, ${year} ${time}` : `${day} ${month} ${year} ${time}`;
  return { short, full: tz ? `${full} (${tz})` : full };
}

interface ProjectResult { state: RunState; isProgram: boolean; runs: number; good: number }
const RESULT: Record<RunState, string> = { released: '✅ Released', approved: '✅ Approved', 'not-released': '⛔ Not released', 'changed-since': '⛔ Not released', unfinished: '⏳ Not finished' };
const resultLabel = (r: ProjectResult) => (r.state === 'not-released' && !r.isProgram ? '⚠️ Needs changes' : RESULT[r.state]);

function ResultCell({ povId, title, result, state }: { povId: string; title: string; result?: ProjectResult; state: 'loading' | 'failed' | 'ready' }) {
  const text = result ? resultLabel(result) : state === 'loading' ? '…' : state === 'failed' ? 'Open' : '–';
  const more = result ? (result.runs > 1 ? `Latest of ${result.runs} runs; ${result.good} released or approved. ` : '') : state === 'ready' ? 'No agent runs yet. ' : '';
  return (
    <Link href={`/pov/view/${povId}`} onClick={(e) => e.stopPropagation()} title={`${more}Open Progress & cost`} aria-label={`${title}: ${text}. Open Progress & cost`}
      className="flex min-h-6 items-center whitespace-nowrap rounded px-1 -mx-1 text-xs text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{text}</Link>
  );
}

type SortField = 'createdAt' | 'result' | 'revenue' | 'endDate' | 'status' | 'title' | 'owner';
type SortDirection = 'asc' | 'desc';

export function POVBloombergView({ povs, onPovDeleted }: POVBloombergViewProps) {
  const router = useRouter();
  const { settings } = useSettings();
  const ids = useMemo(() => povs.map((p) => p.id).sort(), [povs]);
  const results = useQuery<Record<string, ProjectResult>>({
    queryKey: ['run-results', ids.join(',')],
    queryFn: async ({ signal }) => {
      const parts: string[][] = []; for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
      return Object.assign({}, ...await Promise.all(parts.map(async (part) => { const res = await fetch(`/api/pov/run-results?ids=${part.join(',')}`, { signal }); if (!res.ok) throw new Error(`API error: ${res.status}`); return (await res.json()).data; })));
    },
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  // UAT 2026-11-04 (owner): newest POV first by default, so the one just created is at the top. No column is shown for it;
  // clicking a header sorts by that column as before.
  const [sortField, setSortField] = useState<SortField>('createdAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Delete dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [povToDelete, setPovToDelete] = useState<ExtendedPoVDetails | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Close context menu on click outside
  useEffect(() => {
    const handleClickOutside = () => setContextMenu(null);
    if (contextMenu) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [contextMenu]);

  // Context menu handler
  const handleContextMenu = useCallback((e: React.MouseEvent, pov: ExtendedPoVDetails) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, pov });
  }, []);

  // Delete handlers
  const handleDeleteClick = useCallback((pov: ExtendedPoVDetails) => {
    setContextMenu(null);
    setPovToDelete(pov);
    setDeleteDialogOpen(true);
  }, []);

  const handleDeleteConfirm = async () => {
    if (!povToDelete) return;

    setIsDeleting(true);
    try {
      const response = await fetch(`/api/pov/${povToDelete.id}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        throw new Error('Failed to delete POV');
      }

      setDeleteDialogOpen(false);
      setPovToDelete(null);

      if (onPovDeleted) {
        onPovDeleted();
      }
    } catch {
      // Could not delete POV
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false);
    setPovToDelete(null);
  };

  // Sort POVs
  const sortedPovs = useMemo(() => {
    return [...povs].sort((a, b) => {
      let comparison = 0;

      switch (sortField) {
        case 'createdAt':
          comparison = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case 'result': {
          const label = (id: string) => { const r = results.data?.[id]; return r ? resultLabel(r).replace(/^\S+\s/, '') : ''; };
          comparison = label(a.id).localeCompare(label(b.id));
          break;
        }
        case 'revenue':
          const revA = a.revenue ? parseFloat(a.revenue.toString()) : 0;
          const revB = b.revenue ? parseFloat(b.revenue.toString()) : 0;
          comparison = revA - revB;
          break;
        case 'endDate':
          comparison = new Date(a.endDate).getTime() - new Date(b.endDate).getTime();
          break;
        case 'status':
          comparison = a.status.localeCompare(b.status);
          break;
        case 'title':
          comparison = a.title.localeCompare(b.title);
          break;
        case 'owner':
          const ownerA = a.owner?.name || '';
          const ownerB = b.owner?.name || '';
          comparison = ownerA.localeCompare(ownerB);
          break;
      }

      return sortDirection === 'desc' ? -comparison : comparison;
    });
  }, [povs, sortField, sortDirection, results.data]);

  // Calculate totals
  const totals = useMemo(() => {
    const totalRevenue = povs.reduce((sum, p) => sum + (p.revenue ? parseFloat(p.revenue.toString()) : 0), 0);
    const avgProgress = povs.length > 0
      ? povs.reduce((sum, p) => sum + (p.progress || 0), 0) / povs.length
      : 0;
    const byStatus = povs.reduce((acc, p) => {
      acc[p.status] = (acc[p.status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    return { totalRevenue, avgProgress, byStatus, count: povs.length };
  }, [povs]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const SortHeader = ({ field, label, className }: { field: SortField; label: string; className?: string }) => (
    <button
      onClick={() => handleSort(field)}
      className={cn(
        "text-left hover:text-foreground transition-colors flex items-center gap-1",
        sortField === field ? "text-amber-400" : "text-muted-foreground",
        className
      )}
    >
      {label}
      {sortField === field && (
        <span className="text-xs">{sortDirection === 'desc' ? '▼' : '▲'}</span>
      )}
    </button>
  );

  if (povs.length === 0) {
    return (
      <div className="flex items-center justify-center h-96 text-muted-foreground font-mono text-sm">
        NO DATA AVAILABLE
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div className="bg-background rounded border border-border font-mono text-sm overflow-hidden">
        {/* Header Bar - Bloomberg style divider */}
        <div className="px-3 py-1.5 bg-muted border-b border-border text-xs">
          <span className="text-amber-400 font-bold">DETAIL VIEW</span>
        </div>

        {/* Column Headers */}
        <div className="grid grid-cols-[64px_minmax(0,1fr)_128px_84px_100px_84px_84px_84px] gap-2 px-3 py-2 bg-muted/50 border-b border-border text-xs uppercase tracking-wide">
          <SortHeader field="createdAt" label="Created" />
          <SortHeader field="title" label="Project name" />
          <SortHeader field="result" label="Result" />
          <SortHeader field="revenue" label="Revenue" className="justify-end" />
          <SortHeader field="endDate" label="Close" className="justify-center" />
          <SortHeader field="status" label="Status" className="justify-center" />
          <div className="text-center text-muted-foreground">Prog</div>
          <SortHeader field="owner" label="Owner" />
        </div>

        {/* Data Rows */}
        <div className="divide-y divide-border">
          {sortedPovs.map((pov, index) => {
            const { symbol, color, bg } = getStatusSymbol(pov.status);
            const revenue = pov.revenue ? parseFloat(pov.revenue.toString()) : 0;
            const daysRemaining = getDaysRemaining(pov.forecastDate || pov.endDate);
            const progress = pov.progress || 0;
            const isHovered = hoveredRow === pov.id;

            return (
              <div
                key={pov.id}
                className={cn(
                  "grid grid-cols-[64px_minmax(0,1fr)_128px_84px_100px_84px_84px_84px] gap-2 px-3 py-2 cursor-pointer transition-colors",
                  isHovered ? "bg-accent" : index % 2 === 0 ? "bg-background" : "bg-muted/30"
                )}
                onClick={() => router.push(`/pov/edit/${pov.id}?mode=project`)}
                onContextMenu={(e) => handleContextMenu(e, pov)}
                onMouseEnter={() => setHoveredRow(pov.id)}
                onMouseLeave={() => setHoveredRow(null)}
              >
                {/* Created (replaces the row number) */}
                {(() => {
                  const c = formatCreated(pov.createdAt, settings.timezone, settings.display?.dateFormat);
                  return (
                    <div className="text-muted-foreground text-xs flex items-center whitespace-nowrap" title={c.full}>
                      {c.short}
                    </div>
                  );
                })()}

                {/* Title + Customer */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="truncate">
                      <span className="text-foreground">{pov.title}</span>
                      <span className="text-muted-foreground ml-2 text-xs">{pov.customerName}</span>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="font-mono text-xs">
                    <p className="font-bold">{pov.title}</p>
                    <p className="text-muted-foreground">{pov.customerName}</p>
                    {pov.salesTheatre && <p className="text-muted-foreground">{pov.salesTheatre}</p>}
                  </TooltipContent>
                </Tooltip>

                {/* How the latest run ended; opens Progress & cost (owner, 2026-12-30) */}
                <ResultCell povId={pov.id} title={pov.title} result={results.data?.[pov.id]} state={results.isError ? 'failed' : results.data ? 'ready' : 'loading'} />

                {/* Revenue */}
                <div className="text-right text-green-400 font-bold">
                  ${formatCurrency(revenue)}
                </div>

                {/* Close date, and the days left until it */}
                <div className="flex items-center justify-center gap-2 whitespace-nowrap text-muted-foreground" title={daysRemaining >= 0 ? `${daysRemaining} days left` : `${-daysRemaining} days past the close date`}>
                  {formatDate(pov.forecastDate || pov.endDate)}
                  <span className={cn("text-xs font-bold", getDaysColor(daysRemaining))}>{daysRemaining > 0 ? `+${daysRemaining}` : daysRemaining}</span>
                </div>

                {/* Status Symbol */}
                <div className="flex items-center justify-center">
                  <span className={cn("px-2 py-0.5 rounded text-xs", bg, color)}>
                    {symbol} {pov.status.substring(0, 4)}
                  </span>
                </div>

                {/* Progress Bar */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        progress >= 80 ? "bg-green-500" :
                        progress >= 50 ? "bg-amber-500" :
                        "bg-red-500"
                      )}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <span className="text-xs text-muted-foreground w-8">{progress}%</span>
                </div>

                {/* Owner */}
                <div className="text-muted-foreground text-xs truncate">
                  {pov.owner?.name?.split(' ')[0] || '—'}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer - Summary Row */}
        <div className="grid grid-cols-[64px_minmax(0,1fr)_128px_84px_100px_84px_84px_84px] gap-2 px-3 py-2 bg-muted border-t border-border text-xs font-bold">
          <div></div>
          <div className="text-amber-400">TOTAL ({totals.count})</div>
          <div></div>
          <div className="text-right text-green-400">${formatCurrency(totals.totalRevenue)}</div>
          <div></div>
          <div></div>
          <div className="text-center text-muted-foreground">{Math.round(totals.avgProgress)}%</div>
          <div></div>
        </div>

        {/* Action Bar */}
        <div className="flex items-center justify-end px-3 py-2 bg-muted/50 border-t border-border text-xs">
          <span className="text-muted-foreground">Click a project to open it • Click its result for progress &amp; cost • Right-click for more</span>
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 min-w-[180px] rounded-md border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* UAT 2026-11-04 (owner): a plain click opens the task editor (?mode=project); the menu offers Progress & cost / Edit / Delete (2026-12-30). */}
          <button
            className="relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              router.push(`/pov/view/${contextMenu.pov.id}`);
              setContextMenu(null);
            }}
          >
            <BarChart3 className="mr-2 h-4 w-4" />
            Progress &amp; cost
          </button>
          <button
            className="relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              router.push(`/pov/edit/${contextMenu.pov.id}`);
              setContextMenu(null);
            }}
          >
            <GitBranch className="mr-2 h-4 w-4" />
            Edit
          </button>
          <div className="-mx-1 my-1 h-px bg-muted" />
          <button
            className="relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => handleDeleteClick(contextMenu.pov)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Delete
          </button>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50" onClick={handleDeleteCancel} />
          <div className="relative bg-card p-6 rounded-lg shadow-lg max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold mb-4">Delete POV</h3>
            <p className="text-muted-foreground mb-6">
              Are you sure you want to delete &ldquo;{povToDelete?.title}&rdquo;? This action cannot be undone and will permanently remove the POV and all associated data.
            </p>
            <div className="flex justify-end space-x-3">
              <Button
                variant="outline"
                onClick={handleDeleteCancel}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Delete POV'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </TooltipProvider>
  );
}

export default POVBloombergView;
