# Rolling Change Analysis

Standalone extraction of the Risk System Rolling Analysis tab. Multiple Bloomberg tickers, closing prices, two configurable rolling charts, percentage/absolute changes, date presets/custom ranges, and 1M/3M/6M/12M latest-change percentile tables.

## Run

Requires Docker Compose, or Python 3.13+ and PostgreSQL. Copy `.env.example` to `.env` and set `POSTGRES_PASSWORD`, `JCAP_SERVICE_KEY`, `APP_USERNAME` and `APP_PASSWORD`. Use a URL-safe database password for the Compose connection string. Never put the central service key in browser code.

```sh
docker compose up --build -d
```

Open http://127.0.0.1:8798 and sign in with the configured app credentials. To run a deliberately public site without login, set `ALLOW_PUBLIC_ACCESS=1` and leave both `APP_USERNAME` and `APP_PASSWORD` empty. Public access is disabled by default. PostgreSQL stays on the private Compose network. Its named `price_history` volume survives app/container restarts. `docker compose down` keeps the volume; do not add `--volumes` unless intentionally deleting stored history.

For native Python, create a dedicated PostgreSQL database and set environment variables from `.env.example` in your shell. `.env` is read by Compose; native Python uses exported environment variables.

```sh
python -m venv .venv
# Activate .venv, then:
pip install -r requirements.txt
uvicorn app:create_app --factory --host 127.0.0.1 --port 8798 --workers 1
```

## Price data and storage

The server consumes the JCAP central data pool (`JCAP_DATA_URL`, `X-Service-Key` from `JCAP_SERVICE_KEY`). It requests daily `PX_LAST` via `/api/v1/bloomberg/bdh`; a local Bloomberg Terminal and the Risk server are not required. The key remains on the server. The website uses only same-origin app APIs.

Saved observations and fetch coverage are durable PostgreSQL tables. A request returns saved data immediately and a polling job when coverage needs filling. Only gaps are sent upstream, at most 12 tickers per provider batch and 100 per browser request. Overlapping fetches are serialized. Missing/null values are not zero, explicit zero is retained, and provider failures preserve historical prices. Incomplete historical responses are retried after six hours; provisional/current-day coverage after five minutes. Finalized complete history is reused. The previous available close at a weekend/holiday boundary is included; predecessor searches expand up to 4,000 days for long suspensions.

The ticker dropdown stays closed when empty and searches after at least two characters. Company names and symbols use the same Bloomberg instrument-search contract and yellow-key normalization as ES, through the central data agent. Results keep Bloomberg's ranking so you can select the listing and market. Lookup results and verified descriptions are cached in PostgreSQL (24 hours for matches, 5 minutes for empty results); stored results remain available if the agent is unavailable. Enter or paste full Bloomberg tickers directly when needed. Browser selections/settings are saved locally on that browser; they are not portfolio positions and do not require Risk data.

The wider ticker bar and dropdown display full verified names with wrapping on smaller screens. When available, `LONG_COMP_NAME` supplies the full instrument name. Generic futures retain their original ticker and exchange description and add the current contract name; index/currency underlying names are resolved from the current contract when Bloomberg supplies a spot ticker. For example, `CO1 Index` can identify the Boston housing future and its full S&P Cotality Case-Shiller underlying, while `CO1 Comdty` identifies Brent crude. Metadata lookups are optional, batched across up to 10 search results and limited to three additional requests with five-second read timeouts each. If metadata is unavailable, the original search descriptions remain usable. The enriched-query cache uses a versioned key so existing short-name entries do not delay the first refresh.

## Time period and axes

The shared chart date picker defaults to **5Y** and shows its start and end dates. Quick ranges include YTD, 1M, 3M, 6M, **1Y, 2Y, 3Y and 5Y**. Enter both dates for a custom range. **Reset to 5Y** restores the default. The chart period applies to Price, both rolling charts, correlation and drawdown. Date preferences are saved; older 18-month defaults migrate to five years.

