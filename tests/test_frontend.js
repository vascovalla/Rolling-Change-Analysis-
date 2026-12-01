// Deterministic math and real Chart.js UI tests; no live Bloomberg connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { canonical, shifted, normalize, rolling, percentile, summary, percentileColor, forwardFill } = require('../static/rolling-change.js');
assert.deepEqual(forwardFill(['01','02','03','04','05','06','07'],new Map([['02',0],['04',null],['06',5]])),[null,0,0,null,null,5,5], 'forward fill carries zero and trailing values, leaves leading gaps and undefined calculations empty');
assert.deepEqual(forwardFill(['2026-06-01','2026-06-02'],new Map([['2026-05-29',100],['2026-06-02',102]])),[100,102], 'known closes before the visible range seed forward fill');
assert.deepEqual(forwardFill(['2026-06-01'],new Map([['2026-05-28',100],['2026-05-29',null]])),[null], 'prior undefined calculations reset the carried value');
assert.equal(percentileColor(null),'','missing percentiles have no colour');
const rgba = rank => percentileColor(rank).match(/[\d.]+/g).map(Number);
assert.equal(rgba(50)[3],0,'median percentile is neutral');
assert.ok(rgba(13)[0]>rgba(13)[1] && rgba(13)[3]>rgba(22)[3] && rgba(22)[3]>0,'low ranks fade smoothly from red toward the median');
assert.ok(rgba(94)[1]>rgba(94)[0] && rgba(94)[3]>rgba(68)[3] && rgba(68)[3]>0,'high ranks deepen smoothly toward green');
assert.equal(canonical('  aapl   us EQUITY '), 'AAPL US Equity');
assert.equal(canonical('CO1 Cmdty'), 'CO1 Comdty');
assert.equal(canonical('CO1 Crncy'), 'CO1 Curncy');
assert.equal(canonical('BAC Prfd'), 'BAC Pfd');
assert.equal(canonical('<script>'), null);
assert.equal(canonical('BAC 6 PERP Pfd'), 'BAC 6 PERP Pfd');
assert.equal(canonical('USD 1M m-mkt'), 'USD 1M M-Mkt');
assert.equal(canonical('GNMA 30 Mtge'), 'GNMA 30 Mtge');
assert.equal(canonical('CITY 5 Muni'), 'CITY 5 Muni');
assert.equal(shifted('2024-03-31', '1m'), '2024-02-29');
assert.equal(shifted('2025-03-31', '1m'), '2025-02-28');
assert.equal(shifted('2024-02-29', '1y'), '2023-02-28');
const boundaryRows = [{date:'2025-01-03',value:100},{date:'2025-01-06',value:110},{date:'2026-01-05',value:120},{date:'2026-01-06',value:121}];
assert.deepEqual(summary(boundaryRows,'2026-01-05','2026-01-06','abs').periods[3], {label:'12M',latest:11,percentile:0,count:2});
const rows = normalize({ dates: ['2026-02-02', '2026-01-02', '2026-01-30', '2026-01-02', '2026-02-03', 'invalid'], values: [120, 90, 110, 100, null, 200] });
assert.deepEqual(rows.map(r => r.value), [100, 110, 120]);
assert.deepEqual(rolling(rows, '1m', 'abs'), [null, null, 20]);
assert.ok(Math.abs(rolling(rows, '1m', 'pct')[2] - 20) < 1e-10);
// Sunday 1 Feb maps to Friday 30 Jan; an insufficient lookback stays null.
const holidays = [{ date: '2026-01-30', value: 100 }, { date: '2026-03-01', value: 125 }];
assert.deepEqual(rolling(holidays, '1m', 'abs'), [null, 25]);
assert.deepEqual(rolling([{ date: '2026-01-01', value: 0 }, { date: '2026-02-01', value: 5 }], '1m', 'pct'), [null, null]);
assert.deepEqual(rolling([{ date: '2026-01-01', value: 0 }, { date: '2026-02-01', value: 5 }], '1m', 'abs'), [null, 5]);

assert.equal(percentile(1, [1, 2, 3]), 0);
assert.equal(percentile(3, [1, 2, 3]), 100);
assert.equal(percentile(2, [1, 2, 2, 3]), 50);
assert.equal(percentile(2, [2, 2, 2]), 50);
assert.equal(percentile(null, [1, 2]), null);
assert.equal(percentile(1, [null, 1]), null);
const sampleRows = [{date:'2025-01-01',value:100},{date:'2025-02-01',value:110},{date:'2025-03-01',value:99},{date:'2025-04-01',value:120}];
const snap = summary(sampleRows, '2025-02-01', '2025-03-31', 'abs');
assert.equal(snap.date, '2025-03-01');
assert.equal(snap.periods[0].latest, -11);
assert.equal(snap.periods[0].percentile, 0);
assert.equal(snap.periods[0].count, 2);
assert.equal(snap.periods[3].latest, null);
assert.equal(summary(sampleRows, '2026-01-01', '2026-02-01', 'pct').date, null);
assert.equal(summary([{date:'2025-01-01',value:100},{date:'2025-02-01',value:0},{date:'2025-03-01',value:5}], '', '2025-03-01', 'pct').periods[0].latest, null);

