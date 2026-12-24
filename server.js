import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFlips } from './lib/flips.js';
import { lastNights, rankOvernight, RECENT_HOURS, SLEEP_RANGE, sleepLength } from './lib/overnight.js';
import { rankTop, WINDOWS } from './lib/top.js';
import { createWikiApi, TIMESTEPS } from './lib/wikiApi.js';

// The top flips stay the same for this long, so there is time to act on them.
export const TOP_HOLD_MS = 25 * 60_000;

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

/** Keeps each list of top flips for TOP_HOLD_MS. `rank` returns { stale, ...list }. */
function createHold(now) {
  const kept = new Map();
  const pending = new Map();

  async function build(key, rank) {
    const { stale, ...list } = await rank();
    // Don't hold a list for 25 minutes if it was built from outdated prices.
    if (stale) return { ...list, nextUpdate: null };
    const top = { ...list, nextUpdate: now() + TOP_HOLD_MS };
    kept.set(key, top);
    return top;
  }

  return async (key, rank) => {
    const last = kept.get(key);
    if (last && now() < last.nextUpdate) return last;
    if (!pending.has(key)) {
      pending.set(key, build(key, rank).finally(() => pending.delete(key)));
    }
    try {
      return await pending.get(key);
    } catch (error) {
      if (!last) throw error;
      return { ...last, nextUpdate: null };
    }
  };
}

/** Live rows plus the last finished hours, which every ranking needs. */
async function loadRecent(api, hours) {
  const sources = await Promise.all([api.mapping(), api.latest(), api.hourly(), api.history(hours)]);
  const [mapping, latest, hourly, history] = sources;
  return {
    rows: buildFlips(mapping.data, latest.data, hourly.data).items,
    history,
    stale: sources.some((source) => source.stale),
  };
}

async function handleTop(api, hold, params, res) {
  const hours = Number(params.get('hours') ?? 8);
  if (!WINDOWS.includes(hours)) {
    return sendJson(res, 400, { error: `Expected hours to be one of ${WINDOWS.join(', ')}.` });
  }
  sendJson(res, 200, await hold(`top:${hours}`, async () => {
    const { rows, history, stale } = await loadRecent(api, hours);
    return { stale, hours, endsAt: history.endsAt, items: rankTop(rows, history.data) };
  }));
}

async function handleOvernight(api, hold, params, res) {
  const [from, to] = ['from', 'to'].map((name) => params.get(name) ?? '');
  if (![from, to].every((hour) => /^\d{1,2}$/.test(hour) && Number(hour) < 24)) {
    return sendJson(res, 400, { error: 'Expected from and to as hours between 0 and 23.' });
  }
  const [shortest, longest] = SLEEP_RANGE;
  const length = sleepLength(Number(from), Number(to));
  if (length < shortest || length > longest) {
    return sendJson(res, 400, { error: `Choose between ${shortest} and ${longest} hours of sleep.` });
  }
  sendJson(res, 200, await hold(`overnight:${Number(from)}:${Number(to)}`, async () => {
    const { rows, history, stale } = await loadRecent(api, RECENT_HOURS);
    const nights = lastNights(Number(from), Number(to), history.endsAt);
    const data = await api.hours(nights.flatMap((night) => [...night.sleep, ...night.morning]));
    const load = (hours) => hours.map((timestamp) => data.get(timestamp));
    const loaded = nights.map((night) => ({ sleep: load(night.sleep), morning: load(night.morning) }));
    return { stale, nights: nights.length, items: rankOvernight(rows, history.data, loaded) };
  }));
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

export function createServer(api, { now = Date.now } = {}) {
  const hold = createHold(now);
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      if (url.pathname === '/api/flips') return await handleFlips(api, res);
      if (url.pathname === '/api/top') return await handleTop(api, hold, url.searchParams, res);
      if (url.pathname === '/api/overnight') {
        return await handleOvernight(api, hold, url.searchParams, res);
      }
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