When a preset needs a data request, it loads five years of prices ending today, plus calculation lookback before that start. Custom dates override the five-year request. After the first Analyze, chart periods inside the loaded range redraw immediately. Extending beyond that range automatically requests saved prices and fills gaps in the background. The charts keep available prices during updates, including when a refresh is cancelled or fails. The request including lookback remains limited to 4,000 calendar days.

Each summary panel has a **Percentile history** selector in its top-right corner. Choose 1Y, 2Y or 5Y separately for Rolling change summary and Correlation summary. Each selector updates only its own percentile sample from loaded prices, without changing chart periods or fetching data. Both settings are saved. Older shared-history settings migrate to both selectors. Samples end at the loaded end date and cannot begin before the requested data range. Calculation warm-up prices are excluded from percentile samples. Hover the summary-period selector to see requested sample dates and actual available closes; each cell retains its valid observation count. Sparse or newly listed assets can have shorter samples.

**Axes: Separate / Same** applies to the price chart and both rolling charts. Separate is the default and gives each ticker an independent Y-scale, with axis colours matching the lines. Same puts all tickers on a shared scale. The choice is saved in this browser and changing it uses loaded prices. Every independent axis is on the right. Its horizontal name contains only the ticker and matches the line colour. Empty series do not show a placeholder 0–1 axis; the Price note names missing series and indicates loading or retry status. Clicking a legend ticker hides or restores that line and its independent axis. Wider selections scroll within the chart so axes do not squeeze the plot or widen the page. Same returns to one shared axis.

## Price overlay scale

The Price header groups the display controls together: **Price scale** (Price / % Change / Z-score) for the price chart, followed by **Rolling changes** (% Change / Absolute Change) for both rolling-change charts and the summary. Switching either group redraws from loaded prices, including during an in-progress update; it does not clear charts, cancel that update or fetch prices again. Both choices are saved in this browser.

Use the controls beside the Price chart: **Price**, **% Change**, **Z-score**. One selected instrument defaults to native price; multiple instruments default to % Change. An explicit choice is saved in this browser.

