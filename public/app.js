import { clearChart, drawChart } from '/chart.js';
import { age, exact, gp, parseGp } from '/format.js';

const PAGE_SIZE = 100;
const AUTO_REFRESH_MS = 60_000;
const STALE_SECONDS = 3600;
const STORAGE_KEY = 'ge-flipper-settings';

const DEFAULTS = {
  search: '',
  minVolume: '100',
  minPrice: '',
  maxPrice: '',
  members: 'all',
  fresh: false,
  hideNegative: true,
  showCapital: false,
  showAlch: false,
  auto: false,
  sortKey: 'potentialProfit',
  sortDir: 'desc',
  topHours: '8',
  sleepFrom: '23',
  sleepTo: '7',
};
const TOP_COUNT = 5;
const TOP_RETRY_MS = 60_000;
const TEXT_FIELDS = ['search', 'minVolume', 'minPrice', 'maxPrice'];
const SLEEP_FIELDS = ['sleepFrom', 'sleepTo'];
const CHECKBOXES = ['fresh', 'hideNegative', 'showCapital', 'showAlch', 'auto'];

// A flip needs a buy and a sale, so a price is as old as the older of the two.
const lastTrade = (row) =>
  row.highTime == null || row.lowTime == null ? null : Math.min(row.highTime, row.lowTime);
const isOld = (row) => lastTrade(row) == null || Date.now() / 1000 - lastTrade(row) > STALE_SECONDS;

const COLUMNS = [
  { key: 'name', label: 'Item', first: 'asc' },
  { key: 'buyPrice', label: 'Buy price', help: 'Latest instant-sell price (low)' },
  { key: 'sellPrice', label: 'Sell price', help: 'Latest instant-buy price (high)' },
  { key: 'tax', label: 'GE tax', help: '2% of the sell price, at most 5M' },
  { key: 'margin', label: 'Net margin', signed: true, help: 'Sell price - buy price - tax' },
  { key: 'roi', label: 'ROI', signed: true, help: 'Net margin / buy price' },
  { key: 'volume', label: 'Volume (1h)', help: 'Items traded in the last hour' },
  { key: 'limit', label: 'Buy limit (4h)' },
  { key: 'maxProfit', label: 'Max profit', signed: true, help: 'Net margin x buy limit' },
  { key: 'potentialProfit', label: 'Potential profit', signed: true, help: 'Realistic 4h profit: assumes you get 10% of the trades on the slower side, up to the buy limit' },
  { key: 'capital', label: 'Capital', setting: 'showCapital', help: 'Buy price x buy limit' },
  { key: 'alchProfit', label: 'High alch profit', signed: true, setting: 'showAlch', help: 'High alch value - buy price - nature rune' },
  { key: 'age', label: 'Last trade', first: 'asc', help: 'Age of the older of the last buy and last sale' },
];

const $ = (id) => document.getElementById(id);
const settings = loadSettings();
let items = [];
let natureRunePrice = null;
let updatedAt = null;
let page = 0;
let loading = false;
let autoTimer;
let openItemId = null;
let topItems = [];
let topRequest = 0;
let topNextUpdate = null;
let topTimer;

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    const valid = Object.entries(saved).filter(([k, v]) => typeof v === typeof DEFAULTS[k]);
    const merged = { ...DEFAULTS, ...Object.fromEntries(valid) };
    if (!COLUMNS.some((column) => column.key === merged.sortKey)) merged.sortKey = DEFAULTS.sortKey;
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked; the app works without it.
  }
}

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---- Filtering and sorting ----

function numberFilter(id) {
  const value = parseGp(settings[id]);
  const invalid = Number.isNaN(value);
  $(id).setAttribute('aria-invalid', invalid);
  $(id).title = invalid ? 'Use a number such as 500k, 10m or 1,000' : '';
  return invalid ? null : value;
}

const matchesMembers = (row) =>
  settings.members === 'all' || row.members === (settings.members === 'members');

