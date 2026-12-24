# OSRS GE Flipper

A local web app that finds Grand Exchange flips in Old School RuneScape. It uses live prices from the [OSRS Wiki real-time prices API](https://oldschool.runescape.wiki/w/RuneScape:Real-time_Prices) and works out what you keep after the 2% GE tax.

## Setup

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

This opens http://localhost:3000. On Windows you can double-click `start.bat` instead. The app only accepts connections from your own computer.

## Features

- Top 5 flips over the last 4, 6 or 8 hours, updated every 25 minutes
- Overnight flips: what to buy before bed and sell in the morning, for the sleep hours you choose
- The top 5 also appear in the main table with a `TOP` badge, even if the volume, age or negative margin filter would hide them. They come first until you sort by a column
- Every item with a live buy and sell price, sortable by any column: click once for highest first, again to reverse, a third time to remove the sort
- Active sorting and filters shown as chips you can click to remove
- Filters for name, hourly volume, buy price (`500k` and `10m` work), members/F2P, old prices and negative margins
- Price history chart for each item: click a row
- Manual refresh, or automatic every 60 seconds
- Optional columns for full-limit capital and high alch profit
- Filters and sorting are remembered between visits

Items trading fewer than 100 times an hour are hidden at first. Lower **Min volume / hour** to see expensive items, which trade less often.

## How the numbers work

| Column | Calculation |
|---|---|
| Buy price | Latest instant-sell price (`low`) |
| Sell price | Latest instant-buy price (`high`) |
| GE tax | 2% of the sell price, rounded down, at most 5,000,000 gp |
| Net margin | Sell price - buy price - tax |
| ROI | Net margin / buy price |
| Volume | Items traded in the last hour, both sides |
| Max profit | Net margin x 4-hour buy limit |
| Potential profit | Net margin x the units you could realistically flip in 4 hours |
| Capital | Buy price x buy limit |
| High alch profit | High alch value - buy price - nature rune (instant-buy price) |
| Last trade | Age of the older of the last buy and last sale |

**Potential profit** is the default sort. It assumes you get 10% of the trades on the item's slower side, up to the buy limit, so barely traded items with fake-looking margins don't reach the top. It is an estimate, not a promise.

**Top 5 flips** looks at finished hours instead of the current price. It uses the average prices people really paid, takes off the tax, and assumes 10% of the slower side's trades, up to the buy limit (which counts twice over 8 hours). An item must have been profitable in at least 75% of the hours and still be profitable now. Bonds are left out. Each list is kept for 25 minutes, even if you refresh, and then updates by itself. Restarting the app starts a new list. The list follows your price and members filters, but not the volume filter.

**Overnight flips** looks at the last 3 nights. For each one it takes the average price sellers accepted during your sleep hours, and the average price buyers paid in the 3 hours after you wake up. You can't react to a crash while asleep, so an item must have made a profit after tax on all 3 nights, still be profitable now, have stable prices, trade at least 1,000 times each night and morning, and return at least 2%. The buy price shown is the average of the last 4 hours, and the sell price assumes the worst of the 3 nights. The amount is 10% of the trades on the quietest night or morning, up to the buy limit (counted once for every 4 hours of sleep). Sleep can be 4 to 12 hours. This list is also kept for 25 minutes. In a simulation of 12 recent nights with 3 sleep schedules, almost 9 in 10 trades made money, but the total came to about 70% of the estimate. It assumed you get 10% of the trades, which is optimistic for cheap items with a 1 gp margin, where many players queue at the same price. Prices can still drop overnight.

**Tax labels:** `CAP` marks items selling for 250M or more, where the tax stops at 5M. `EXEMPT` marks the items that pay no tax, such as bonds, basic tools and low-level food. The list is in [lib/tax.js](lib/tax.js) and follows the [wiki](https://oldschool.runescape.wiki/w/Grand_Exchange#Exempt_from_tax), so it needs an edit if Jagex changes it.

**Bonds:** a bond bought on the Grand Exchange needs a fee before it can be resold. The app doesn't know that fee, so it marks the row and leaves its potential profit empty.

A `-` means the value isn't known, for example when an item has no published buy limit.

## Settings

Optional environment variables:

| Name | Default |
|---|---|
| `PORT` | `3000` |
| `OSRS_USER_AGENT` | `LocalOSRSFlipper - Contact: local@user.app` |

The wiki asks API users to identify themselves, and blocks default library user agents. If you change the app or run it heavily, set `OSRS_USER_AGENT` to something that identifies you.

## Development

```
npm test              # unit tests, no network needed
npm run check:live    # compares the running app with the real API
```

`server.js` serves the page and a small JSON API. `lib/` holds the API client, tax rules and calculations, and `public/` holds the interface. There is no build step.

## Credits

Prices and icons come from the [Old School RuneScape Wiki](https://oldschool.runescape.wiki). Charts use [Lightweight Charts](https://github.com/tradingview/lightweight-charts) by TradingView. This is a fan project and is not affiliated with Jagex.

## License

[MIT](LICENSE). This covers the code in this repository, not the OSRS Wiki data and icons or the chart library, which have their own terms.
