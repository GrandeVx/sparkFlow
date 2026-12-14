import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const systemStatusSchema = z.object({
  disk: z.object({ freeGb: z.number(), totalGb: z.number() }).nullable(),
  memory: z.object({ freeGb: z.number(), totalGb: z.number() }),
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

export const useSystemStatus = () =>
  useQuery<SystemStatus | null>({
    queryKey: ['app', 'system', 'status'],
    queryFn: async () => {
      const res = await fetch('/app-api/system/status');
      if (!res.ok) return null;
      return systemStatusSchema.parse(await res.json());
    },
    refetchInterval: 30_000,
    retry: false,
  });
