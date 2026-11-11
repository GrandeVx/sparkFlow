// The only Studio routes the proxy forwards. Anything else is a 404.
// Adding a Studio route means adding it here, explicitly. Jobs are submitted and cancelled by the runner only.
export const studioRoutes = [
  { method: 'GET', path: '/api/state' },
  { method: 'GET', path: '/api/jobs' },
  { method: 'GET', path: '/api/jobs/:id' },
  { method: 'POST', path: '/api/estimate' },
  { method: 'POST', path: '/api/upload' },
  { method: 'POST', path: '/api/frame' },
  { method: 'GET', path: '/api/probe' },
  { method: 'GET', path: '/api/library' },
  { method: 'GET', path: '/api/events' },
  { method: 'GET', path: '/api/telemetry' },
  { method: 'GET', path: '/api/telemetry/history' },
  { method: 'GET', path: '/api/memory' },
  // Gives back Studio's idle modules (ComfyUI's cache, voice, music); never touches what a running job uses.
  { method: 'POST', path: '/api/memory/release' },
  { method: 'GET', path: '/api/storage' },
  { method: 'GET', path: '/api/discover' },
  { method: 'GET', path: '/api/edit/state' },
  { method: 'GET', path: '/api/voice/state' },
  // A take's record (its word check, length) and, while it is made, its sound as it comes (app/voice.py).
  { method: 'GET', path: '/api/voice/takes/:id' },
  { method: 'GET', path: '/api/voice/takes/:id/live' },
  { method: 'GET', path: '/api/music/state' },
  { method: 'GET', path: '/api/music/takes/:id' },
  { method: 'GET', path: '/api/sound/state' },
  // The Library's actions, each ready or why not: the Upscale node reads its methods and sizes there.
  { method: 'GET', path: '/api/actions' },
  { method: 'GET', path: '/files/*' },
] as const satisfies readonly { method: 'GET' | 'POST'; path: string }[];