/** The top 5 that match the price and members filters. */
function bestTop() {
  const minPrice = numberFilter('minPrice') ?? 0;
  const maxPrice = numberFilter('maxPrice') ?? Infinity;
  return topItems
    .filter((row) => matchesMembers(row) && row.buyPrice >= minPrice && row.buyPrice <= maxPrice)
    .slice(0, TOP_COUNT);
}

/** Rows for the table. `ranks` maps each top 5 item's id to its place. */
function visibleItems(ranks) {
  const search = settings.search.trim().toLowerCase();
  const minVolume = numberFilter('minVolume') ?? 0;
  const minPrice = numberFilter('minPrice') ?? 0;
  const maxPrice = numberFilter('maxPrice') ?? Infinity;

  const shown = items.filter(
    (row) =>
      row.name.toLowerCase().includes(search) &&
      // The top 5 already passed the price and members filters, and always show.
      (ranks.has(row.id) ||
        (row.volume >= minVolume &&
          row.buyPrice >= minPrice &&
          row.buyPrice <= maxPrice &&
          matchesMembers(row) &&
          !(settings.hideNegative && row.margin < 0) &&
          !(settings.fresh && isOld(row)))),
  );

  const { sortKey } = settings;
  const direction = settings.sortDir === 'asc' ? 1 : -1;
  // Age counts up as the timestamp goes down.
  const value = (row) =>
    sortKey === 'age' ? (lastTrade(row) == null ? null : -lastTrade(row)) : row[sortKey];
  // The top 5 lead the normal view. Once you pick a sort, they follow it too.
  const place = (row) => (isDefaultSort() && ranks.get(row.id)) || Infinity;
  return shown.sort((a, b) => {
    if (place(a) !== place(b)) return place(a) - place(b);
    const [x, y] = [value(a), value(b)];
    // Missing values go last in both directions.
    if (x == null || y == null) return (x == null) - (y == null) || a.name.localeCompare(b.name);
    const order = sortKey === 'name' ? x.localeCompare(y) : x - y;
    return order * direction || a.name.localeCompare(b.name);
  });
}

// ---- Table ----

const activeColumns = () => COLUMNS.filter((column) => !column.setting || settings[column.setting]);
const signClass = (value) => (value > 0 ? 'gain' : value < 0 ? 'loss' : '');
const iconUrl = (icon) =>
  `https://oldschool.runescape.wiki/images/${encodeURIComponent(icon.replaceAll(' ', '_'))}`;

function badge(kind, text, title) {
  return element('span', { className: `badge ${kind}`, textContent: text, title });
}

function taxBadge(row) {
  if (row.taxStatus === 'exempt') return badge('exempt', 'EXEMPT', 'No GE tax on this item');
  if (row.taxStatus === 'capped') return badge('capped', 'CAP', 'Tax has reached the 5M cap');
  return '';
}

function itemIcon(row) {
  const image = element('img', { alt: '', loading: 'lazy', width: 24, height: 24 });
  image.onerror = () => { image.style.visibility = 'hidden'; };
  if (row.icon) image.src = iconUrl(row.icon);
  else image.style.visibility = 'hidden';
  return image;
}

function nameCell(row, rank) {
  const cell = element('div', { className: 'item' });
  cell.append(itemIcon(row), element('button', { type: 'button', textContent: row.name, title: row.name }));
  if (rank) cell.append(badge('top', `TOP ${rank}`, `Number ${rank} in the ${$('topTitle').textContent.toLowerCase()} above`));
  if (row.isBond) cell.append(badge('bond', 'RESALE FEE', 'A bond needs a fee before it can be resold'));
  return cell;
}

