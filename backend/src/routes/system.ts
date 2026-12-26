import { Hono } from 'hono';
import { serverManager } from '../serverManager.js';
import {
  getDeviceSpecs,
  getSystemStats,
  getTelemetryHistory,
} from '../system.js';
import { isTelemetryEnabled, setTelemetryEnabled } from '../telemetry.js';

export const systemRoutes = new Hono();

systemRoutes.get('/', (c) => {
  return c.json(getSystemStats());
});

systemRoutes.get('/telemetry', (c) => {
  return c.json({
    specs: getDeviceSpecs(),
    stats: getSystemStats(),
    history: getTelemetryHistory(),
    tps: serverManager.getAllTpsHistories(),
  });
});

systemRoutes.get('/telemetry-settings', (c) => {
  return c.json({ enabled: isTelemetryEnabled() });
});

systemRoutes.put('/telemetry-settings', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
  const enabled = setTelemetryEnabled(Boolean(body.enabled));
  return c.json({ enabled });
});
