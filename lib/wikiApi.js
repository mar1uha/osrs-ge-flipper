import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const BASE_URL = 'https://prices.runescape.wiki/api/v1/osrs';
export const DEFAULT_USER_AGENT = 'LocalOSRSFlipper - Contact: local@user.app';
export const TIMESTEPS = ['5m', '1h'];

const SECOND = 1000;
const MAPPING_TTL = 24 * 60 * 60 * SECOND;
const LATEST_TTL = 30 * SECOND;
const HOURLY_TTL = 60 * SECOND;
const TIMESERIES_TTL = 60 * SECOND;
const RETRY_DELAY = 15 * SECOND;
const TIMEOUT = 15 * SECOND;
const MAX_TIMESERIES = 100;

/**
 * Client for the OSRS Wiki real-time prices API.
 * Each getter resolves to { data, fetchedAt, stale, error }. If a refresh
 * fails, the last good data is returned with stale: true.
 */
export function createWikiApi({
  cacheDir,
  userAgent = DEFAULT_USER_AGENT,
  fetch: fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const mappingFile = cacheDir && path.join(cacheDir, 'mapping.json');

  // The only place that talks to the API, so every request has the User-Agent.
  async function request(endpoint) {
    const response = await fetchImpl(`${BASE_URL}${endpoint}`, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) {
      throw new Error(`OSRS Wiki API returned ${response.status} for ${endpoint}`);
    }
    return response.json();
  }

  async function refresh(key, load) {
    try {
      const entry = { data: await load(), fetchedAt: now() };
      cache.set(key, entry);
      return { ...entry, stale: false, error: null };
    } catch (error) {
      const old = cache.get(key);
      if (!old) throw error;
      old.retryAt = now() + RETRY_DELAY;
      old.error = error.message;
      return { data: old.data, fetchedAt: old.fetchedAt, stale: true, error: error.message };
    }
  }

  async function cached(key, ttl, load) {
    const entry = cache.get(key);
    if (entry && now() - entry.fetchedAt < ttl) {
      return { data: entry.data, fetchedAt: entry.fetchedAt, stale: false, error: null };
    }
    if (entry?.retryAt > now()) {
      return { data: entry.data, fetchedAt: entry.fetchedAt, stale: true, error: entry.error };
    }
    if (!inFlight.has(key)) {
      inFlight.set(key, refresh(key, load).finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }

  async function getData(endpoint) {
    const body = await request(endpoint);
    if (!body?.data || typeof body.data !== 'object') {
      throw new Error(`Unexpected response from ${endpoint}`);
    }
    return body.data;
  }

  let diskRead;
  async function readMappingFile() {
    try {
      const saved = JSON.parse(await readFile(mappingFile, 'utf8'));
      if (Array.isArray(saved.data) && saved.data.length && Number.isFinite(saved.fetchedAt)) {
        cache.set('mapping', { data: saved.data, fetchedAt: saved.fetchedAt });
      }
    } catch {
      // Missing or damaged cache file: it is fetched again.
    }
  }

  async function loadMapping() {
    const data = await request('/mapping');
    if (!Array.isArray(data) || !data.length) throw new Error('Unexpected response from /mapping');
    if (mappingFile) {
      try {
        await mkdir(cacheDir, { recursive: true });
        // Write then rename, so a crash can't leave half a file.
        await writeFile(`${mappingFile}.tmp`, JSON.stringify({ fetchedAt: now(), data }));
        await rename(`${mappingFile}.tmp`, mappingFile);
      } catch (error) {
        console.warn(`Could not save the item cache: ${error.message}`);
      }
    }
    return data;
  }

  return {
    async mapping() {
      if (mappingFile) await (diskRead ??= readMappingFile());
      return cached('mapping', MAPPING_TTL, loadMapping);
    },
    latest: () => cached('latest', LATEST_TTL, () => getData('/latest')),
    hourly: () => cached('1h', HOURLY_TTL, () => getData('/1h')),
    async timeseries(id, timestep) {
      const key = `timeseries:${id}:${timestep}`;
      const result = await cached(key, TIMESERIES_TTL, () =>
        getData(`/timeseries?id=${id}&timestep=${timestep}`),
      );
      const saved = [...cache.keys()].filter((k) => k.startsWith('timeseries:'));
      for (const old of saved.slice(0, Math.max(0, saved.length - MAX_TIMESERIES))) {
        cache.delete(old);
      }
      return result;
    },
  };
}
