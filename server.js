import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFlips } from './lib/flips.js';
import { rankTop, WINDOWS } from './lib/top.js';
import { createWikiApi, TIMESTEPS } from './lib/wikiApi.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// Only these files are served, so no request path ever reaches the disk.
const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['public/styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/chart.js': ['public/chart.js', 'text/javascript; charset=utf-8'],
  '/format.js': ['public/format.js', 'text/javascript; charset=utf-8'],
  '/vendor/lightweight-charts.js': [
    'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs',
    'text/javascript; charset=utf-8',
  ],
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function handleFlips(api, res) {
  const [mapping, latest, hourly] = await Promise.all([api.mapping(), api.latest(), api.hourly()]);
  const failed = [mapping, latest, hourly].filter((source) => source.stale);
  sendJson(res, 200, {
    updatedAt: latest.fetchedAt,
    warning: failed.length ? failed.map((source) => source.error).join('; ') : null,
    ...buildFlips(mapping.data, latest.data, hourly.data),
  });
}

async function handleTop(api, params, res) {
  const hours = Number(params.get('hours') ?? 8);
  if (!WINDOWS.includes(hours)) {
    return sendJson(res, 400, { error: `Expected hours to be one of ${WINDOWS.join(', ')}.` });
  }
  const [mapping, latest, hourly, history] = await Promise.all([
    api.mapping(), api.latest(), api.hourly(), api.history(hours),
  ]);
  const { items } = buildFlips(mapping.data, latest.data, hourly.data);
  sendJson(res, 200, { hours, endsAt: history.endsAt, items: rankTop(items, history.data) });
}

async function handleTimeseries(api, params, res) {
  const id = params.get('id') ?? '';
  const timestep = params.get('timestep') ?? '5m';
  if (!/^\d{1,7}$/.test(id) || !TIMESTEPS.includes(timestep)) {
    return sendJson(res, 400, { error: 'Expected a numeric id and a timestep of 5m or 1h.' });
  }
  const { data, stale, error } = await api.timeseries(Number(id), timestep);
  sendJson(res, 200, { data, warning: stale ? error : null });
}

export function createServer(api) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      if (url.pathname === '/api/flips') return await handleFlips(api, res);
      if (url.pathname === '/api/top') return await handleTop(api, url.searchParams, res);
      if (url.pathname === '/api/timeseries') {
        return await handleTimeseries(api, url.searchParams, res);
      }
      if (!Object.hasOwn(STATIC, url.pathname)) return sendJson(res, 404, { error: 'Not found' });
      const [file, type] = STATIC[url.pathname];
      const body = await readFile(path.join(ROOT, file));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch (error) {
      console.error(error.message);
      if (!res.headersSent) sendJson(res, 502, { error: error.message });
      else res.end();
    }
  });
}

function openBrowser(url) {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const url = `http://localhost:${port}`;
  const server = createServer(
    createWikiApi({
      cacheDir: path.join(ROOT, 'data'),
      userAgent: process.env.OSRS_USER_AGENT || undefined,
    }),
  );
  server.on('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error(`Port ${port} is already in use. The app may already be running at ${url}`);
    console.error('To use another port, set the PORT environment variable.');
    process.exit(1);
  });
  // Loopback only: the app is not reachable from other computers.
  server.listen(port, '127.0.0.1', () => {
    console.log(`OSRS GE Flipper is running at ${url} (Ctrl+C to stop)`);
    if (process.argv.includes('--open')) openBrowser(url);
  });
}
