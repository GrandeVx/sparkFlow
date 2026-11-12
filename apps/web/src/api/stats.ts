import { statsResponseSchema, type StatsResponse } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';

// How long runs took on this Spark (`GET /app-api/stats`), grouped by engine and work; undefined until it answers.
export const statsKey = ['app', 'stats'] as const;
export const useRunStats = () =>
  useQuery({
    queryKey: statsKey,
    queryFn: async (): Promise<StatsResponse> => {
      const res = await fetch('/app-api/stats');
      if (!res.ok) throw new Error(`/app-api/stats failed (${res.status})`);
      return statsResponseSchema.parse(await res.json());
    },
    staleTime: 60_000,
  });