% Change uses each asset's own first actual positive closing price inside the displayed range: `(price / that asset's starting price - 1) * 100`. Both a $1,000-to-$1,100 move and a $10-to-$11 move become 0%-to-10%. A newer asset starts at 0% on its own first available date; it does not move the start dates or change returns for older assets. There is no shared-start-date requirement. Dates before an asset's baseline stay blank. Assets without a positive starting price stay blank. The price tooltip shows each asset's baseline date.

Z-score uses the trailing 60 actual closes, including the current close, and population standard deviation: `(price - mean) / SD`. It never uses future prices. Fewer than 60 observations or zero SD produce gaps. Chart labels omit explanatory notes and axis IDs. Tooltips show only the ticker and plotted value. Axis names remain ticker-only across all scale modes. Scale changes use loaded prices, with no extra provider request. Rolling-change charts and summary calculations remain independent; their default mode is percentage change.

## Windows hosting recovery

Run `powershell -NoProfile -ExecutionPolicy Bypass -File tools/install_hosting.ps1` to install the dedicated `JCAP-RollingAnalysis-Hosting` Windows task. It starts at sign-in, checks the app every 15 seconds, and has a repeating one-minute trigger to recover the watchdog itself. The task uses the current user's interactive session: the PC must be powered on and that user signed in. Its runtime is unlimited, battery transitions do not stop it, and overlapping instances are ignored.

The watchdog restores a missing app on port 8798 and restarts only the verified Rolling Analysis process after four consecutive failed HTTP checks. New processes get 90 seconds to connect to the database. Database health is logged separately instead of causing repeated app restarts. A missing Rolling Analysis tunnel is recreated through the existing ngrok agent API; the shared agent remains managed by the existing master watchdog. Other dashboards are left untouched.

`logs/hosting/watchdog.log` records timestamped starts, detected exits, recoveries and five-minute heartbeats. Each app start gets separate stdout/stderr logs so previous evidence is retained. Log writes are best effort, so a transient file lock does not stop recovery. Logs are excluded from Git. Run `powershell -NoProfile -ExecutionPolicy Bypass -File tests/test_hosting_watchdog.ps1` for isolated tests that do not change live services.

## Calculations

Both rolling-period dropdowns include **Custom…**. Enter a positive whole number and choose Days, Weeks, Months or Years; for example, 5 Days compares each close with the last available close on or before five calendar days earlier. Custom periods are limited to 2,000 calendar days (using conservative limits for months/years); the total request including lookback remains limited to 4,000 days. Period controls are saved in this browser. Select Analyze after changing a period to load any additional history.

The **Rolling correlation** chart below the change charts shows the main asset against each other selected asset on a −1 to +1 scale. The first selected asset is the default main asset. Use the ticker buttons above the chart to choose a different main asset; the same choice applies to both Correlation summary tables. Three assets produce two pairs. The choice is saved, and removing the main asset selects the first remaining asset. Switching uses loaded prices and leaves Price, rolling-change and drawdown charts unchanged. Add/edit/delete series controls are not needed. Click a pair in the legend to hide or show it. Changing the correlation window redraws only that chart from loaded prices; select Analyze if additional warm-up history is needed. Previously saved manual series lists are ignored. Its window defaults to 3 months. Presets are 5 days, 10 days, 1 month, 3 months, 6 months and 1 year; month/year presets use 21, 63, 126 and 252 shared trading days respectively. Custom accepts a whole number from 2 to 500 shared trading days. Previously saved 20-, 60- or 120-day windows are retained as Custom values. Each pair uses shared actual closing dates and percentage returns between consecutive shared closes, without forward-filling holiday prices. Therefore returns can span multiple calendar days when the markets have different holidays. Correlation is Pearson's coefficient over the trailing complete window, including the current observation. Zero prior prices, insufficient paired returns or zero return variance produce gaps. Extra lookback is requested when at least two tickers are selected, but sparse histories may still have gaps. The correlation calculation is independent of price scale and change type. Click a pair in the legend to hide or show it; visibility and window settings are saved in this browser.

Beside the correlation chart, two compact tables show each main-asset pair's **current correlation** and **historical percentile**. Choose **Day / Week / Month / Year**, then edit the three numbers directly in the current-correlation column headings. Each heading includes its unit (for example, **1 M**, **3 M**, **6 M**), and the percentile headings update to match. Each unit starts with 1, 3 and 6 and retains its own edited values in this browser. Week, month and year represent 5, 21 and 252 shared trading days. Windows accept positive whole numbers, up to 2,000 shared trading days (the input maximum adjusts to the unit). The headings set the return horizon. For example, 3D uses rolling three-session percentage returns between shared closing dates. Pearson correlation compares the paired horizon returns whose end dates fall within the selected summary history.

The summary windows are independent of the correlation chart window and the **1Y / 2Y / 5Y summary percentile history** selector. Longer windows automatically request extra lookback without clearing loaded charts. Requests remain within the existing 4,000-calendar-day service limit. Long windows or newer assets may have fewer valid historical readings; each cell's tooltip reports actual sample dates and counts. Edits made while a request is running can queue a follow-up request for the final selected longer window. Cancel stops that follow-up too.

The current correlation uses every valid paired horizon return in the selected summary history. At least two pairs with variation in both assets are required. Historical percentiles rank the current value against correlations ending within that same history, using the same number of valid paired returns at each end date. Earlier closes can supply the return baseline and earlier observations for the historical comparisons. At least two comparable correlations are required for a percentile. Hover each value for the sample dates and counts. Routine explanatory paragraphs and successful-load messages are omitted; missing-price and request-error messages remain visible. Detailed gap reports remain in the Analyze button tooltip. Tables stack below the chart on smaller screens. The rolling change summary retains each ticker's as-of date in its tooltip, four rolling horizons and percentile colours.

Rolling windows use calendar dates with month-end clamping. For each actual close, the baseline is the last available close on or before the lookback date. Percentage change = `(price / baseline - 1) * 100`; absolute change = `price - baseline`. A missing baseline or zero percentage denominator produces a gap. Prices/absolute changes use native instrument units; no FX conversion is implied.

Percentiles rank valid rolling changes inside the selected summary history, including the latest observation. Ties use average ranks. Fewer than two valid samples show a dash. Percentile cells use a continuous red–white–green gradient: low ranks are red, the 50th percentile is neutral, and high ranks are green. Colour intensity follows the percentile, independent of the absolute change or its sign; there are no fixed decile colour cutoffs. Each table shows its actual latest observation date. Custom ranges including warm-up are limited to 4,000 days.

## Import saved history

Use a copy of an existing `bbg_history_cache.json` or `bbg_field_history__PX_LAST.json`. Imports read the file and preserve newer database observations; they never call the data agent. Real caches are private data and must not be committed.

```sh
python tools/import_history.py /private/path/bbg_history_cache.json
```

Set `DATABASE_URL` before running. New installations start with an empty database unless history is imported or requested from the agent.

## Backups

Create PostgreSQL-consistent backups rather than copying live database files:

```sh
docker compose exec -T db pg_dump -U rolling -d rolling -Fc > rolling-history.dump
# Restore into a separately created recovery database, then verify row counts/date coverage:
pg_restore --no-owner --dbname="$RECOVERY_DATABASE_URL" rolling-history.dump
```

Use a binary-safe redirect for custom-format dumps (PowerShell 7.4+, bash, or `pg_dump -f` inside the container followed by `docker compose cp`). Keep backups outside Git and test restores before a host migration. No production history has been copied into this repository.

## Website integration

The future website can reverse-proxy this app at its own dedicated origin. Forward ordinary cookies/Authorization, preserve the `/api/` paths and use HTTPS. Use the configured authentication policy, or explicitly set `ALLOW_PUBLIC_ACCESS=1` for a public site. The central data-agent key is never sent to users. Compose binds loopback; this repository does not create a public tunnel or deploy to production.

## Validation

```sh
# Use a dedicated disposable database: tests may clear its app tables.
# Set TEST_DATABASE_URL to that database, then:
pip install -r requirements-dev.txt
python -m pytest tests -q
npm ci
npx playwright install chromium
npm test
```

The browser tests require Playwright and an Edge/Chromium browser. Tests use synthetic prices and a fake provider; no production Bloomberg or Enfusion calls are required.

## Source extraction

Extracted from `vascovalla/Risk-System` commit `0e2d41b` (v1168). The calendar math and prior-close fixes are retained. See `migration/` for a separately reviewable Risk source-removal patch. Existing Risk caches/databases are not deleted. The new repository is independent; it contains no Risk server or credentials.

Percentage charts use symmetric independent scale bounds so every 0% aligns at the chart midpoint. The shared zero line is dark, thicker and dotted; raw price scales are unchanged.

## Drawdown

The compact Drawdown subchart sits directly below Price inside the same card. It includes every selected asset on a common right-hand percentage axis. The two plots share their date positions and horizontal scroll position. Clicking a Price legend ticker hides or shows that asset in both plots. At each actual close, drawdown is `(close / highest close since chart start - 1) * 100`. The running high resets at the chart start and does not use calculation warm-up data. A new high is 0%; zero is -100% after a positive high; negative prices can be below -100%. Until a positive high exists, drawdown is undefined. Missing dates carry the last plotted drawdown forward. The Price legend controls its visibility.

## Reuse the date picker

Load `static/date-range-picker.css` and `static/date-range-picker.js` before your chart controller. Create a container and call `new JcapDateRangePicker(container, {prefix, maxDate, resolveRange, initial, onChange})`. Use a unique lowercase prefix per instance. `resolveRange(preset)` returns ISO `{from,to}` dates for the quick range; `initial` supplies `{preset,from,to}`; `onChange` receives the same shape for valid selections. The component owns its date inputs, range buttons, validation message and reset control. The host owns calendar rules, timezone, chart rendering and data requests. No Rolling Analysis state or Chart.js dependency is required. The component is installed in this project and is ready to use in other dashboards.
