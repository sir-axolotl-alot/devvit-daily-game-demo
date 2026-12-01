import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { api } from './routes/api';
import { menu } from './routes/menu';
import { triggers } from './routes/triggers';
import { journeys } from './routes/journeys';
import { forms } from './routes/forms';

// `app` handles browser/API traffic. `internal` holds callbacks that Devvit
// invokes for menus, forms, and scheduled or lifecycle triggers.
const app = new Hono();
const internal = new Hono();

// These suffixes match the endpoint paths registered in devvit.json.
internal.route('/menu', menu);
internal.route('/form', forms);
internal.route('/triggers', triggers);

// Game requests are made by the expanded client. Internal actions are invoked
// by Devvit, so their routes are grouped under a different prefix.
app.route('/api', api);
app.route('/internal', internal);
// Match the telemetry SDK's default base path. For example, startJourney()
// sends POST /api/telemetry/journey/start into this isolated Hono router.
app.route('/api/telemetry', journeys);

// Devvit supplies the server factory and port for its serverless runtime.
serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
