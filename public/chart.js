import { createChart, LineSeries } from '/vendor/lightweight-charts.js';
import { exact } from '/format.js';

const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const toDate = (seconds) => new Date(seconds * 1000);
const timeText = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayText = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const fullText = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

let chart;

/** Turns API points into chart points. Intervals with no trades are left out. */
function toLine(points, key) {
  return points
    .filter((point) => point[key] != null)
    .map((point) => ({ time: point.timestamp, value: point[key] }));
}

export function clearChart() {
  chart?.remove();
  chart = undefined;
}

/** Returns false when there is nothing to draw. */
export function drawChart(container, points) {
  clearChart();
  const sell = toLine(points, 'avgHighPrice');
  const buy = toLine(points, 'avgLowPrice');
  if (!sell.length && !buy.length) return false;

  chart = createChart(container, {
    autoSize: true,
    layout: { background: { color: color('--surface') }, textColor: color('--muted') },
    grid: { vertLines: { visible: false }, horzLines: { color: color('--line') } },
    rightPriceScale: { borderColor: color('--line') },
    // The library works in UTC, so times are formatted in local time here.
    localization: { priceFormatter: (v) => exact(Math.round(v)), timeFormatter: (t) => fullText.format(toDate(t)) },
    timeScale: {
      borderColor: color('--line'),
      timeVisible: true,
      tickMarkFormatter: (time, type) => (type < 3 ? dayText : timeText).format(toDate(time)),
    },
  });
  const options = { lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: 0, minMove: 1 } };
  chart.addSeries(LineSeries, { ...options, color: color('--sell') }).setData(sell);
  chart.addSeries(LineSeries, { ...options, color: color('--buy') }).setData(buy);
  chart.timeScale().fitContent();
  return true;
}
