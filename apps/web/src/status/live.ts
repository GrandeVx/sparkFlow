import { studioJobListSchema, studioTelemetrySchema, type StudioJobList, type StudioTelemetry } from '@spark-flow/core';
import { useEffect } from 'react';
import type { z } from 'zod';
import { create } from 'zustand';

type Live = { telemetry: StudioTelemetry | null; jobs: StudioJobList; connected: boolean };

// What Studio is doing, from its event stream: machine telemetry every 2 s, and the job list when it changes.
export const useLive = create<Live>()(() => ({ telemetry: null, jobs: [], connected: false }));

// The event's JSON, or undefined (which no schema takes) when it is not JSON.
function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const FIRST_RETRY = 1000;
const LAST_RETRY = 30_000;

// Opens `/api/events` for the page's lifetime. EventSource reconnects by itself after a dropped stream, but not
// after an error answer (our proxy's 502 while Studio restarts): then it is opened again, waiting longer each time.
export function useStudioEvents() {
  useEffect(() => {
    const warned = new Set<string>();
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = FIRST_RETRY;

    const open = () => {
      const opened = new EventSource('/api/events');
      source = opened;
      const read = <T,>(name: string, schema: z.ZodType<T>, apply: (value: T) => Partial<Live>) =>
        opened.addEventListener(name, (event) => {
          const parsed = schema.safeParse(json(String(event.data)));
          if (parsed.success) {
            wait = FIRST_RETRY;
            return useLive.setState({ ...apply(parsed.data), connected: true });
          }
          if (!warned.has(name)) console.error(`[events] Studio sent a ${name} event we cannot read`, parsed.error);
          warned.add(name);
        });
      read('telemetry', studioTelemetrySchema, (telemetry) => ({ telemetry }));
      read('jobs', studioJobListSchema, (jobs) => ({ jobs }));
      opened.onerror = () => {
        useLive.setState({ connected: false });
        if (opened.readyState !== EventSource.CLOSED) return;
        opened.close();
        retry = setTimeout(open, wait);
        wait = Math.min(wait * 2, LAST_RETRY);
      };
    };

    open();
    return () => {
      clearTimeout(retry);
      source?.close();
    };
  }, []);
}