function cellFor(row, column, rank) {
  const cell = element('td');
  const value = row[column.key];
  if (column.key === 'name') {
    cell.append(nameCell(row, rank));
  } else if (column.key === 'age') {
    cell.textContent = age(lastTrade(row));
    cell.title = `Last bought at sell price: ${age(row.highTime)}\nLast sold at buy price: ${age(row.lowTime)}`;
    if (isOld(row)) cell.className = 'old';
  } else if (column.key === 'roi') {
    cell.textContent = `${value.toFixed(2)}%`;
  } else {
    cell.textContent = gp(value);
    cell.title = exact(value);
    if (column.key === 'tax') cell.append(taxBadge(row));
  }
  if (column.signed) cell.className = signClass(value);
  return cell;
}

function renderHead() {
  $('head').replaceChildren(
    ...activeColumns().map((column) => {
      const button = element('button', { type: 'button', textContent: column.label, title: column.help ?? '' });
      button.dataset.sort = column.key;
      const head = element('th', { scope: 'col' }, button);
      if (column.key === settings.sortKey) {
        head.setAttribute('aria-sort', settings.sortDir === 'asc' ? 'ascending' : 'descending');
      }
      return head;
    }),
  );
}

function render() {
  const ranks = new Map(bestTop().map((row, index) => [row.id, index + 1]));
  const shown = visibleItems(ranks);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  page = Math.min(page, pages - 1);
  const columns = activeColumns();
  $('rows').replaceChildren(
    ...shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => {
      const line = element('tr', {}, ...columns.map((column) => cellFor(row, column, ranks.get(row.id))));
      line.dataset.id = row.id;
      return line;
    }),
  );
  $('empty').hidden = shown.length > 0 || !updatedAt;
  $('empty').textContent = 'No items match these filters. Try a lower minimum volume or reset the filters.';
  $('count').textContent = updatedAt ? `${exact(shown.length)} of ${exact(items.length)} items` : '';
  $('page').textContent = `Page ${page + 1} of ${pages}`;
  $('prev').disabled = page === 0;
  $('next').disabled = page >= pages - 1;
}

// ---- Active sorting and filters ----

const isDefaultSort = () =>
  settings.sortKey === DEFAULTS.sortKey && settings.sortDir === DEFAULTS.sortDir;
const clearSort = () => ({ sortKey: DEFAULTS.sortKey, sortDir: DEFAULTS.sortDir });

function sortLabel() {
  const { label } = COLUMNS.find((column) => column.key === settings.sortKey);
  const ascending = settings.sortDir === 'asc';
  const words = { name: ['A to Z', 'Z to A'], age: ['newest first', 'oldest first'] };
  const [up, down] = words[settings.sortKey] ?? ['low to high', 'high to low'];
  return `Sorted by ${label}: ${ascending ? up : down}`;
}

/** Each active filter as [text, the settings that remove it]. */
function activeFilters() {
  return [
    settings.search.trim() && [`Name: ${settings.search.trim()}`, { search: '' }],
    settings.minVolume.trim() && [`Volume at least ${settings.minVolume}/h`, { minVolume: '' }],
    settings.minPrice.trim() && [`Buy price from ${settings.minPrice}`, { minPrice: '' }],
    settings.maxPrice.trim() && [`Buy price up to ${settings.maxPrice}`, { maxPrice: '' }],
    settings.members !== 'all' && [settings.members === 'f2p' ? 'F2P only' : 'Members only', { members: 'all' }],
    settings.fresh && ['Old prices hidden', { fresh: false }],
    settings.hideNegative && ['Negative margins hidden', { hideNegative: false }],
  ].filter(Boolean);
}

function applySettings(changes) {
  Object.assign(settings, changes);
  syncInputs();
  changed({ head: true });
}

function renderChips() {
  const chip = ([text, changes]) => {
    const button = element('button', { type: 'button', className: 'chip', textContent: text, title: 'Remove' });
    button.addEventListener('click', () => applySettings(changes));
    return button;
  };
  const filters = activeFilters();
  const chips = [
    isDefaultSort() ? element('span', { textContent: sortLabel() }) : chip([sortLabel(), clearSort()]),
    ...filters.map(chip),
  ];
  if (filters.length) {
    const all = element('button', { type: 'button', id: 'clearFilters', textContent: 'Remove all filters' });
    all.addEventListener('click', () => applySettings(Object.assign({}, ...filters.map(([, changes]) => changes))));
    chips.push(all);
  }
  $('chips').replaceChildren(...chips);
}

