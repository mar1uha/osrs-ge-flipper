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
};
const TEXT_FIELDS = ['search', 'minVolume', 'minPrice', 'maxPrice'];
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

function visibleItems() {
  const search = settings.search.trim().toLowerCase();
  const minVolume = numberFilter('minVolume') ?? 0;
  const minPrice = numberFilter('minPrice') ?? 0;
  const maxPrice = numberFilter('maxPrice') ?? Infinity;

  const shown = items.filter(
    (row) =>
      row.volume >= minVolume &&
      row.buyPrice >= minPrice &&
      row.buyPrice <= maxPrice &&
      (settings.members === 'all' || row.members === (settings.members === 'members')) &&
      !(settings.hideNegative && row.margin < 0) &&
      !(settings.fresh && isOld(row)) &&
      row.name.toLowerCase().includes(search),
  );

  const { sortKey } = settings;
  const direction = settings.sortDir === 'asc' ? 1 : -1;
  // Age counts up as the timestamp goes down.
  const value = (row) =>
    sortKey === 'age' ? (lastTrade(row) == null ? null : -lastTrade(row)) : row[sortKey];
  return shown.sort((a, b) => {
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

function nameCell(row) {
  const cell = element('div', { className: 'item' });
  const image = element('img', { alt: '', loading: 'lazy', width: 24, height: 24 });
  image.onerror = () => { image.style.visibility = 'hidden'; };
  if (row.icon) image.src = iconUrl(row.icon);
  else image.style.visibility = 'hidden';
  cell.append(image, element('button', { type: 'button', textContent: row.name, title: row.name }));
  if (row.isBond) cell.append(badge('bond', 'RESALE FEE', 'A bond needs a fee before it can be resold'));
  return cell;
}

function cellFor(row, column) {
  const cell = element('td');
  const value = row[column.key];
  if (column.key === 'name') {
    cell.append(nameCell(row));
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
  const shown = visibleItems();
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  page = Math.min(page, pages - 1);
  const columns = activeColumns();
  $('rows').replaceChildren(
    ...shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => {
      const line = element('tr', {}, ...columns.map((column) => cellFor(row, column)));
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

function changed({ head = false } = {}) {
  page = 0;
  saveSettings();
  if (head) renderHead();
  render();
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
for (const radio of document.querySelectorAll('input[name="timestep"]')) {
  radio.addEventListener('change', loadChart);
}

$('filters').addEventListener('submit', (event) => event.preventDefault());
$('reset').addEventListener('click', () => {
  const { sortKey, sortDir, auto, showCapital, showAlch } = settings;
  Object.assign(settings, DEFAULTS, { sortKey, sortDir, auto, showCapital, showAlch });
  syncInputs();
  changed();
});
$('refresh').addEventListener('click', refresh);
$('head').addEventListener('click', (event) => {
  const key = event.target.closest('button')?.dataset.sort;
  if (!key) return;
  if (key === settings.sortKey) {
    settings.sortDir = settings.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    settings.sortKey = key;
    settings.sortDir = COLUMNS.find((column) => column.key === key).first ?? 'desc';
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

syncInputs();
renderHead();
render();
setAutoRefresh();
setInterval(showUpdated, 5000);
refresh();
