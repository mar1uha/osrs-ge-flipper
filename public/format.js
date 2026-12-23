const full = new Intl.NumberFormat('en-US');

/** 1,234,567 up to 10M, then 12.35M / 1.23B. Missing values become "-". */
export function gp(value) {
  if (value == null) return '-';
  const size = Math.abs(value);
  if (size >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (size >= 1e7) return `${(value / 1e6).toFixed(2)}M`;
  return full.format(value);
}

export const exact = (value) => (value == null ? '-' : full.format(value));

export function age(unixSeconds, now = Date.now()) {
  if (unixSeconds == null) return '-';
  const seconds = Math.max(0, Math.floor(now / 1000 - unixSeconds));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/** Reads "10m", "500k", "1.5b" or "1,000". Empty is null, nonsense is NaN. */
export function parseGp(text) {
  const clean = String(text).trim().toLowerCase().replace(/[,\s]/g, '');
  if (!clean) return null;
  const match = /^(\d+(?:\.\d+)?|\.\d+)([kmb]?)$/.exec(clean);
  if (!match) return NaN;
  return Math.round(Number(match[1]) * { '': 1, k: 1e3, m: 1e6, b: 1e9 }[match[2]]);
}