// ---- Top flips ----

const isOvernight = () => settings.topHours === 'night';

function renderTop() {
  const overnight = isOvernight();
  $('topTitle').textContent = overnight ? 'Top 5 overnight flips' : 'Top 5 flips';
  $('sleep').hidden = !overnight;
  const best = bestTop();
  $('topList').replaceChildren(
    ...best.map((row, index) => {
      const card = element(
        'button',
        { type: 'button', title: overnight ? 'Profitable on each of the last 3 nights' : `Profitable in ${row.goodHours} of the last ${settings.topHours} hours` },
        element('span', { className: 'top-name' }, itemIcon(row), element('span', { textContent: `${index + 1}. ${row.name}` })),
        element('span', { className: 'top-profit gain', textContent: `+${gp(row.profit)}` }),
        element('span', { className: 'top-detail', textContent: `Buy ${exact(row.units)} at ${gp(row.buyPrice)}, sell ${overnight ? 'in the morning ' : ''}at ${gp(row.sellPrice)}` }),
        element('span', { className: 'top-detail', textContent: `${gp(row.margin)} each after tax, ${row.roi.toFixed(1)}% ROI` }),
      );
      card.addEventListener('click', () => openPanel(row.id));
      return element('li', {}, card);
    }),
  );
  if (topItems.length && !best.length) $('topNote').textContent = 'No steady flips match your price and members filters.';
  else if (topItems.length) {
    const next = topNextUpdate
      ? `Next update at ${new Date(topNextUpdate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      : 'Could not get newer prices, trying again soon.';
    $('topNote').textContent = `${next} ${overnight ? 'Place the buy offers before bed and sell when you wake up. Based on the worst of the last 3 nights.' : 'Estimated profit from average prices.'} Follows your price and members filters.`;
  }
}

// The server keeps each list for 25 minutes. Ask again when it is due.
function scheduleTop() {
  clearTimeout(topTimer);
  const wait = topNextUpdate ? Math.max(1000, topNextUpdate - Date.now() + 1000) : TOP_RETRY_MS;
  topTimer = setTimeout(loadTop, wait);
}

async function loadTop() {
  const request = ++topRequest;
  if (!topItems.length) $('topNote').textContent = isOvernight() ? 'Loading the last 3 nights…' : 'Loading past hours…';
  try {
    const body = await getJson(
      isOvernight()
        ? `/api/overnight?from=${settings.sleepFrom}&to=${settings.sleepTo}`
        : `/api/top?hours=${settings.topHours}`,
    );
    if (request !== topRequest) return; // A newer choice replaced this one.
    topItems = body.items;
    topNextUpdate = body.nextUpdate;
    scheduleTop();
    if (!topItems.length) $('topNote').textContent = isOvernight() ? 'No steady overnight flips right now.' : 'No steady flips in this period.';
    renderTop();
    render();
  } catch (error) {
    if (request !== topRequest) return;
    topItems = [];
    topNextUpdate = null;
    scheduleTop();
    renderTop();
    render();
    $('topNote').textContent = `Could not load this list. ${error.message}`;
  }
}

/** Loads a different list, clearing the old one so the two can't be mixed up. */
function switchTop() {
  saveSettings();
  topItems = [];
  renderTop();
  render();
  loadTop();
}

function changed({ head = false } = {}) {
  page = 0;
  saveSettings();
  if (head) renderHead();
  render();
  renderChips();
  renderTop();
}

// ---- Data ----

function showUpdated() {
  if (!updatedAt) return;
  const time = new Date(updatedAt).toLocaleTimeString();
  $('updated').textContent = `Last updated ${time} (${age(updatedAt / 1000)})`;
}

function showWarning(text) {
  $('warning').textContent = text ?? '';
  $('warning').hidden = !text;
}

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

async function refresh() {
  if (loading) return;
  loading = true;
  $('refresh').disabled = true;
  $('refresh').textContent = 'Refreshing…';
  loadTop();
  try {
    const body = await getJson('/api/flips');
    ({ items, natureRunePrice, updatedAt } = body);
    showWarning(body.warning && `Some prices could not be refreshed, so older ones are shown. ${body.warning}`);
    render();
    showUpdated();
  } catch (error) {
    if (!updatedAt) $('updated').textContent = 'No prices loaded';
    showWarning(`Could not load prices. Check that the app is still running, then refresh. (${error.message})`);
  } finally {
    loading = false;
    $('refresh').disabled = false;
    $('refresh').textContent = 'Refresh data';
  }
}

function setAutoRefresh() {
  clearInterval(autoTimer);
  if (settings.auto) autoTimer = setInterval(refresh, AUTO_REFRESH_MS);
}

// ---- Item panel ----

function renderDetails(row) {
  const alch = row.highAlch == null ? '' : ` (${exact(row.highAlch)} - ${exact(row.buyPrice)} - ${exact(natureRunePrice)})`;
  const lines = [
    ['Sell price', exact(row.sellPrice)],
    ['Buy price', `- ${exact(row.buyPrice)}`],
    ['GE tax', `- ${exact(row.tax)}`, taxBadge(row)],
    ['Net margin', exact(row.margin), '', signClass(row.margin)],
    ['ROI', `${row.roi.toFixed(2)}%`, '', signClass(row.roi)],
    ['Traded at sell price (1h)', exact(row.highVolume)],
    ['Traded at buy price (1h)', exact(row.lowVolume)],
    ['Buy limit (4h)', exact(row.limit)],
    ['Capital for full limit', exact(row.capital)],
    ['Max profit per limit', exact(row.maxProfit), '', signClass(row.maxProfit)],
    ['Potential profit (4h)', exact(row.potentialProfit), '', signClass(row.potentialProfit)],
    [`High alch profit${alch}`, exact(row.alchProfit), '', signClass(row.alchProfit)],
  ];
  $('details').replaceChildren(
    ...lines.flatMap(([term, text, extra = '', className = '']) => [
      element('dt', { textContent: term }),
      element('dd', { className }, text, extra),
    ]),
  );
}

async function loadChart() {
  const id = openItemId;
  const { value: timestep } = document.querySelector('input[name="timestep"]:checked');
  const isCurrent = () =>
    openItemId === id && document.querySelector('input[name="timestep"]:checked').value === timestep;
  $('chartStatus').textContent = 'Loading price history…';
  try {
    const { data } = await getJson(`/api/timeseries?id=${id}&timestep=${timestep}`);
    // Ignore a slow answer for an item or interval that is no longer selected.
    if (!isCurrent()) return;
    $('chartStatus').textContent = drawChart($('chart'), data) ? '' : 'No recent trades to chart.';
  } catch (error) {
    if (isCurrent()) $('chartStatus').textContent = `Could not load price history. (${error.message})`;
  }
}

function openPanel(id) {
  const row = items.find((item) => item.id === id);
  if (!row) return;
  openItemId = id;
  $('panelName').textContent = row.name;
  $('panelIcon').hidden = !row.icon;
  if (row.icon) $('panelIcon').src = iconUrl(row.icon);
  $('panelWiki').href = `https://oldschool.runescape.wiki/w/Special:Lookup?type=item&id=${id}`;
  $('panelNote').hidden = !row.isBond;
  $('panelNote').textContent = 'Bonds bought on the Grand Exchange need a fee before they can be resold. That fee is not included here, so this margin is not real profit.';
  renderDetails(row);
  $('panel').showModal();
  $('panel').scrollTop = 0;
  loadChart();
}

// ---- Events ----

function syncInputs() {
  for (const id of TEXT_FIELDS) $(id).value = settings[id];
  for (const id of CHECKBOXES) $(id).checked = settings[id];
  for (const radio of document.querySelectorAll('input[name="members"]')) {
    radio.checked = radio.value === settings.members;
  }
  for (const radio of document.querySelectorAll('input[name="topHours"]')) {
    radio.checked = radio.value === settings.topHours;
  }
  for (const id of SLEEP_FIELDS) $(id).value = settings[id];
}

for (const id of TEXT_FIELDS) {
  $(id).addEventListener('input', () => {
    settings[id] = $(id).value;
    changed();
  });
}
for (const id of CHECKBOXES) {
  $(id).addEventListener('change', () => {
    settings[id] = $(id).checked;
    if (id === 'auto') {
      saveSettings();
      setAutoRefresh();
      if (settings.auto) refresh();
    } else {
      changed({ head: true });
    }
  });
}
for (const radio of document.querySelectorAll('input[name="members"]')) {
  radio.addEventListener('change', () => {
    settings.members = radio.value;
    changed();
  });
}
for (const radio of document.querySelectorAll('input[name="topHours"]')) {
  radio.addEventListener('change', () => {
    settings.topHours = radio.value;
    switchTop();
  });
}
for (const id of SLEEP_FIELDS) {
  $(id).append(
    ...Array.from({ length: 24 }, (_, hour) =>
      element('option', {
        value: String(hour),
        textContent: new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }),
    ),
  );
  $(id).addEventListener('change', () => {
    settings[id] = $(id).value;
    switchTop();
  });
}
for (const radio of document.querySelectorAll('input[name="timestep"]')) {
  radio.addEventListener('change', loadChart);
}

$('filters').addEventListener('submit', (event) => event.preventDefault());
$('reset').addEventListener('click', () => {
  const { sortKey, sortDir, auto, showCapital, showAlch, topHours, sleepFrom, sleepTo } = settings;
  applySettings({ ...DEFAULTS, sortKey, sortDir, auto, showCapital, showAlch, topHours, sleepFrom, sleepTo });
});
$('refresh').addEventListener('click', refresh);
$('head').addEventListener('click', (event) => {
  const key = event.target.closest('button')?.dataset.sort;
  if (!key) return;
  // First click sorts, second reverses, third removes the sort.
  const first = COLUMNS.find((column) => column.key === key).first ?? 'desc';
  if (key !== settings.sortKey) {
    Object.assign(settings, { sortKey: key, sortDir: first });
  } else if (settings.sortDir === first) {
    settings.sortDir = first === 'asc' ? 'desc' : 'asc';
  } else {
    Object.assign(settings, clearSort());
  }
  changed({ head: true });
  $('head').querySelector(`[data-sort="${key}"]`).focus();
});
$('rows').addEventListener('click', (event) => {
  const line = event.target.closest('tr');
  if (line) openPanel(Number(line.dataset.id));
});
for (const [id, step] of [['prev', -1], ['next', 1]]) {
  $(id).addEventListener('click', () => {
    page += step;
    render();
    document.querySelector('.table-wrap').scrollTop = 0;
  });
}
$('panelClose').addEventListener('click', () => $('panel').close());
$('panel').addEventListener('click', (event) => {
  // Clicks on the backdrop are reported on the dialog itself, outside its box.
  if (event.target === $('panel') && event.clientX < $('panel').getBoundingClientRect().left) $('panel').close();
});
$('panel').addEventListener('close', () => {
  openItemId = null;
  clearChart();
});

if (!['4', '6', '8', 'night'].includes(settings.topHours)) settings.topHours = DEFAULTS.topHours;
for (const id of SLEEP_FIELDS) {
  if (![...$(id).options].some((option) => option.value === settings[id])) settings[id] = DEFAULTS[id];
}
syncInputs();
renderTop();
renderHead();
render();
renderChips();
setAutoRefresh();
setInterval(showUpdated, 5000);
refresh();
