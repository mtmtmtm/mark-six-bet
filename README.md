# Hong Kong Mark Six

A Next.js App Router foundation for historical Hong Kong Mark Six results, prize dividends, and upcoming draws.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. The home page shows the draw count and the next announced draw from the bundled data. Run `npm run lint`, `npm run typecheck`, and `npm run build` to check the project.

## Sync draw data

```sh
npm run sync
npm run sync -- --force
npm run sync -- --from 2022-01-01
```

The first command uses a 15-minute local cache and otherwise refreshes from two weeks before the latest stored draw through today. The overlap picks up recently settled prizes, and a gap since the last sync is backfilled. Use `--force` to refresh inside the cache window or `--from` to fetch an earlier date range in the 6/49 era, starting no earlier than 2002-07-04. The importer makes one request at a time, spaces request starts by at least one second, and fetches history in windows of at most 84 days. If a request fails, the last successful snapshot stays available.

The sync script uses libSQL with a local SQLite file at `data/mark-six.sqlite`. The `draws` table stores draw IDs, dates, six main numbers, the extra number, turnover, the seven prize divisions, and snowball information. The `schedule` table stores the current published draw information, and `meta` tracks the last successful scrape and source. A fresh local database imports the committed seed. The script upserts by draw ID and atomically replaces `data/mark-six.json` after a successful sync. The running app sees the new export on the next request.

