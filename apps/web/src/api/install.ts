import { studioInstallSchema, type StudioInstall } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { z } from 'zod';
import { capabilitiesQuery, discoverQuery } from './studio';

const installKey = ['studio', 'install'];
const refusalSchema = z.looseObject({ error: z.string().optional(), detail: z.string().optional() });

// Studio's reason for a refused install ("needs about 40 GB and the disk has 30 GB free"), else the status.
async function refusal(res: Response, what: string): Promise<Error> {
  const body = refusalSchema.safeParse(await res.json().catch(() => null)).data;
  return new Error(body?.error ?? body?.detail ?? `${what} failed (${res.status})`);
}

async function post(url: string, body: object, what: string): Promise<void> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw await refusal(res, what);
}

// The install Studio runs (one at a time), read every 1.5 s while it runs. When it ends, Studio scans the disk again:
// its catalogue and capabilities are read again then, and once more a little later, when the scan is done.
export function useStudioInstall(): StudioInstall | undefined {
  const client = useQueryClient();
  const job = useQuery({
    queryKey: installKey,
    queryFn: async () => {
      const res = await fetch('/api/discover/install');
      if (!res.ok) throw new Error(`/api/discover/install failed (${res.status})`);
      return studioInstallSchema.parse(await res.json());
    },
    refetchInterval: (query) => (query.state.data?.state === 'running' ? 1500 : 15_000),
  }).data;
  const was = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ended = was.current === 'running' && job?.state !== 'running';
    was.current = job?.state;
    if (!ended) return;
    const reread = () => Promise.all([client.invalidateQueries({ queryKey: discoverQuery.queryKey }), client.invalidateQueries({ queryKey: capabilitiesQuery.queryKey })]);
    void reread();
    const later = setTimeout(() => void reread(), 8000);
    return () => clearTimeout(later);
  }, [job?.state, client]);
  return job;
}

// Starts Studio's installer for `need` (`POST /api/discover/install`), or cancels the one running.
export function useInstallActions() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: installKey });
  const install = useMutation({ mutationFn: (need: string) => post('/api/discover/install', { need }, 'The install'), onSettled: settle });
  const cancel = useMutation({ mutationFn: () => post('/api/discover/install/cancel', {}, 'Cancelling the install'), onSettled: settle });
  return { install, cancel };
}
