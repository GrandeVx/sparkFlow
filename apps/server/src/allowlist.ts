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
  { method: 'GET', path: '/api/storage' },
  { method: 'GET', path: '/api/discover' },
  { method: 'GET', path: '/api/edit/state' },
  { method: 'GET', path: '/api/voice/state' },
  { method: 'GET', path: '/api/music/state' },
  { method: 'GET', path: '/api/sound/state' },
  { method: 'GET', path: '/files/*' },
] as const satisfies readonly { method: 'GET' | 'POST'; path: string }[];
