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

Each page load starts with both calendar boxes blank. Analysis uses the latest **18 months** when both are blank. The period buttons sit beside the rolling controls and Analyze/Clear tickers. Choose YTD, 1M, 3M, 6M, **All**, or custom dates. All displays up to 2,600 calendar days, plus lookback data for calculations, within the service limit. **Clear dates** empties both calendars and deselects presets without fetching. The 18-month fallback stays internal and does not fill the calendar boxes; there is no 18M button.

**Axes: Separate / Same** applies to the price chart and both rolling charts. Separate is the default and gives each ticker an independent Y-scale, with axis colours matching the lines. Same puts all tickers on a shared scale. The choice is saved in this browser and changing it uses loaded prices. Every independent axis is visible, alternately left/right, with its ticker name and metric matching the line colour. Clicking a legend ticker hides or restores that line and its independent axis. Wider selections scroll within the chart so axes do not squeeze the plot or widen the page. Same returns to one shared axis.

## Price overlay scale

The Price header groups the display controls together: **Price scale** (Price / % Change / Z-score) for the price chart, followed by **Rolling changes** (% Change / Absolute Change) for both rolling-change charts and the summary. Switching either group redraws from loaded prices, including during an in-progress update; it does not clear charts, cancel that update or fetch prices again. Both choices are saved in this browser.

Use the controls beside the Price chart: **Price**, **% Change**, **Z-score**. One selected instrument defaults to native price; multiple instruments default to % Change. An explicit choice is saved in this browser.

% Change uses the earliest shared actual closing date with positive baseline prices inside the displayed range. Both a $1,000-to-$1,100 move and a $10-to-$11 move become 0%-to-10%. Points before the shared start stay gaps. Instruments without a positive starting price remain gaps; if the available instruments have no common start, the chart explains why normalization is unavailable.

Z-score uses the trailing 60 actual closes, including the current close, and population standard deviation: `(price - mean) / SD`. It never uses future prices. Fewer than 60 observations or zero SD produce gaps. Chart labels omit explanatory notes and axis IDs. Tooltips show only the ticker and plotted value. Scale changes use loaded prices, with no extra provider request. Rolling-change charts and summary calculations remain independent; their default mode is percentage change.

## Windows hosting recovery

Run `powershell -NoProfile -ExecutionPolicy Bypass -File tools/install_hosting.ps1` to install the dedicated `JCAP-RollingAnalysis-Hosting` Windows task. It starts at sign-in, checks the app every 15 seconds, and has a repeating one-minute trigger to recover the watchdog itself. The task uses the current user's interactive session: the PC must be powered on and that user signed in. Its runtime is unlimited, battery transitions do not stop it, and overlapping instances are ignored.

The watchdog restores a missing app on port 8798 and restarts only the verified Rolling Analysis process after four consecutive failed HTTP checks. New processes get 90 seconds to connect to the database. Database health is logged separately instead of causing repeated app restarts. A missing Rolling Analysis tunnel is recreated through the existing ngrok agent API; the shared agent remains managed by the existing master watchdog. Other dashboards are left untouched.

`logs/hosting/watchdog.log` records timestamped starts, detected exits, recoveries and five-minute heartbeats. Each app start gets separate stdout/stderr logs so previous evidence is retained. Log writes are best effort, so a transient file lock does not stop recovery. Logs are excluded from Git. Run `powershell -NoProfile -ExecutionPolicy Bypass -File tests/test_hosting_watchdog.ps1` for isolated tests that do not change live services.

## Calculations

Both rolling-period dropdowns include **Custom…**. Enter a positive whole number and choose Days, Weeks, Months or Years; for example, 5 Days compares each close with the last available close on or before five calendar days earlier. Custom periods are limited to 2,000 calendar days (using conservative limits for months/years); the total request including lookback remains limited to 4,000 days. Period controls are saved in this browser. Select Analyze after changing a period to load any additional history.

The **Rolling correlation** chart below the change charts automatically shows every unique pair of selected tickers on a −1 to +1 scale. Add/edit/delete series controls are not needed. Click a pair in the legend to hide or show it. Changing the correlation window redraws only that chart from loaded prices; select Analyze if additional warm-up history is needed. Previously saved manual series lists are ignored. Its window defaults to 3 months. Presets are 5 days, 10 days, 1 month, 3 months, 6 months and 1 year; month/year presets use 21, 63, 126 and 252 shared trading days respectively. Custom accepts a whole number from 2 to 500 shared trading days. Previously saved 20-, 60- or 120-day windows are retained as Custom values. Each pair uses shared actual closing dates and percentage returns between consecutive shared closes, without forward-filling holiday prices. Therefore returns can span multiple calendar days when the markets have different holidays. Correlation is Pearson's coefficient over the trailing complete window, including the current observation. Zero prior prices, insufficient paired returns or zero return variance produce gaps. Extra lookback is requested when at least two tickers are selected, but sparse histories may still have gaps. The correlation calculation is independent of price scale and change type. Click a pair in the legend to hide or show it; visibility and window settings are saved in this browser.

Beside the correlation chart, two compact tables show every selected pair's **current correlation** and **historical percentile** at fixed 1M, 3M and 6M windows (21, 63 and 126 shared trading days). These columns stay fixed when the chart window changes. Current means the last shared close within the displayed date range, even if its correlation is undefined; no earlier valid result is substituted. Each percentile compares that current value with valid daily correlation readings within the selected date range, including the latest reading, using average ranks for ties. At least two readings are needed for a percentile. The visible footer labels the as-of dates and the actual sample date span; hover each value for its own exact dates and sample count. Warm-up history is loaded for at least the 6M window. Tables stack below the chart on smaller screens. The rolling change summary uses compact ticker cards while retaining each ticker's as-of date, four rolling horizons and percentile colours.

Rolling windows use calendar dates with month-end clamping. For each actual close, the baseline is the last available close on or before the lookback date. Percentage change = `(price / baseline - 1) * 100`; absolute change = `price - baseline`. A missing baseline or zero percentage denominator produces a gap. Prices/absolute changes use native instrument units; no FX conversion is implied.

Percentiles rank valid rolling changes inside the selected displayed period, including the latest observation. Ties use average ranks. Fewer than two valid samples show a dash. Percentile cells use a continuous red–white–green gradient: low ranks are red, the 50th percentile is neutral, and high ranks are green. Colour intensity follows the percentile, independent of the absolute change or its sign; there are no fixed decile colour cutoffs. Each table shows its actual latest observation date. Custom ranges including warm-up are limited to 4,000 days.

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
