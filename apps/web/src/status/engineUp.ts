import type { VideoEngineView } from '@spark-flow/core';

export const reminder = "Do not start renders from Studio's own page: both together can run out of memory.";

// The engines that hold the Spark's memory (starting, loaded or stopping), in a few words each.
export function enginesUp(engines: readonly VideoEngineView[] | undefined) {
  const words = { starting: 'starting', running: 'loaded', stopping: 'stopping' } as const;
  return (engines ?? []).flatMap((engine) => {
    const { state } = engine.service;
    return state === 'starting' || state === 'running' || state === 'stopping'
      ? [{ engine, text: `${engine.label} ${words[state]}`, busy: state !== 'running' }]
      : [];
  });
}