// Run: NODE_PATH=<runtime node_modules> node tests/test_frontend.js
// Actual standalone files, real Edge/Chart.js, loopback server, mocked APIs only.
async function ui() {
  const http = require('node:http');
  const { chromium } = require('playwright');
  const root = path.resolve(__dirname, '../static');
  const allowed = new Set(['index.html', 'rolling-change.js', 'rolling-change.css', 'chart.min.js', 'date-range-picker.js', 'date-range-picker.css']);
  const served = new Set();
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1).replace(/^static\//,'') || 'index.html';
    if (!allowed.has(name)) { res.writeHead(404); res.end(); return; }
    served.add(name);
    res.writeHead(200, {'Content-Type': name.endsWith('.js') ? 'application/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html'});
    res.end(fs.readFileSync(path.join(root, name)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const calls = [], searches = [], pageErrors = [], unexpected = [];
  let browser;
  let fail = false, refreshing = false, hold = false, catalogFail = false, stale = false, boundary = false, gaps = false, nvdaCold = false, lateListing = false;
  let heldHistory = [], heldCatalog = [];
  let holdSaved = false, savedPriceBump = 0;
  const savedTickers = ['AAPL US Equity','NVDA US Equity','700 HK Equity','JD US Equity'];
  const fixture = { dates: [], last: [] };
  for (let d = new Date('2024-12-30T00:00:00Z'), i = 0; d <= new Date('2026-10-26T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1), i++) {
    if (![0, 6].includes(d.getUTCDay())) { fixture.dates.push(d.toISOString().slice(0, 10)); fixture.last.push(100 + i / 10); }
  }
  const catalog = [{ticker:'NVDA US Equity',name:'NVIDIA CORP'}, {ticker:'AAPL US Equity',name:'Apple Inc'}, {ticker:'700 HK Equity',name:'Tencent'}, {ticker:'SPX Index',name:'S&P 500'}];
  const reply = (route, body, status = 200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(body)});
  try {
    browser = await chromium.launch(process.platform === 'win32' ? {channel:'msedge', headless:true} : {headless:true});
    const context = await browser.newContext({viewport:{width:1440,height:1100}});
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { unexpected.push(url.href); await route.abort(); return; }
      if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
      if (url.pathname === '/api/instruments') {
        searches.push(url.searchParams.get('q'));
        if (stale && url.searchParams.get('q') === 'late') {
          await new Promise(resolve => heldCatalog.push(resolve));
          await reply(route, {items:[{ticker:'LATE US Equity',name:'Old response'}]}).catch(() => {}); return;
        }
        if (url.searchParams.get('q') === 'crude test') {
          if (url.searchParams.get('quick')) {
            await reply(route,{items:[{ticker:'CO1 Comdty',name:'Brent future'}],enrich:true});
          } else {
            await new Promise(resolve=>heldCatalog.push(resolve));
            await reply(route,{items:[{ticker:'CO1 Comdty',name:'Brent Crude Futures'}]}).catch(()=>{});
          }
          return;
        }
        if (catalogFail) { await reply(route, {error:'Catalog offline'},503); return; }
        const q = url.searchParams.get('q').toLowerCase();
        await reply(route, {items:catalog.filter(o => (o.ticker+' '+o.name).toLowerCase().includes(q))}); return;
      }
      if (url.pathname !== '/api/history') { unexpected.push(url.pathname); await route.abort(); return; }
      calls.push(url);
      const snapshot = { fail, refreshing, boundary, nvdaCold, lateListing };
      if (hold || (holdSaved && url.searchParams.get('tickers')===savedTickers.join(','))) {
        await new Promise(resolve => heldHistory.push(resolve));
      }
      if (snapshot.fail) { await reply(route,{error:'Provider offline'},503).catch(() => {}); return; }
      const data = {};
      for (const ticker of url.searchParams.get('tickers').split(',')) {
        if (ticker.startsWith('MISSING') || (snapshot.nvdaCold && snapshot.refreshing && !url.searchParams.has('job') && ticker==='NVDA US Equity')) continue;
        const full = snapshot.boundary ? { dates:boundaryRows.map(r=>r.date), last:boundaryRows.map(r=>r.value) } : {dates:fixture.dates,last:fixture.last.map(v=>v*(ticker==='SPX Index'?10:ticker==='700 HK Equity'?0.01:1))};
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        const rows = full.dates.map((date,i)=>({date,value:full.last[i]}));
        const visible = rows.filter(r=>!(snapshot.lateListing && ticker==='MAGS US Equity' && r.date<'2026-01-05') && r.date>=from && r.date<=to && !(gaps && ticker==='SPX Index' && r.date==='2026-09-15'));
        const predecessor = rows.filter(r=>r.date<from).at(-1);
        if (url.searchParams.get('predecessor')==='1' && predecessor) visible.unshift(predecessor);
        data[ticker] = {dates:visible.map(r=>r.date),last:visible.map(r=>r.value+(r.date==='2026-10-26' ? savedPriceBump : 0))};
      }
      const polling = snapshot.refreshing && !url.searchParams.has('job');
      const gapNotice = snapshot.refreshing && url.searchParams.has('job') && url.searchParams.get('from')==='2020-01-01';
      await reply(route,{ok:true,status:polling ? 'refreshing' : gapNotice ? 'partial' : 'cached',job:'mock-job',data,
        errors:gapNotice ? ['Price gaps remain for SPX Index; saved available prices. Missing dates will be checked again later.'] : []}).catch(() => {});
    });
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(origin);
    await page.waitForFunction(() => document.getElementById('rc-to').max.length > 0);
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'5y'),'fresh picker defaults to five years');
    assert.equal(await page.inputValue('#rc-axes'),'separate','separate axes default');
    assert.equal(await page.locator('#rc-summary-note').count(),0,'summary explanation removed');
    assert.equal((await page.locator('body').textContent()).includes('Rolling change compares each close'),false,'bottom explanation removed');
    assert.deepEqual(await page.locator('#rc-correlation-period option').allTextContents(),['5 days','10 days','1 month','3 months','6 months','1 year','Custom…']);
    assert.equal(await page.locator('#rc-date-picker [data-rc-range="2y"]').count(),1,'shared picker offers two years');
    assert.equal(await page.locator('#rc-date-picker [data-rc-range="3y"]').count(),1,'shared picker offers three years');
    assert.equal(await page.locator('[data-rc-range="18m"]').count(),0,'18M is a date fallback, not a button');
    const ready = () => page.waitForFunction(() => !document.getElementById('rc-run').disabled);
    const analyze = async () => { await page.click('#rc-run'); await ready(); };
    const charts = () => page.evaluate(() => ['price','first','second'].map(id => {
      const c = Chart.getChart(document.getElementById('rc-chart-'+id));
      return c ? {count:c.data.datasets.length,values:c.data.datasets[0].data,title:Array.isArray(c.options.scales.y.title.text)?c.options.scales.y.title.text.at(-1):c.options.scales.y.title.text} : null;
    }));
    const paste = value => page.locator('#rc-search').evaluate((el,value) => {
      const data = new DataTransfer(); data.setData('text/plain', value);
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    },value);
    const add = async value => { await page.fill('#rc-search',value); await page.locator('#rc-suggestions:not([hidden])').waitFor(); await page.press('#rc-search','Enter'); };
    // Empty focus must not open saved SPX suggestions or query the server.
    await page.click('#rc-search'); await page.waitForTimeout(300);
    assert.equal(await page.locator('#rc-suggestions').isVisible(),false,'blank focus has no dropdown');
    assert.deepEqual(searches,[],'blank search makes no request');
    await page.fill('#rc-search','n'); await page.waitForTimeout(300);
    assert.equal(await page.locator('#rc-suggestions').isVisible(),false);
    assert.deepEqual(searches,[],'one-letter search makes no request');
    await page.fill('#rc-search','nvda');
    await page.getByRole('option',{name:/NVIDIA CORP.*NVDA US Equity/}).waitFor();
    await page.press('#rc-search','ArrowDown');
    await page.fill('#rc-search',''); await page.press('#rc-search','Enter');
    assert.deepEqual(pageErrors,[],'clearing a highlighted result is safe');
    await page.fill('#rc-search','NVIDIA CORP'); await page.waitForTimeout(350);
    await page.press('#rc-search','Enter');
    assert.equal(await page.getByRole('button',{name:'Remove NVDA US Equity',exact:true}).count(),1,'company name resolves to Bloomberg listing');
    assert.equal(await page.getByRole('button',{name:'Remove NVIDIA Corp',exact:true}).count(),0,'company name cannot fabricate a bond ticker');
    await page.click('#rc-clear');
    // Search help and long results fit the input on desktop and mobile.
    const checkSearchBox = async () => {
      const geometry = await page.evaluate(() => {
        const input = document.getElementById('rc-search'), list = document.getElementById('rc-suggestions');
        const a = input.getBoundingClientRect(), b = list.getBoundingClientRect();
        return {left:Math.abs(a.left-b.left),width:Math.abs(a.width-b.width),overflow:list.scrollWidth>list.clientWidth};
      });
      assert.equal(geometry.overflow,false,'ticker dropdown has no horizontal overflow');
      assert.ok(geometry.left<=1 && geometry.width<=1,'dropdown aligns with input');
    };
    await page.fill('#rc-search','nvda'); await page.getByRole('option',{name:/NVIDIA CORP.*NVDA US Equity/}).waitFor();
    await checkSearchBox();
    assert.ok(await page.locator('#rc-search').evaluate(el=>el.getBoundingClientRect().width)>=600,'desktop ticker bar has room for full instrument names');
    await page.setViewportSize({width:390,height:844}); await checkSearchBox();
    await page.setViewportSize({width:1440,height:1100});
    catalog.push({ticker:'LONGNAME US Equity',name:'An exceptionally long instrument description '.repeat(5)});
    await page.fill('#rc-search','LONGNAME');
    await page.getByRole('option',{name:/exceptionally long/}).waitFor();
    await checkSearchBox();
    assert.equal(await page.locator('#rc-suggestions .rc-option-name').first().textContent(),catalog.at(-1).name,'long names are retained in full');
    await page.setViewportSize({width:390,height:844}); await checkSearchBox();
    assert.equal(await page.locator('#rc-suggestions .rc-option-name').first().evaluate(el=>el.scrollWidth>el.clientWidth),false,'long names wrap on mobile');
    await page.setViewportSize({width:1440,height:1100});
    await page.press('#rc-search','Escape');
    assert.equal(await page.locator('#rc-settings').isVisible(),true);
    assert.equal(await page.locator('#rc-settings #rc-mode').count(),0,'change type moved out of the main toolbar');
    assert.equal(await page.locator('.rc-change-chart [aria-label="Rolling change type"]').count(),1,'rolling change buttons sit in the first rolling chart header');
    assert.equal(await page.locator('[data-rc-price-scale=raw]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#rc-chart-first').isVisible(),false);
    await page.click('.jcap-range-more summary');
    await page.click('[data-rc-range="1m"]');
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'1m'));
    await page.click('[data-rc-range="5y"]');
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'5y'));

    await page.fill('#rc-search','crude test');
    await page.getByRole('option',{name:/Brent future.*CO1 Comdty/}).waitFor();
    assert.match(await page.getByRole('option').first().textContent(),/Brent future/);
    await page.press('#rc-search','ArrowDown');
    const activeSuggestion = await page.getAttribute('#rc-search','aria-activedescendant');
    for(let i=0;i<30 && !heldCatalog.length;i++) await page.waitForTimeout(10);
    assert.equal(heldCatalog.length,1,'the optional name request still waits');
    heldCatalog.splice(0).forEach(resolve=>resolve());
    await page.getByRole('option',{name:/Brent Crude Futures.*CO1 Comdty/}).waitFor();
    assert.equal(await page.getAttribute('#rc-search','aria-activedescendant'),activeSuggestion,'name updates preserve keyboard selection');
    await page.press('#rc-search','Escape');

    // Debounced server name search and remembered-catalog fallback.
    const beforeSearch = searches.length;
    await page.fill('#rc-search','App'); await page.fill('#rc-search','Apple');
    await page.getByRole('option',{name:/Apple Inc.*AAPL/}).waitFor();
    assert.equal(searches.slice(beforeSearch).filter(q=>q==='App').length,0);
    catalogFail = true;
    await page.fill('#rc-search','Tencent'); await page.waitForTimeout(350);
    assert.equal(await page.getByRole('option',{name:/Tencent/}).count(),0);
    await page.fill('#rc-search','Apple'); await page.waitForTimeout(350);
    await page.getByRole('option',{name:/Apple Inc.*AAPL/}).click();
    catalogFail = false;
    await page.fill('#rc-search','Tencent');
    await page.getByRole('option',{name:/Tencent.*700 HK/}).waitFor();
    await page.press('#rc-search','ArrowDown'); await page.press('#rc-search','Enter');
    await paste('SPX Index; AAPL US Equity\nBAD <script>');
    assert.equal(await page.locator('.rc-chip').count(),2,'invalid pasted list is atomic');
    await paste('SPX Index; AAPL US Equity\n700 HK Equity');
    assert.equal(await page.locator('.rc-chip').count(),3,'paste canonicalizes and deduplicates');

    // Stale catalog responses cannot overwrite a newer query or reopen a closed list.
    stale = true; await page.fill('#rc-search','late');
    await page.waitForTimeout(300); assert.equal(heldCatalog.length,1);
    await page.fill('#rc-search','Apple');
    await page.waitForTimeout(300);
    heldCatalog.splice(0).forEach(r=>r()); await page.waitForTimeout(100);
    assert.equal(await page.getByRole('option',{name:/Old response/}).count(),0);
    await page.press('#rc-search','Escape');
    await page.waitForTimeout(250); assert.equal(await page.locator('#rc-suggestions').isVisible(),false);
    stale = false;

    await page.fill('#rc-from','2026-01-01'); await page.fill('#rc-to','2026-10-26');
    await analyze();
    assert.equal(await page.textContent('#rc-status'),'','successful loads have no status description');
    assert.equal(calls[0].pathname,'/api/history');
    assert.equal(calls[0].searchParams.has('predecessor'),false);
    assert.equal(calls[0].searchParams.get('from'),'2026-01-01');
    assert.equal(calls[0].searchParams.get('range'),'1');
    assert.equal(calls[0].searchParams.get('to'),'2026-10-26');
    let info = await charts(); assert.ok(info.every(c=>c.count===3));
    assert.equal(info[0].title,'AAPL US Equity','multiple tickers default to return overlay');
    assert.equal(await page.locator('[data-rc-price-scale=rebase]').count(),0,'no rebasing control');
    assert.ok(info[0].values.filter(v=>v!==null)[0]===0);
    const priceTooltip = await page.evaluate(()=>{
      const c=Chart.getChart(document.getElementById('rc-chart-price')),ds=c.data.datasets[0];
      const i=ds.data.findIndex(v=>v!==null);
      return c.options.plugins.tooltip.callbacks.label({dataset:ds,dataIndex:i,parsed:{y:ds.data[i]}});
    });
    assert.match(priceTooltip,/: 0%$/,'tooltip shows ticker and plotted value only');
    const scaleFetches=calls.length, rollingBefore=info[1].values;
    await page.click('[data-rc-price-scale=pct]'); info=await charts();
    assert.equal(info[0].title,'AAPL US Equity');
    assert.equal(info[0].values.find(v=>v!==null),0);
    assert.equal(await page.evaluate(()=>Chart.getChart(document.getElementById('rc-chart-price')).options.scales.y.ticks.callback(10)),'10%');
    assert.match(await page.locator('.rc-summary-table thead').first().textContent(),/PCTL/);

    await page.click('[data-rc-price-scale=zscore]'); info=await charts();
    assert.equal(info[0].title,'AAPL US Equity');
    assert.ok(info[0].values.some(v=>Number.isFinite(v)));
    assert.equal(await page.textContent('#rc-price-note'),'','no explanatory chart note');
    await page.click('[data-rc-price-scale=raw]'); info=await charts();
    assert.equal(info[0].title,'AAPL US Equity');
    assert.equal(info[0].values.find(v=>v!==null),136.7);
    assert.deepEqual(info[1].values,rollingBefore,'price scales do not modify rolling changes');
    assert.equal(calls.length,scaleFetches,'scaling uses loaded prices without fetching');
    // Custom periods, pairwise correlation, legend toggling and saved controls.
    assert.equal(await page.locator('#rc-first option[value=custom]').count(),1);
    await page.selectOption('#rc-first','custom');
    await page.fill('#rc-first-count','5'); await page.locator('#rc-first-count').dispatchEvent('change');
    await analyze();
    assert.equal(await page.textContent('#rc-title-first'),'Rolling 5 days change');
    const correlationInfo=()=>page.evaluate(()=>{
      const chart=Chart.getChart(document.getElementById('rc-chart-correlation'));
      return {count:chart.data.datasets.length,min:chart.options.scales.y.min,max:chart.options.scales.y.max,values:chart.data.datasets[0]?.data || [],hidden:chart.data.datasets.length>0 && !chart.isDatasetVisible(0)};
    });
    let correlation=await correlationInfo();
    assert.equal(correlation.count,2,'three selected tickers produce two pairs against the first asset');
    assert.equal(await page.locator('[data-correlation-main]').count(),3,'one main-asset button for each selected asset');
    assert.equal(await page.getAttribute('[data-correlation-main="AAPL US Equity"]','aria-pressed'),'true');
    const beforeMainSwitch=calls.length;
    await page.evaluate(()=>window.priceBeforeMainSwitch=Chart.getChart(document.getElementById('rc-chart-price')));
    await page.click('[data-correlation-main="SPX Index"]');
    assert.deepEqual(await page.evaluate(()=>Chart.getChart(document.getElementById('rc-chart-correlation')).data.datasets.map(d=>d.label)),['SPX Index / AAPL US Equity','SPX Index / 700 HK Equity']);
    assert.deepEqual(await page.locator('.rc-correlation-table').first().locator('tbody tr td:first-child').allTextContents(),['SPX Index','SPX Index'],'summary uses the same main asset');
    assert.equal(await page.evaluate(()=>window.priceBeforeMainSwitch===Chart.getChart(document.getElementById('rc-chart-price'))),true);
    assert.equal(calls.length,beforeMainSwitch,'main-asset switches use loaded data');
    await page.click('[data-correlation-main="AAPL US Equity"]');
    assert.equal(await page.locator('.rc-correlation-table').count(),2,'current correlations and percentiles have separate tables');
    assert.equal(await page.locator('.rc-correlation-table tbody tr').count(),4,'both tables include the main-asset pairs');
    assert.deepEqual(await page.locator('.rc-correlation-table').last().locator('thead th').allTextContents(),['Main asset','Asset','1M','3M','6M']);
    assert.ok((await page.locator('.rc-correlation-table').first().locator('tbody tr').first().locator('td').allTextContents()).slice(2).every(v=>Number(v)===1),'fixed horizon correlations show current values');
    assert.ok((await page.locator('.rc-correlation-table').last().locator('tbody tr').first().locator('td').allTextContents()).slice(2).every(v=>v==='—'),'a full-range correlation has no earlier equal-sized sample in the selected dates');
    assert.match(await page.locator('#rc-correlation-summary').getAttribute('title'),/Percentile history: \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}/);
    assert.match(await page.locator('.rc-correlation-table').last().locator('tbody td').nth(2).getAttribute('title'),/valid daily correlations/);
    const correlationLayout=await page.evaluate(()=>{
      const chart=document.querySelector('.rc-correlation-chart').getBoundingClientRect(), table=document.getElementById('rc-correlation-summary').getBoundingClientRect();
      return {beside:table.left>=chart.right,top:Math.abs(chart.top-table.top)};
    });
    assert.ok(correlationLayout.beside && correlationLayout.top<1,'tables sit to the right of the correlation chart');
    if (process.env.RC_PREVIEW_DIR) {
      fs.mkdirSync(process.env.RC_PREVIEW_DIR,{recursive:true});
      await page.locator('.rc-correlation-row').screenshot({path:path.join(process.env.RC_PREVIEW_DIR,'correlation-tables-desktop.png')});
      await page.locator('.rc-change-summary').screenshot({path:path.join(process.env.RC_PREVIEW_DIR,'compact-change-summary.png')});
    }
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>{
      const chart=document.querySelector('.rc-correlation-chart').getBoundingClientRect(), table=document.getElementById('rc-correlation-summary').getBoundingClientRect();
      return table.top>=chart.bottom && document.documentElement.scrollWidth<=innerWidth;
    }),true,'mobile stacks the summary below the chart without page overflow');
    await page.setViewportSize({width:1440,height:1100});
    assert.equal(await page.locator('#rc-correlation-add').count(),0,'manual series controls are removed');
    assert.equal(await page.locator('.rc-correlation-series').count(),0);
    assert.equal(correlation.min,-1); assert.equal(correlation.max,1);
    assert.ok(correlation.values.some(v=>v!==null && Math.abs(v-1)<1e-8));
    await page.locator('#rc-chart-correlation').scrollIntoViewIfNeeded();
    const legendHit=await page.evaluate(()=>{
      const canvas=document.getElementById('rc-chart-correlation'), chart=Chart.getChart(canvas), hit=chart.legend.legendHitBoxes[0], rect=canvas.getBoundingClientRect();
      return {x:rect.left+hit.left+hit.width/2,y:rect.top+hit.top+hit.height/2};
    });
    await page.mouse.click(legendHit.x,legendHit.y);
    await page.waitForFunction(()=>!Chart.getChart(document.getElementById('rc-chart-correlation')).isDatasetVisible(0));
    assert.equal((await correlationInfo()).hidden,true,'legend toggles pair off');
    const windowFetches=calls.length;
    await page.evaluate(()=>{window.priceBeforeWindow=Chart.getChart(document.getElementById('rc-chart-price'));});
    await page.selectOption('#rc-correlation-period','custom');
    await page.fill('#rc-correlation-count','5'); await page.locator('#rc-correlation-count').dispatchEvent('change');
    assert.equal(calls.length,windowFetches,'correlation window changes reuse loaded data');
    assert.equal(await page.evaluate(()=>window.priceBeforeWindow===Chart.getChart(document.getElementById('rc-chart-price'))),true,'correlation window changes leave the price chart untouched');
    await analyze();
    assert.equal((await correlationInfo()).hidden,true,'pair visibility survives window changes');
    await page.click('[data-correlation-main="SPX Index"]');
    await page.reload(); await page.waitForFunction(()=>document.getElementById('rc-to').max.length>0);
    assert.equal(await page.getAttribute('[data-correlation-main="SPX Index"]','aria-pressed'),'true','main asset survives reload');
    await page.click('[data-correlation-main="AAPL US Equity"]');
    assert.equal(await page.inputValue('#rc-first'),'custom');
    assert.equal(await page.inputValue('#rc-first-count'),'5');
    assert.equal(await page.inputValue('#rc-correlation-count'),'5');
    assert.equal(await page.locator('#rc-correlation-add').count(),0);
    await page.fill('#rc-from','2026-01-01'); await page.fill('#rc-to','2026-10-26');
    const invalidFetches=calls.length;
    await page.fill('#rc-first-count','0'); await page.locator('#rc-first-count').dispatchEvent('change');
    await analyze();
    assert.equal(calls.length,invalidFetches,'invalid custom period never requests history');
    assert.match(await page.textContent('#rc-status'),/positive whole-number/);
    await page.fill('#rc-first-count','5'); await page.locator('#rc-first-count').dispatchEvent('change');
    await page.selectOption('#rc-second','custom');
    await page.fill('#rc-second-count','2'); await page.selectOption('#rc-second-unit','w');
    await page.selectOption('#rc-correlation-period','252');
    await analyze();
    assert.equal(await page.textContent('#rc-title-second'),'Rolling 2 weeks change');
    assert.equal(calls.at(-1).searchParams.get('from'),'2026-01-01','long correlation uses the same requested range');
    await page.selectOption('#rc-second','3m');
    await page.selectOption('#rc-first','1m'); await page.selectOption('#rc-correlation-period','63');
    await analyze();
    const axisFetches=calls.length;
    const axisInfo=()=>page.evaluate(()=>['price','first','second'].map(id=>{
      const c=Chart.getChart(document.getElementById('rc-chart-'+id));
      return {visibleAxes:Object.values(c.options.scales).filter(s=>s.axis==='y' && s.display).length,positions:Object.values(c.scales).filter(s=>s.axis==='y').map(s=>s.position),axisTitles:Object.values(c.options.scales).filter(s=>s.axis==='y').map(s=>s.title.text),ids:c.data.datasets.map(d=>d.yAxisID),ranges:c.data.datasets.map(d=>({min:c.scales[d.yAxisID].min,max:c.scales[d.yAxisID].max})),width:c.chartArea.width};
    }));
    let axes=await axisInfo();
    assert.ok(axes.every(c=>new Set(c.ids).size===3),'each ticker gets a separate axis on all charts');
    assert.ok(axes.every(c=>c.visibleAxes===3),'every independent ticker scale is visible');
    assert.ok(axes.every(c=>c.axisTitles.every(t=>typeof t==='string' && / (Equity|Index|Curncy|Comdty)$/.test(t))),'axis names contain only the ticker');
    const legendToggle=()=>page.evaluate(()=>{
      const c=Chart.getChart(document.getElementById('rc-chart-price'));
      c.options.plugins.legend.onClick(null,{datasetIndex:1},{chart:c});
      return {visible:c.isDatasetVisible(1),axis:c.options.scales.y1.display,other:c.options.scales.y.display};
    });
    assert.deepEqual(await legendToggle(),{visible:false,axis:false,other:true},'unticking a line hides its axis only');
    assert.deepEqual(await legendToggle(),{visible:true,axis:true,other:true},'reticking restores its axis');
    await page.click('[data-rc-price-scale=pct]');
    const zeroAlignment=()=>page.evaluate(()=>['price','first','second'].map(id=>{
      const c=Chart.getChart(document.getElementById('rc-chart-'+id));
      const scales=Object.values(c.scales).filter(s=>s.axis==='y' && s.options.display);
      return {pixels:scales.map(s=>s.getPixelForValue(0)),middle:(c.chartArea.top+c.chartArea.bottom)/2,
        strongZero:c.config.plugins.some(p=>p.id==='rcZeroBaseline')};
    }));
    const aligned=await zeroAlignment();
    assert.ok(aligned.every(c=>c.pixels.every(y=>Math.abs(y-c.middle)<0.01)),'all percentage axes align zero at chart midpoint');
    assert.ok(aligned.every(c=>c.strongZero),'dedicated dotted zero baseline is present');
    await legendToggle();
    assert.ok((await zeroAlignment()).every(c=>c.pixels.every(y=>Math.abs(y-c.middle)<0.01)),'zero alignment survives hiding a line');
    await legendToggle();
    await page.click('[data-rc-price-scale=zscore]');
    assert.ok((await zeroAlignment()).every(c=>c.strongZero && c.pixels.every(y=>Math.abs(y-c.middle)<0.01)),'Z-score axes share the dotted zero baseline');
    await page.click('[data-rc-price-scale=raw]');
    assert.ok(axes[0].ranges[1].max<axes[0].ranges[0].min,'small-price ticker has its own scale');
    assert.ok(axes[0].ranges[2].min>axes[0].ranges[0].max,'large-price ticker has its own scale');
    await page.selectOption('#rc-axes','same'); axes=await axisInfo();
    assert.ok(axes.every(c=>new Set(c.ids).size===1 && c.visibleAxes===1),'same axis combines ticker scales');
    assert.equal(calls.length,axisFetches,'axis choice requires no extra fetch');


    assert.ok(info[1].values.some(v=>v!==null));
    assert.equal(await page.locator('.rc-summary-table').count(),3);
    assert.equal(await page.locator('.rc-summary-table tbody tr').count(),12);
    assert.match(await page.locator('.rc-summary-table tbody td').first().textContent(),/%/);
    const beforeMode = calls.length;
    await page.click('[data-rc-change-mode=abs]'); info = await charts();
    assert.equal(info[1].title,''); assert.equal(info[2].title,'');
    assert.equal((await page.locator('.rc-summary-table tbody td').first().textContent()).includes('%'),false);
    await page.click('[data-rc-change-mode=pct]'); info = await charts();
    assert.equal(info[1].title,''); assert.equal(info[0].title,'');
    assert.equal(calls.length,beforeMode,'mode changes reuse history');
    await page.selectOption('#rc-first','6m'); assert.ok((await charts()).every(c=>c===null));
    await analyze(); assert.equal(await page.textContent('#rc-title-first'),'Rolling 6 months change');

    // Missing history and provider failure keep data already displayed.
    await add('MISSING US Equity'); await analyze();
    assert.match(await page.textContent('#rc-status'),/No prices: MISSING US Equity/);
    assert.equal(await page.locator('#rc-loading').isVisible(),false,'unavailable prices end the loading indication');
    assert.deepEqual(await page.locator('.rc-summary-table').last().locator('tbody td').allTextContents(),Array(8).fill('—'));
    fail = true; await analyze(); fail = false;
    assert.match(await page.textContent('#rc-status'),/503/);
    assert.ok((await charts())[0].values.some(v=>v!==null));

    // Cache-first job polling displays charts while still refreshing.
    refreshing = true; const beforePoll = calls.length; await page.click('#rc-run');
    await page.waitForFunction(() => document.getElementById('rc-loading-label').textContent.includes('Loading prices'));
    assert.ok((await charts())[0].values.some(v=>v!==null));
    assert.ok(await page.locator('#rc-loading').isVisible(),'cached prices do not end the pending indicator');
    await ready(); refreshing = false;
    assert.equal(await page.locator('#rc-loading').isVisible(),false);
    assert.equal(calls.length-beforePoll,2); assert.equal(calls.at(-1).searchParams.get('job'),'mock-job');

    // Cancelling during the poll delay prevents the next job request.
    refreshing = true; const beforeCancelPoll = calls.length; await page.click('#rc-run');
    await page.waitForFunction(() => document.getElementById('rc-loading-label').textContent.includes('Loading prices'));
    await page.click('#rc-cancel'); await page.waitForTimeout(1650); refreshing = false;
    assert.equal(calls.length-beforeCancelPoll,1,'cancel removes the pending poll timer');
    assert.equal(await page.locator('#rc-loading').isVisible(),false,'cancel hides the loading indicator');
    assert.match(await page.textContent('#rc-status'),/cancelled/);

    // Explicit cancellation retains charts; clearing cancels and removes every result.
    hold = true; await page.click('#rc-run'); await page.waitForTimeout(100);
    assert.equal(heldHistory.length,1);
    const modeFetches=calls.length;
    await page.click('[data-rc-change-mode=abs]');
    assert.ok((await charts()).every(chart=>chart!==null),'switching change type during an update keeps all charts');
    assert.equal(await page.locator('#rc-run').isDisabled(),true,'display change leaves the data update running');
    assert.equal(calls.length,modeFetches,'display change uses loaded prices without another request');
    await page.click('[data-rc-change-mode=pct]');
    await page.click('#rc-cancel');
    heldHistory.splice(0).forEach(r=>r()); await page.waitForTimeout(150);
    assert.match(await page.textContent('#rc-status'),/cancelled/);
    assert.ok((await charts())[0].values.some(v=>v!==null));
    await page.click('#rc-run'); await page.waitForTimeout(100); await page.click('#rc-clear');
    heldHistory.splice(0).forEach(r=>r()); hold = false; await page.waitForTimeout(150);
    assert.equal(await page.locator('.rc-chip').count(),0);
    assert.equal(await page.locator('.rc-summary-table').count(),0);
    assert.ok((await charts()).every(c=>c===null));
    assert.equal(await page.textContent('#rc-status'),'Select tickers to view rolling change analysis');

    // Out-of-range closes are not requested as a rolling baseline.
    boundary = true; await add('AAPL US Equity');
    await page.fill('#rc-from','2026-01-05'); await page.fill('#rc-to','2026-01-06');
    await page.selectOption('#rc-first','1m'); await page.click('[data-rc-change-mode=abs]'); await analyze();
    const twelveMonth = page.locator('.rc-summary-table tbody tr').nth(3);
    assert.deepEqual(await twelveMonth.locator('td').allTextContents(),['—','—']);
    assert.match(await twelveMonth.locator('td').last().getAttribute('title'),/^0 valid observations/);
    assert.equal(calls.at(-1).searchParams.get('from'),'2026-01-05');
    boundary = false;

    // Reload restores only this app's namespace and all selected controls.
    await page.evaluate(()=>localStorage.setItem('rollingChange','{"selected":["OTHER US Equity"]}'));
    await page.reload(); await page.waitForFunction(()=>document.getElementById('rc-to').max.length>0);
    assert.equal(await page.locator('.rc-chip').count(),1);
    assert.match(await page.locator('.rc-chip').textContent(),/AAPL/);
    assert.equal(await page.locator('[data-rc-change-mode=abs]').getAttribute('aria-pressed'),'true','rolling mode survives reload');
    assert.equal(await page.inputValue('#rc-axes'),'same','axis choice persists on reload');
    assert.equal(await page.locator('[data-rc-price-scale=raw]').getAttribute('aria-pressed'),'true','explicit scale survives reload');
    assert.equal(await page.inputValue('#rc-from'),'2026-01-05','custom date range survives reload');
    assert.equal(await page.inputValue('#rc-to'),'2026-01-06','custom end date survives reload');
    assert.equal(await page.inputValue('#rc-first'),'1m');
    await page.evaluate(()=>{
      const key='jcap.rolling-analysis.settings.v1',settings=JSON.parse(localStorage.getItem(key));
      settings.priceScale='rebase'; localStorage.setItem(key,JSON.stringify(settings));
    });
    await page.reload(); await page.waitForFunction(()=>document.getElementById('rc-to').max.length>0);
    assert.equal(await page.locator('[data-rc-price-scale=pct]').getAttribute('aria-pressed'),'true','old rebasing preferences migrate to returns');
    assert.equal(await page.locator('[data-rc-price-scale=rebase]').count(),0);
    await page.click('[data-rc-price-scale=raw]');
    await page.click('[data-rc-range="5y"]'); await analyze();
    assert.equal(calls.at(-1).searchParams.get('from'),shifted(new Date().toISOString().slice(0,10),'5y'));
    assert.equal(await page.locator('[data-rc-range="5y"]').count(),1,'All preset is available');
    if (process.env.RC_PREVIEW_DIR) {
      fs.mkdirSync(process.env.RC_PREVIEW_DIR,{recursive:true});
      await page.screenshot({path:path.join(process.env.RC_PREVIEW_DIR,'rolling-standalone-desktop.png'),fullPage:true});
    }
    await page.setViewportSize({width:390,height:844}); await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'mobile has no horizontal overflow');
    assert.equal(await page.locator('#rc-chart-first').isVisible(),true);
    if (process.env.RC_PREVIEW_DIR) await page.screenshot({path:path.join(process.env.RC_PREVIEW_DIR,'rolling-standalone-mobile.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:1100});

    // 101 instruments split into bounded requests while sharing a single Analyze action.
    await page.click('#rc-clear');
    await paste(Array.from({length:101},(_,i)=>`BULK${i} US Equity`).join('\n'));
    assert.equal(await page.locator('.rc-chip').count(),101);
    await page.selectOption('#rc-axes','separate');
    const beforeBulk = calls.length; await analyze();
    assert.equal(calls.length-beforeBulk,2);
    assert.deepEqual(calls.slice(beforeBulk).map(u=>u.searchParams.get('tickers').split(',').length),[100,1]);
    assert.equal((await charts())[0].count,101);
    axes=await axisInfo();
    assert.ok(axes.every(c=>c.positions.every(position=>position==='right')),'all independent Y axes are on the right');
    assert.equal(await page.evaluate(()=>Chart.getChart(document.getElementById('rc-chart-correlation')).scales.y.position),'right','correlation Y axis is on the right');
    assert.ok(axes.every(c=>new Set(c.ids).size===101 && c.visibleAxes===101 && c.width>100),'many tickers keep separate scales without collapsing the plot');
    const mostlyHidden=await page.evaluate(()=>{
      const chart=Chart.getChart(document.getElementById('rc-chart-price'));
      chart.options.plugins.legend.display=false;
      for(let i=2;i<chart.data.datasets.length;i++)chart.setDatasetVisibility(i,false);
      chart.options.plugins.legend.onClick(null,{datasetIndex:1},{chart});
      return {width:chart.chartArea.width,hiddenWidths:Object.values(chart.scales).filter(scale=>scale.axis==='y'&&!scale.options.display).map(scale=>scale.width)};
    });
    assert.ok(mostlyHidden.width>100 && mostlyHidden.hiddenWidths.every(width=>width===0),'hidden ticker axes do not consume plot width');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('jcap.rolling-analysis.settings.v1')).selected.length),101);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('rollingChange')).selected[0]),'OTHER US Equity');
    assert.equal(await page.evaluate(()=>['HISTORY','jcapStore','_posTickerMatches'].some(key=>key in window)),false);
    await page.evaluate(()=>{
      const key='jcap.rolling-analysis.settings.v1',settings=JSON.parse(localStorage.getItem(key));
      delete settings.range; delete settings.from; delete settings.to; localStorage.setItem(key,JSON.stringify(settings));
    });
    await page.reload(); await page.waitForFunction(()=>document.getElementById('rc-to').max.length>0);
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'5y'),'missing period defaults to five years');
    await page.click('.jcap-range-more summary');
    await page.click('[data-rc-range="1m"]');
    const beforeClearDates=calls.length;
    await page.click('.jcap-range-more summary');
    await page.click('#rc-clear-dates');
    assert.equal(await page.inputValue('#rc-to'),new Date().toISOString().slice(0,10),'reset returns to latest end date');
    assert.equal(await page.locator('[data-rc-range="5y"].active').count(),1,'reset selects five years');
    assert.equal(calls.length,beforeClearDates,'clear dates does not fetch');
    await analyze();
    assert.equal(calls.at(-1).searchParams.get('from'),shifted(new Date().toISOString().slice(0,10),'5y'),'default preset requests five years');
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'5y'),'analysis keeps the selected dates visible');
    gaps = true;
    await page.click('#rc-clear'); await paste('AAPL US Equity\nSPX Index'); await analyze();
    const filled = await page.evaluate(()=>['price','first','second','correlation','drawdown'].map(id=>{
      const chart=Chart.getChart(document.getElementById('rc-chart-'+id)), index=chart.data.labels.indexOf('2026-09-15');
      const data=chart.data.datasets[id==='correlation'?0:1].data;
      return {index,previous:data[index-1],current:data[index],position:chart.scales.y.position};
    }));
    assert.ok(filled.every(c=>c.index>0 && c.current!==null && c.current===c.previous),'all four charts carry the last value across a missing closing date');
    assert.ok(filled.every(c=>c.position==='right'),'all four charts put Y axes on the right');
    const featureFetches=calls.length;
    const dd=await page.evaluate(()=>{const chart=Chart.getChart(document.getElementById('rc-chart-drawdown')); return {count:chart.data.datasets.length,max:chart.scales.y.max,position:chart.scales.y.position,subchart:chart.canvas.closest('.rc-chart-card')===document.getElementById('rc-chart-price').closest('.rc-chart-card')};});
    assert.deepEqual(dd,{count:2,max:0,position:'right',subchart:true},'drawdown includes every selected asset below Price in the same panel');
    await page.evaluate(()=>window.featureCharts=['price','first','second','correlation','drawdown'].map(id=>Chart.getChart(document.getElementById('rc-chart-'+id))));
    const fullCount=Number((await page.locator('.rc-summary-table tbody td').nth(1).getAttribute('title')).match(/^\d+/)[0]);
    await page.selectOption('#rc-summary-period','1y');
    const shortCount=Number((await page.locator('.rc-summary-table tbody td').nth(1).getAttribute('title')).match(/^\d+/)[0]);
    assert.ok(shortCount<fullCount,'one-year percentile uses fewer readings than five-year history');
    assert.ok((await page.locator('#rc-summary-period').getAttribute('title')).includes(shifted(new Date().toISOString().slice(0,10),'1y')));
    await page.selectOption('#rc-correlation-summary-period','2y');
    assert.equal(await page.inputValue('#rc-summary-period'),'1y','correlation history does not change rolling summary history');
    assert.ok((await page.locator('#rc-correlation-summary').getAttribute('title')).includes(shifted(new Date().toISOString().slice(0,10),'2y')),'correlation percentiles use the same summary period');
    await page.selectOption('#rc-summary-period','5y'); await page.selectOption('#rc-correlation-summary-period','5y');
    assert.equal(await page.evaluate(()=>window.featureCharts.every((chart,index)=>chart===Chart.getChart(document.getElementById('rc-chart-'+['price','first','second','correlation','drawdown'][index])))),true,'summary controls do not recreate charts');
    assert.equal(calls.length,featureFetches,'summary periods use loaded prices');
    await page.click('[data-rc-range="2y"]');
    assert.equal(await page.inputValue('#rc-from'),shifted(new Date().toISOString().slice(0,10),'2y'));
    assert.equal(calls.length,featureFetches,'two-year view reuses the five-year data');
    await page.click('[data-rc-range="3y"]');
    assert.equal(calls.length,featureFetches,'three-year view reuses the five-year data');
    await analyze();
    assert.equal(calls.at(-1).searchParams.get('from'),shifted(new Date().toISOString().slice(0,10),'3y'),'the three-year preset only requests three years');
    refreshing=true;
    await page.click('#rc-run');
    await page.waitForFunction(()=>document.getElementById('rc-loading-label').textContent.includes('Checking price history'));
    assert.ok(await page.locator('#rc-loading').isVisible(),'background status remains visible');
    assert.equal(await page.locator('.rc-loading-icon').isVisible(),false,'a background check does not spin once both series are visible');
    assert.equal(await page.getAttribute('#rc-results','aria-busy'),'false');
    await page.click('#rc-cancel'); refreshing=false;
    await page.click('[data-rc-range="2y"]');
    assert.ok((await charts()).every(chart=>chart!==null),'cancelling a refresh preserves previously loaded charts');
    const beforeExpansion=calls.length;
    hold=true; refreshing=true;
    await page.fill('#rc-from','2020-01-01');
    await page.waitForFunction(()=>document.getElementById('rc-run').disabled);
    assert.ok((await charts()).every(chart=>chart!==null),'existing prices stay visible during expansion');
    assert.equal(calls.length,beforeExpansion+1,'wider custom range starts an automatic request');
    assert.equal(calls.at(-1).searchParams.get('from'),'2020-01-01','wider request begins on the selected date');
    await page.click('[data-rc-range="2y"]');
    assert.equal(calls.length,beforeExpansion+1,'narrowing during expansion reuses loaded prices without another request');
    hold=false; heldHistory.splice(0).forEach(resolve=>resolve());
    await ready(); refreshing=false;
    assert.equal(calls.length,beforeExpansion+2,'expanded range polls its existing gap-fill job');
    assert.ok(calls.at(-1).searchParams.has('job'));
    await page.fill('#rc-from','2020-02-01');
    await page.locator('#rc-from').dispatchEvent('change');
    assert.equal(calls.length,beforeExpansion+2,'a completed range with a gap notice still redraws from memory');
    await page.click('[data-rc-range="10y"]'); await ready();
    const tenYearEnd = await page.inputValue('#rc-to');
    const tenYearStart = shifted(shifted(tenYearEnd,'5y'),'5y');
    assert.equal(await page.inputValue('#rc-from'),tenYearStart);
    assert.equal(calls.length,beforeExpansion+3,'10Y automatically loads the expanded range');
    assert.equal(calls.at(-1).searchParams.get('from'),tenYearStart);
    const timelineStart = page.getByRole('slider',{name:'Timeline start date'});
    await timelineStart.press('ArrowRight');
    const nextDay = new Date(Date.parse(tenYearStart)+86400000).toISOString().slice(0,10);
    assert.equal(await page.inputValue('#rc-from'),nextDay,'keyboard slider changes the start date');
    assert.equal(await timelineStart.getAttribute('aria-valuetext'),nextDay);
    assert.equal(calls.length,beforeExpansion+3,'narrowing via the timeline uses the loaded history');
    await page.getByRole('slider',{name:'Timeline end date'}).press('ArrowLeft');
    assert.equal(await page.inputValue('#rc-to'),new Date(Date.parse(tenYearEnd)-86400000).toISOString().slice(0,10));
    assert.equal(calls.length,beforeExpansion+3,'either handle can narrow the chart without a fetch');
    await page.click('#rc-clear'); await page.click('[data-rc-range="5y"]'); await paste('AAPL US Equity\nNVDA US Equity');
    await page.click('[data-rc-price-scale=raw]'); await page.selectOption('#rc-axes','separate');
    nvdaCold=true; refreshing=true;
    await page.click('#rc-run');
    await page.waitForFunction(()=>document.getElementById('rc-loading-label').textContent.includes('Loading prices'));
    const coldNvda=await page.evaluate(()=>{const c=Chart.getChart(document.getElementById('rc-chart-price'));return {empty:c.data.datasets[1].data.every(v=>v===null),axis:c.options.scales.y1.display,note:document.getElementById('rc-price-note').textContent};});
    assert.equal(coldNvda.empty,true); assert.equal(coldNvda.axis,false,'missing NVDA data has no misleading 0–1 axis');
    assert.match(coldNvda.note,/NVDA US Equity.*Loading prices/);
    assert.ok(await page.locator('.rc-loading-icon').isVisible(),'spinner stays visible while a price series is missing');
    assert.match(await page.getAttribute('#rc-loading','title'),/NVDA US Equity/);
    await page.fill('#rc-corr-summary-count-0','0'); await page.locator('#rc-corr-summary-count-0').dispatchEvent('change');
    await ready(); refreshing=false; nvdaCold=false;
    assert.equal(await page.evaluate(()=>Chart.getChart(document.getElementById('rc-chart-price')).data.datasets[1].data.some(Number.isFinite)),true,'prices still update while a summary column is invalid');
    await page.fill('#rc-corr-summary-count-0','1'); await page.locator('#rc-corr-summary-count-0').dispatchEvent('change');
    const loadedNvda=await page.evaluate(()=>{const c=Chart.getChart(document.getElementById('rc-chart-price')),dd=Chart.getChart(document.getElementById('rc-chart-drawdown'));return {visible:c.isDatasetVisible(1),points:c.data.datasets[1].data.filter(Number.isFinite).length,axis:c.options.scales.y1.display,max:c.scales.y1.max,names:Object.values(c.scales).filter(s=>s.axis==='y').every(s=>s.options.title.display===false),leftError:Math.abs(c.chartArea.left-dd.chartArea.left),rightError:Math.abs(c.chartArea.right-dd.chartArea.right)};});
    assert.ok(loadedNvda.visible && loadedNvda.points>0 && loadedNvda.axis && loadedNvda.max>1,'NVDA line and real price axis appear when its data arrives');
    assert.equal(loadedNvda.names,true,'vertical unit titles are removed');
    assert.ok(loadedNvda.leftError<2 && loadedNvda.rightError<2,'Price and drawdown share the same date positions');
    await page.click('#rc-clear'); await paste('AAPL US Equity\nNVDA US Equity'); nvdaCold=true; refreshing=true;
    await page.click('#rc-run');
    await page.waitForFunction(()=>document.getElementById('rc-loading-label').textContent.includes('Loading prices'));
    await page.click('#rc-cancel'); refreshing=false; nvdaCold=false;
    assert.match(await page.textContent('#rc-price-note'),/NVDA US Equity.*Select Analyze/,'cancelled missing series stops showing a loading message');
    assert.equal((await page.textContent('#rc-price-note')).includes('Loading prices'),false);
    await page.fill('#rc-from','2026-11-20'); await page.fill('#rc-to','2026-01-01');
    await ready();
    const invalidDateFetches=calls.length; await analyze();
    assert.equal(calls.length,invalidDateFetches,'reversed custom dates do not fetch');
    await page.click('.jcap-range-more summary');
    await page.click('#rc-clear-dates');
    assert.equal(await page.locator('.rc-correlation-history').count(),0,'correlation explanation footer is removed');
    assert.equal(await page.locator('#rc-correlation-summary').textContent().then(t=>t.includes('21 / 63 / 126')),false,'window explanation is removed');
    lateListing=true;
    await page.click('#rc-clear'); await paste('AAPL US Equity\nMAGS US Equity');
    await page.click('[data-rc-price-scale=pct]'); await analyze();
    const independentStarts=await page.evaluate(()=>{
      const chart=Chart.getChart(document.getElementById('rc-chart-price'));
      return chart.data.datasets.map(dataset=>({first:chart.data.labels[dataset.data.findIndex(Number.isFinite)],values:dataset.data,baseNote:chart.options.plugins.tooltip.callbacks.afterLabel({dataset})}));
    });
    assert.equal(independentStarts[0].first,fixture.dates[0],'older asset keeps all its displayed history');
    assert.equal(independentStarts[1].first,'2026-01-05','newer asset starts at its own listing date');
    assert.equal(independentStarts[0].values[0],0);
    assert.match(independentStarts[0].baseNote,new RegExp(fixture.dates[0]));
    assert.equal(independentStarts[1].baseNote,'From 2026-01-05');
    const windowHeaders=()=>page.locator('.rc-correlation-table').last().locator('thead th').allTextContents();
    const beforeSummaryUnits=calls.length;
    await page.evaluate(()=>window.priceBeforeSummaryUnit=Chart.getChart(document.getElementById('rc-chart-price')));
    await page.click('[data-corr-summary-unit="d"]');
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','1D','3D','6D']);
    assert.equal(await page.locator('.rc-correlation-table').first().locator('tbody td').nth(2).textContent(),'1.00','daily returns are correlated across the selected history');
    await page.click('[data-corr-summary-unit="w"]');
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','1W','3W','6W']);
    await page.click('[data-corr-summary-unit="m"]');
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','1M','3M','6M']);
    assert.equal(calls.length,beforeSummaryUnits,'short summary windows use loaded data');
    assert.equal(await page.evaluate(()=>window.priceBeforeSummaryUnit===Chart.getChart(document.getElementById('rc-chart-price'))),true,'summary unit changes leave Price untouched');
    await page.click('[data-corr-summary-unit="y"]'); await ready();
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','1Y','3Y','6Y']);
    assert.equal(calls.length,beforeSummaryUnits,'long year windows use the existing data without requesting more');
    await page.click('[data-corr-summary-unit="m"]');
    for(const [index,count] of [2,4,9].entries()) {await page.fill('#rc-corr-summary-count-'+index,String(count));await page.locator('#rc-corr-summary-count-'+index).dispatchEvent('change');}
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','2M','4M','9M']);
    await page.click('[data-corr-summary-unit="d"]');
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','1D','3D','6D'],'each unit has its own defaults');
    await page.click('[data-corr-summary-unit="m"]');
    assert.deepEqual(await windowHeaders(),['Main asset','Asset','2M','4M','9M'],'custom values are retained per unit');
    const beforeInvalidSummary=calls.length;
    await page.fill('#rc-corr-summary-count-0','0');await page.locator('#rc-corr-summary-count-0').dispatchEvent('change');
    assert.equal(await page.locator('#rc-corr-summary-error').isVisible(),true);
    assert.equal(await page.locator('.rc-correlation-table tbody tr').count(),0,'invalid inputs do not leave stale correlation values');
    assert.equal(await page.locator('#rc-corr-summary-count-0').isVisible(),true,'invalid column input remains available for correction');
    assert.equal(calls.length,beforeInvalidSummary,'invalid windows do not fetch prices');
    await page.fill('#rc-corr-summary-count-0','2');await page.locator('#rc-corr-summary-count-0').dispatchEvent('change');
    await page.click('[data-correlation-main="MAGS US Equity"]');
    await page.getByRole('button',{name:'Remove MAGS US Equity',exact:true}).click(); await analyze();
    assert.equal(await page.getAttribute('[data-correlation-main="AAPL US Equity"]','aria-pressed'),'true','removing the main asset selects the first remaining asset');
    assert.deepEqual((await charts())[0].values,independentStarts[0].values,'removing a newer asset does not alter older asset returns');
    await page.selectOption('#rc-summary-period','1y'); await page.selectOption('#rc-correlation-summary-period','2y');
    await page.reload(); await page.waitForFunction(()=>document.getElementById('rc-to').max.length>0);
    assert.equal(await page.inputValue('#rc-summary-period'),'1y'); assert.equal(await page.inputValue('#rc-correlation-summary-period'),'2y','separate history settings survive reload');
    assert.equal(await page.inputValue('#rc-corr-summary-count-0'),'2','custom correlation windows survive reload');
    assert.equal(await page.getAttribute('[data-corr-summary-unit="m"]','aria-pressed'),'true');
    await page.fill('#rc-from','2026-01-01'); await page.fill('#rc-to','2026-10-26');
    await paste(savedTickers.slice(1).join(','));
    await page.selectOption('#rc-axes','separate');
    await analyze();
    await page.getByRole('button',{name:'Save Price chart',exact:true}).click({timeout:3000});
    await page.getByRole('button',{name:'Save first rolling change chart',exact:true}).click();
    await page.getByRole('button',{name:'Save second rolling change chart',exact:true}).click();
    const savedSection = page.getByRole('region',{name:'Saved Charts'});
    const savedCards = savedSection.locator('.rc-saved-chart');
    assert.equal(await savedCards.count(),3);
    assert.equal(await savedCards.first().locator('canvas').count(),2,'saved Price includes Drawdown');
    const savedRows = () => savedCards.evaluateAll(cards=>new Set(cards.map(card=>card.getBoundingClientRect().top)).size);
    assert.equal(await savedRows(),2,'desktop wraps the third chart onto the next row');
    const savedPlotLayout = () => savedSection.evaluate(section=>({
      scrollbars:[...section.querySelectorAll('.rc-chart-body')].some(body=>body.scrollWidth>body.clientWidth),
      separateAxes:[...section.querySelectorAll('.rc-saved-chart')].map(card=>{
        const chart = Chart.getChart(card.querySelector('canvas'));
        return Object.values(chart.scales).filter(axis=>axis.axis==='y' && axis.options.display && axis.width>0 && axis.right<=chart.canvas.closest('.rc-chart-body').clientWidth).length;
      })
    }));
    assert.deepEqual(await savedPlotLayout(),{scrollbars:false,separateAxes:[4,4,4]},'all four axes fit without horizontal scrollbars');
    const savedDateLabels = canvas => canvas.evaluate(node=>Chart.getChart(node).scales.x.ticks.map(tick=>tick.label));
    const wideRangeLabels = await savedDateLabels(savedCards.nth(1).locator('canvas'));
    assert.ok(wideRangeLabels.length<=5 && wideRangeLabels.every(label=>/^[A-Z][a-z]{2} [0-9]{2}$/.test(label)),'saved charts use spaced month-year ticks for long date ranges');
    await page.setViewportSize({width:1000,height:1100});
    assert.equal(await savedRows(),2,'medium screens fit two saved charts per row');
    await page.setViewportSize({width:850,height:1100});
    assert.equal(await savedRows(),3,'small screens stack saved charts');
    await page.setViewportSize({width:1440,height:1100});
    const sameHeights = await savedSection.evaluate(section=>{
      const savedPlots = [...section.querySelectorAll('.rc-chart-body')];
      const mainPlots = ['price','drawdown','first','second'].map(id=>document.querySelector('#rc-chart-'+id).closest('.rc-chart-body'));
      return savedPlots.every((plot,i)=>plot.clientHeight===mainPlots[i].clientHeight);
    });
    assert.equal(sameHeights,true,'saved charts keep their original plot heights');
    assert.equal(await savedSection.getByRole('button',{name:'Refresh',exact:true}).count(),1);
    const getZoomRange = async canvas => canvas.evaluate(element=>{
      const chart = Chart.getChart(element);
      return [chart.scales.x.min,chart.scales.x.max];
    });
    const mainPrice = page.locator('#rc-chart-price');
    const mainDrawdown = page.locator('#rc-chart-drawdown');
    const plotPoint = (canvas,ratio=.5) => canvas.evaluate((element,fraction)=>{
      const {chartArea} = Chart.getChart(element);
      const bounds = element.getBoundingClientRect();
      return {x:bounds.left+chartArea.left+chartArea.width*fraction,y:bounds.top+chartArea.top+chartArea.height/2,width:chartArea.width};
    },ratio);
    const wheelZoom = async (canvas,deltaY,ctrlKey=true) => {
      await canvas.scrollIntoViewIfNeeded();
      const {x,y} = await plotPoint(canvas);
      return canvas.evaluate((element,{x,y,deltaY,ctrlKey})=>element.dispatchEvent(new WheelEvent('wheel',{
        clientX:x,clientY:y,deltaY,ctrlKey,bubbles:true,cancelable:true
      })),{x,y,deltaY,ctrlKey});
    };
    const fullRange = await getZoomRange(mainPrice);
    const beforeZoom = calls.length;
    assert.equal(await wheelZoom(mainPrice,-300,false),true,'plain scrolling is left to the page');
    assert.deepEqual(await getZoomRange(mainPrice),fullRange);
    assert.equal(await wheelZoom(mainPrice,-300),false,'Ctrl-scroll over the plot prevents page zoom');
    const zoomedRange = await getZoomRange(mainPrice);
    assert.ok(zoomedRange[1]-zoomedRange[0]<fullRange[1]-fullRange[0]);
    assert.deepEqual(await getZoomRange(mainDrawdown),zoomedRange,'Price and Drawdown share the zoom range');
    await mainPrice.evaluate(element=>element.scrollIntoView({block:'center'}));
    const pointer = await plotPoint(mainPrice);
    assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.id,pointer),'rc-chart-price','the drag starts on the visible plot');
    await page.mouse.move(pointer.x,pointer.y);
    await page.mouse.down({button:'left'});
    await page.mouse.move(pointer.x-pointer.width/4,pointer.y,{steps:5});
    await page.mouse.up({button:'left'});
    const pannedRange = await getZoomRange(mainPrice);
    assert.ok(pannedRange[0]>zoomedRange[0],'dragging left moves to later dates');
    assert.equal(pannedRange[1]-pannedRange[0],zoomedRange[1]-zoomedRange[0]);
    assert.deepEqual(await getZoomRange(mainDrawdown),pannedRange);
    await wheelZoom(mainPrice,600);
    assert.deepEqual(await getZoomRange(mainPrice),fullRange);
    const savedPrice = savedCards.first().locator('canvas').first();
    await wheelZoom(savedPrice,-300);
    assert.deepEqual(await getZoomRange(savedPrice),zoomedRange);
    assert.deepEqual(await getZoomRange(mainPrice),fullRange,'saved zoom leaves the generated chart in place');
    await wheelZoom(savedPrice,600);
    assert.deepEqual(await getZoomRange(savedPrice),fullRange);
    assert.equal(await page.getByRole('group',{name:'Chart zoom'}).count(),0,'zoom has no buttons');
    assert.equal(calls.length,beforeZoom,'zoom and pan only use plotted prices');
    const savedPriceScale = savedCards.first().getByRole('group',{name:'Price scale'});
    const savedRaw = savedPriceScale.getByRole('button',{name:'Price',exact:true});
    const savedZscore = savedPriceScale.getByRole('button',{name:'Z-score',exact:true});
    const activeMainScale = await page.locator('#rc-results [data-rc-price-scale][aria-pressed=true]').textContent();
    await savedZscore.click({timeout:3000});
    assert.equal(await savedZscore.getAttribute('aria-pressed'),'true');
    await savedRaw.click();
    assert.equal(await savedRaw.getAttribute('aria-pressed'),'true');
    assert.equal(await savedPrice.evaluate(canvas=>{
      const dataset = Chart.getChart(canvas).data.datasets[0];
      return dataset.data[0]===dataset._raw[0];
    }),true,'the saved Price toggle redraws the plotted values');
    assert.equal(await page.locator('#rc-results [data-rc-price-scale][aria-pressed=true]').textContent(),activeMainScale);
    const savedChangeType = savedCards.nth(1).getByRole('group',{name:'Rolling change type'});
    const otherChangeType = savedCards.nth(2).getByRole('group',{name:'Rolling change type'});
    const selectedChange = await otherChangeType.locator('[aria-pressed=true]').textContent();
    const newChange = selectedChange==='Absolute Change' ? '% Change' : 'Absolute Change';
    await savedChangeType.getByRole('button',{name:newChange,exact:true}).click();
    assert.equal(await savedChangeType.locator('[aria-pressed=true]').textContent(),newChange);
    assert.equal(await otherChangeType.locator('[aria-pressed=true]').textContent(),selectedChange,'rolling toggles are independent');
    assert.equal(calls.length,beforeZoom,'saved chart toggles use cached prices');

    const beforeReopen = calls.length;
    await page.reload();
    await savedSection.getByRole('button',{name:'Refresh',exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('.rc-saved-chart canvas').length===4);
    assert.equal(await savedCards.count(),3,'saved charts survive reload');
    assert.equal(await savedRaw.getAttribute('aria-pressed'),'true','saved price scale survives reopening');
    assert.equal(await savedChangeType.locator('[aria-pressed=true]').textContent(),newChange,'saved rolling mode survives reopening');
    assert.equal(calls.length,beforeReopen+1,'opening saves with matching dates uses one cache request');
    assert.equal(calls.at(-1).searchParams.get('cache_only'),'1','reopening charts reads the cache only');
    const savedLastPrice = async () => savedCards.first().locator('canvas').first().evaluate(canvas=>Chart.getChart(canvas)?.data.datasets[0].data.at(-1));
    await page.waitForFunction(()=>Number.isFinite(Chart.getChart(document.querySelector('.rc-saved-chart canvas'))?.data.datasets[0].data.at(-1)));
    const previousPrice = await savedLastPrice();
    savedPriceBump = 25;
    const beforeRefresh = calls.length;
    await savedSection.getByRole('button',{name:'Refresh',exact:true}).click();
    await page.waitForFunction(()=>!document.getElementById('rc-saved-refresh').disabled);
    assert.equal(calls.length,beforeRefresh+1,'one Refresh updates charts with matching dates together');
    assert.equal(calls.at(-1).searchParams.has('cache_only'),false);
    assert.ok(await savedLastPrice()>previousPrice,'Refresh redraws the saved chart with new prices');
    const beforeNarrowing = calls.length;
    await page.fill('#rc-from','2026-03-01'); await page.fill('#rc-to','2026-06-01');
    assert.equal(await savedCards.first().locator('.rc-saved-details').textContent(),'2026-03-01 to 2026-06-01','the picker updates saved charts before Analyze');
    await page.waitForTimeout(450);
    assert.equal(calls.length,beforeNarrowing,'narrowing saved charts uses prices already loaded');
    await page.fill('#rc-from','2025-11-01');
    await page.fill('#rc-from','2025-12-01');
    await page.waitForFunction(()=>Chart.getChart(document.querySelector('.rc-saved-chart canvas'))?.data.labels[0]==='2025-12-01');
    assert.equal(calls.length,beforeNarrowing+1,'only the final expanded range is requested');
    assert.equal(calls.at(-1).searchParams.get('from'),'2025-12-01');
    assert.equal(calls.at(-1).searchParams.get('to'),'2026-06-01');
    await page.waitForFunction(()=>!document.getElementById('rc-saved-refresh').disabled);
    await page.fill('#rc-from','2026-03-01');
    await page.click('#rc-clear'); await add('SPX Index');
    const beforeAnalyzeSaved = calls.length;
    holdSaved = true;
    await analyze();
    assert.equal(await page.locator('#rc-saved-refresh').isDisabled(),true,'Analyze finishes while saved charts are still updating');
    assert.equal(await page.locator('#rc-saved-status').isVisible(),false,'Analyze keeps background refresh quiet when cached saved prices are visible');
    holdSaved = false;
    heldHistory.splice(0).forEach(resolve=>resolve());
    await page.waitForFunction(()=>!document.getElementById('rc-saved-refresh').disabled);
    const analyzedCalls = calls.slice(beforeAnalyzeSaved);
    assert.equal(analyzedCalls.length,2,'Analyze updates both current and saved tickers');
    assert.deepEqual(analyzedCalls.map(call=>call.searchParams.get('tickers')).sort(),[savedTickers.join(','),'SPX Index']);
    assert.ok(analyzedCalls.every(call=>call.searchParams.get('from')==='2026-03-01' && call.searchParams.get('to')==='2026-06-01'),'all charts use the latest Analyze dates');
    assert.ok((await savedCards.locator('.rc-saved-details').allTextContents()).every(label=>label==='2026-03-01 to 2026-06-01'));
    const beforeCombined = calls.length;
    await page.fill('#rc-from','2025-01-02');
    await page.waitForFunction(()=>Chart.getChart(document.querySelector('.rc-saved-chart canvas'))?.data.labels[0]==='2025-01-02');
    await ready();
    assert.equal(calls.length,beforeCombined+1,'one request covers the expanded range for main and saved charts');
    assert.deepEqual(new Set(calls.at(-1).searchParams.get('tickers').split(',')),new Set(['SPX Index',...savedTickers]));
    await page.fill('#rc-from','2026-03-01');
    await savedCards.first().getByRole('button',{name:'Remove',exact:true}).click();
    assert.equal(await savedCards.count(),2);
    await page.reload();
    await page.waitForFunction(()=>document.querySelectorAll('.rc-saved-chart').length===2);
    await page.waitForFunction(()=>Chart.getChart(document.querySelector('.rc-saved-chart canvas'))?.data.labels.at(-1)==='2026-06-01');
    assert.match(await savedCards.first().locator('.rc-saved-details').textContent(),/2026-03-01 to 2026-06-01/);
    assert.deepEqual(unexpected,[]); assert.deepEqual(pageErrors,[]);
    assert.deepEqual([...served].sort(),[...allowed].sort());
    assert.ok(calls.every(url=>!url.searchParams.has('predecessor')));
    assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,'chart.min.js'))).digest('hex'),'d2af8974e95271638772e9e9524db5b9a6f58d6ec2d5d781400447b4a31c681e','v1168 vendored Chart.js and license preserved byte for byte');
    console.log('PASS: pure math incl. predecessor summary; Edge actual-file startup, debounced search, stale guards, catalog fallback, paste, 3 charts, modes, horizons, summary, missing prices, provider failure, cache-first polling, cancel/clear, mobile, local restore, 100+1 batching, saved chart persistence and background refresh; no live API calls.');
  } finally {
    heldHistory.splice(0).forEach(r=>r()); heldCatalog.splice(0).forEach(r=>r());
    if (browser) await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
ui().catch(error=>{console.error(error);process.exitCode=1;});
