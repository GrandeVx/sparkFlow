import { z } from 'zod';

// Tolerant readers for what Studio says about the machine. Readings Studio could not take are null.
const reading = z.number().nullish();

// `GET /api/telemetry/history` (app/telemetry.py): a sample every `interval_s`; `gpu` and `mem` in percent, `temp` in
// °C, `power` in W, `t` in Unix seconds.
export const telemetryHistorySchema = z.looseObject({
  interval_s: z.number(),
  samples: z.array(z.looseObject({ t: z.number(), gpu: reading, mem: reading, temp: reading, power: reading })),
});
export type TelemetryHistory = z.infer<typeof telemetryHistorySchema>;

// `GET /api/memory` (app/memory_manager.py state()): Studio's modules and what each holds, and the largest programs
// Studio did not start. `releasable_mb`: what its idle modules hold, which `POST /api/memory/release` gives back.
export const studioMemorySchema = z.looseObject({
  total_mb: reading,
  available_mb: reading,
  floor_mb: reading,
  releasable_mb: reading,
  guard: z.string().nullish(),
  modules: z
    .array(z.looseObject({ name: z.string(), label: z.string(), loaded: z.boolean(), held_mb: z.number(), idle: z.boolean() }))
    .catch([]),
  others: z
    .array(z.looseObject({ pid: z.number(), name: z.string(), mb: z.number(), gpu: z.boolean().catch(false) }))
    .catch([]),
});
export type StudioMemory = z.infer<typeof studioMemorySchema>;
