import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProjectResult } from '@/lib/pov/project-results';

export interface ProjectResults { byId?: Record<string, ProjectResult>; failed: boolean }

/** How the latest run of each of these projects ended. Give it every project of the list, not the filtered ones: a filter must not cause a new request. */
export function useProjectResults(povs: Array<{ id: string }>): ProjectResults {
  const ids = useMemo(() => povs.map((p) => p.id).sort(), [povs]);
  const { data, isError } = useQuery<Record<string, ProjectResult>>({
    queryKey: ['run-results', ids.join(',')],
    queryFn: async ({ signal }) => {
      const parts: string[][] = []; for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
      return Object.assign({}, ...await Promise.all(parts.map(async (part) => {
        const res = await fetch(`/api/pov/run-results?ids=${part.join(',')}`, { signal }); if (!res.ok) throw new Error(`API error: ${res.status}`); return (await res.json()).data;
      })));
    },
    enabled: ids.length > 0, staleTime: 60_000,
  });
  return { byId: data, failed: isError };
}