The initial seed covers 659 draws from 2022-01-04 through 2026-12-05, collected directly from the public HKJC GraphQL operations behind its results and next-draw pages. The schedule reflects the limited set of upcoming draws HKJC announces through its draw feed. When HKJC supplies a date without a draw time, the app labels 21:30 Hong Kong time as the usual time using `drawTimeSource: "usual-time"`. Sales closing time is reported separately. Expired entries are filtered at request time. [HKJC Mark Six results](https://bet.hkjc.com/en/marksix/results)

The sync also keeps the last first-prize and jackpot figures HKJC advertised before sales closed. Once the draw settles they are exported as `preDrawEstimate`. Draws settled before this archive existed omit the field.

Historical dividends are per full unit and winning units may be fractional. The importer divides the source winning stake by the source unit stake to match HKJC's results display. Missing or unsettled values are `null`. A published zero is preserved. The prize-estimate route uses HKJC's published first-division fund for the next draw, distinct from the draw's published jackpot component. The upstream GraphQL documents are registered by HKJC and may need updating if the public site changes.

## API

All responses are JSON. The stable draw ID is year and three-digit sequence, such as `2026-128`. The display draw number is `26/128`. Date filters use Hong Kong calendar dates in `YYYY-MM-DD`. Money fields ending in `Hkd` are nominal HKD amounts.

| Route | Parameters and response |
| --- | --- |
| `GET /api/draws` | Optional inclusive `from` and `to`, `snowball=true\|false`, `limit` 1–250 (default 50), and `offset` (default 0). Returns `{ draws, total, limit, offset, lastScrapeAt }` in descending draw-date order. |
| `GET /api/draws/[id]` | Returns `{ draw }` with all seven `prizes`, each containing `tier`, `unitPrizeHkd`, and `winningUnits`. Unknown IDs return 404. |
| `GET /api/schedule` | Returns `{ schedule, timeZone, lastScrapeAt }`. Draws are soonest first. Each item includes `drawAt`, `drawTimeSource`, `salesCloseAt`, `estimatedFirstPrizeHkd`, and `jackpotHkd`. |
| `GET /api/prize-estimate` | Returns `{ drawId, drawNo, drawAt, amountHkd, jackpotHkd, currency, basis, lastScrapeAt }`. An unavailable estimate has `amountHkd: null` and `basis: "unavailable"`. A published estimate has `basis: "hkjc-published"`. |
| `GET /api/stats/hot-cold` | Optional `window` 1–10,000 (default 100) and `includeSpecial=true\|false` (default false). Returns `{ window, drawCount, includeSpecial, frequencies, hot, cold }`. Frequencies cover 1–49 and give `number`, `mainCount`, `specialCount`, and the ranking `count`. The top and bottom five break ties by ball number. |
| `GET /api/health` | Returns `{ status, drawCount, latestDrawDate, lastScrapeAt }` when the local snapshot loads, or HTTP 503 if it is unavailable. |

Invalid recognized query parameters return HTTP 400. Use the sync CLI to publish data updates.

## Deploy on Vercel

Import the repository as a Next.js project and use Node.js 24.x and the default install and build commands. The web app reads the committed JSON snapshot in both environments. Vercel's read-only function filesystem bundles the snapshot at build time and needs no SQLite native runtime or database credentials. A GitHub Action (`.github/workflows/sync-mark-six.yml`) runs `npm run sync -- --force` six times a day from 10:23 to 22:47 HKT, because GitHub often starts scheduled runs hours late. It commits `data/mark-six.json` and pushes, so Vercel redeploys, only when draws, the schedule or prize estimates change, or when the committed snapshot is at least 20 hours old. You can also trigger it from the Actions tab, or run `npm run sync` locally and commit the snapshot by hand. [Vercel function runtimes](https://vercel.com/docs/functions/runtimes)

## Dashboard

`/` is a concise Mark Six dashboard: top strip for next draw, prize estimate, budget, and hot/cold balls; three columns for jackpot / any-prize / breakeven plans; equity chart below. The page leads with PLAY or SKIP. On SKIP the recommended stake is HK$0 and the tickets sit behind "See the tickets anyway". Cards lead with each plan's expected return on the next draw. The equity section shows the average expected return and yearly loss, and both label realized profit and loss as past results. Hot and cold balls are history only. Budget defaults to HK$20, from HK$10 to HK$1000 (`/?budget=200` or the 20 / 40 / 70 presets). UI lives in `components/dashboard/` and `lib/dashboard/`.

## Portfolio engine

- `GET /api/portfolios` — strategy index
- `GET /api/portfolios/recommend?budget=20&window=100` — upcoming-draw tickets for `jackpot`, `anyPrize`, `breakeven`
- `GET /api/portfolios/backtest?budget=20&from=&to=&window=100` — walk-forward equity curves, summaries, win-way timelines

Crowd model (`lib/mark-six/portfolios/crowd.ts`): scores how many other players likely hold a line, from birthday/month numbers, runs, 8s, shared last digits and ball sum. It is fitted walk-forward on past 5th/7th-prize winning units ÷ turnover and checked against 3rd-prize counts. All three strategies sample low-crowd lines and spread each ticket's bankers across low, mid and high numbers (best effort for any-prize budgets that reuse all 49 balls). `recommendedStakeHkd` is 0 when the gate says skip, while `ticketPlan` and `stakeHkd` still describe the plan. Crowd demand never changes the odds, only how a 1st–3rd prize is split. Recommend responses add `crowd` (`crowdScore` = log2 `relativeDemand`, 1 = average line), per-ticket `ticketPlan[].crowd`, `firstPrizeSharing`, `expectedPayoutHkd` with expected jackpot sharing (`expectedPayoutNoSharingHkd` keeps the naive figure), and a top-level `crowdModel` with walk-forward validation.

Budget is HK$10–1000, default HK$20. Code lives in `lib/mark-six/portfolios/` and `lib/mark-six/pnl/`. Run `npm test` and `npm run backtest` to check it. Domain helpers follow HKJC's [Types of Entry](https://special.hkjc.com/e-win/en-US/betting-info/marksix/types-of-entry/) and [Lotteries Rules](https://www.hkjc.com/english/betting/template_betting_rule_files/pdf/Lotteries_Rule_3_Eng_20260330.pdf).

### Draw gate

`GET /api/portfolios/recommend` includes `upcomingDraw.gate` when a draw is scheduled. The gate says `play` when the first-prize fund is at least HK$80M and `skip` otherwise. That line is a rule of thumb from about 20 large draws. It is not a break-even point, and losses remain likely.

The fund is HKJC's published estimate when available. A published jackpot acts as a floor. Otherwise the model reconstructs the rollover from earlier draws, including half-unit first-prize wins and unwon second prizes, and estimates Snowball additions from past Snowballs. A regression of past sales on fund size forecasts sales for both the gate and the strategy cards. `expectedReturnRatio` prices an average HK$5 line with sharing; `score` is the same figure per HK$100, capped at 100. Second and third prizes are priced from draws since HKJC changed the prize split on 2024-05-21.

`GET /api/portfolios/backtest` compares `alwaysPlay` and `gateFiltered` paths that use the same tickets. The gate stakes zero on skipped draws. Each path reports `totalStake`, `netPnl`, `roi`, `drawsPlayed`, `centsBack` per HK$100 staked, and `expected: { payoutHkd, centsBack, lossPerYearHkd }`, priced before each draw for an average line. Realized ROI is mostly luck. Past draws without an archived estimate use the reconstructed fund, so the backtest skips some large draws that the published figure would have played. `window` no longer affects the backtest because recent frequencies do not choose balls.
