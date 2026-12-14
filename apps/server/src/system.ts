import { Hono } from 'hono';
import { mkdir, statfs } from 'node:fs/promises';
import os from 'node:os';

// Standalone host storage and memory status (`GET /app-api/system/status`), requiring no Imagination Studio.
export function systemRoutes(dataDir: string): Hono {
  const app = new Hono();

  app.get('/status', async (c) => {
    await mkdir(dataDir, { recursive: true }).catch(() => undefined);
    const disk = await statfs(dataDir)
      .then((fs) => ({
        freeGb: Math.round(((fs.bavail * fs.bsize) / 1024 ** 3) * 10) / 10,
        totalGb: Math.round(((fs.blocks * fs.bsize) / 1024 ** 3) * 10) / 10,
      }))
      .catch(() => null);
    const memory = {
      freeGb: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
      totalGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    };
    return c.json({ disk, memory });
  });

  return app;
}
