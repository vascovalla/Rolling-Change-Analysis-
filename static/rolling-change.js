/* Standalone Rolling Change Analysis. Calendar math extracted from Risk v1168. */
(function (root) {
  'use strict';
  const WINDOWS = { '1w': [0, 7], '1m': [1, 0], '2m': [2, 0], '3m': [3, 0], '6m': [6, 0], '1y': [12, 0], '2y': [24, 0] };
  const DATE_WINDOWS = { ...WINDOWS, '18m': [18, 0] };
  const PERCENTILE_COLORS = { low:[139,0,0], high:[0,100,0] };
  function periodParts(window) {
    if (Object.hasOwn(DATE_WINDOWS, window)) return DATE_WINDOWS[window];
    const match = String(window).match(/^([1-9]\d{0,3})([dwmy])$/);
    if (!match) throw new RangeError('Choose a positive whole-number period.');
    const count = Number(match[1]), unit = match[2];
    if (count * ({d:1,w:7,m:31,y:366}[unit]) > 2000) throw new RangeError('Custom periods must not exceed 2,000 calendar days.');
    return unit === 'm' || unit === 'y' ? [count * (unit === 'y' ? 12 : 1), 0] : [0, count * (unit === 'w' ? 7 : 1)];
  }
  function canonical(text) {
    const aliases = { cmdty: 'Comdty', crncy: 'Curncy', prfd: 'Pfd' };
    const s = String(text || '').trim().replace(/\s+/g, ' ')
      .replace(/ (cmdty|crncy|prfd)$/i, (_, suffix) => ' ' + aliases[suffix.toLowerCase()]);
    if (!/^[a-z0-9][a-z0-9 .\/&-]{0,55} (equity|index|comdty|curncy|corp|govt|pfd|m-mkt|mtge|muni)$/i.test(s)) return null;
    const p = s.split(' '), suffix = p.pop().toLowerCase();
    return p.join(' ').toUpperCase() + ' ' + (suffix === 'm-mkt' ? 'M-Mkt' : suffix[0].toUpperCase() + suffix.slice(1));
  }
  function isoDate(value) {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? date : null;
  }
  function shifted(iso, window) {
    const d = isoDate(iso), [months, days] = periodParts(window);
    if (months) {
      const day = d.getUTCDate();
      d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - months);
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, end));
    } else d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  }
  function normalize(payload) {
    const rows = new Map();
    (payload.dates || []).forEach((date, i) => {
      const value = (payload.last || payload.values || [])[i];
      if (isoDate(date) && typeof value === 'number' && Number.isFinite(value)) rows.set(date, value);
    });
    return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
  }
  // Fill dates absent from a series; explicit nulls still mean undefined calculations.
  function forwardFill(labels, values) {
    const observations = [...values].sort(([a], [b]) => a.localeCompare(b));
    let last = null, next = 0;
    return labels.map(date => {
      while (next < observations.length && observations[next][0] <= date) {
        last = observations[next++][1];
      }
      return last;
    });
  }
  function rolling(rows, window, mode) {
    // Walk actual observations, never forward-fill the current close across holidays.
    let previous = -1;
    return rows.map((row, i) => {
      const target = shifted(row.date, window);
      while (previous + 1 < i && rows[previous + 1].date <= target) previous++;
      if (previous < 0) return null;
      const base = rows[previous].value;
      if (mode === 'pct' && base === 0) return null;
      const change = mode === 'pct' ? (row.value / base - 1) * 100 : row.value - base;
      return Number.isFinite(change) ? change : null;
    });
  }
  function percentile(value, sample) {
    const valid = sample.filter(v => typeof v === 'number' && Number.isFinite(v));
    if (value == null || !Number.isFinite(value) || valid.length < 2) return null;
    const less = valid.filter(v => v < value).length, equal = valid.filter(v => v === value).length;
    // Average ranks for ties; minimum 0, maximum 100, constant samples 50.
    return 100 * (less + (equal - 1) / 2) / (valid.length - 1);
  }
  function summary(rows, from, to, mode) {
    const visible = rows.map((r, i) => ({ ...r, i })).filter(r => r.date >= from && r.date <= to);
    const last = visible.at(-1);
    return { date: last?.date || null, periods: ['1m', '3m', '6m', '1y'].map(window => {
      const values = rolling(rows, window, mode);
      const sample = visible.map(r => values[r.i]).filter(v => v !== null);
      const latest = last ? values[last.i] : null;
      return { label: window === '1y' ? '12M' : window.toUpperCase(), latest, percentile: percentile(latest, sample), count: sample.length };
    }) };
  }
  function percentileColor(rank) {
    if (rank === null || !Number.isFinite(rank)) return '';
    const value = Math.max(0, Math.min(100, rank));
    const channels = value <= 50 ? PERCENTILE_COLORS.low : PERCENTILE_COLORS.high;
    const opacity = (Math.abs(value - 50) / 50).toFixed(3);
    return `rgba(${channels.join(', ')}, ${opacity})`;
  }
  function percentileTextColor(rank) {
    if (rank === null || !Number.isFinite(rank)) return '';
    const value = Math.max(0, Math.min(100, rank)), opacity = Math.abs(value - 50) / 50;
    const channels = value <= 50 ? PERCENTILE_COLORS.low : PERCENTILE_COLORS.high;
    const linear = channels.map(channel => {
      const s = (channel * opacity + 255 * (1 - opacity)) / 255;
      return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
    });
    const luminance = .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    return luminance < .179 ? '#ffffff' : '#000000';
  }
  function priceOverlay(prices, scale, from, to) {
    const entries = Object.entries(prices);
    const visible = entries.map(([ticker, rows]) => [ticker, rows.filter(r => r.date >= from && r.date <= to)]);
    const series = Object.fromEntries(visible.map(([ticker, rows]) => [ticker, rows.map(r => ({ ...r, raw: r.value }))]));
    if (scale === 'raw') return { series, anchorDates: {}, warning: '' };
    if (scale === 'zscore') {
      for (const [ticker, rows] of entries) {
        series[ticker] = rows.map((row, i) => {
          let value = null;
          if (i >= 59) {
            const window = rows.slice(i - 59, i + 1).map(r => r.value);
            const origin = window[0], meanOffset = window.reduce((sum, x) => sum + (x - origin), 0) / 60;
            const variance = window.reduce((sum, x) => sum + ((x - origin) - meanOffset) ** 2, 0) / 60;
            if (variance > 0) value = ((row.value - origin) - meanOffset) / Math.sqrt(variance);
          }
          return { date: row.date, raw: row.value, value: Number.isFinite(value) ? value : null };
        }).filter(r => r.date >= from && r.date <= to);
      }
      return { series, anchorDates: {}, warning: '' };
    }

    const anchorDates = {}, missingBase = [];
    for (const [ticker, rows] of visible) {
      const baseline = rows.find(row => Number.isFinite(row.value) && row.value > 0);
      anchorDates[ticker] = baseline?.date || null;
      if (rows.length && !baseline) missingBase.push(ticker);
      series[ticker] = rows.map(row => {
        const value = baseline && row.date >= baseline.date ? (row.value / baseline.value - 1) * 100 : null;
        return {date:row.date,raw:row.value,value:Number.isFinite(value) ? value : null};
      });
    }
    return {series,anchorDates,warning:missingBase.length ? 'No positive starting price for '+missingBase.join(', ')+'.' : ''};
  }

  function sharedCloses(left, right) {
    const other = new Map(right.map(row => [row.date, row.value]));
    return left.filter(row => Number.isFinite(row.value) && Number.isFinite(other.get(row.date)))
      .map(row => ({date:row.date, x:row.value, y:other.get(row.date)}));
  }
  function pairedReturns(closes, days) {
    return closes.map(({date, x, y}, index) => {
      const base = closes[index-days];
      if (!base || base.x === 0 || base.y === 0) return {date, pair:null};
      const a = x/base.x-1, b = y/base.y-1;
      return {date, pair:Number.isFinite(a) && Number.isFinite(b) ? [a,b] : null};
    });
  }
  function rollingCorrelation(left, right, period) {
    if (!Number.isInteger(period) || period < 2 || period > 2000) throw new RangeError('Correlation needs 2–2,000 shared trading days.');
    return rollingPearson(pairedReturns(sharedCloses(left,right),1),period);
  }
  function rollingPearson(rows, period) {
    const returns = [];
    let x0, y0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, valid = 0;
    function accumulate(pair, sign) {
      if (!pair) return;
      const [x, y] = pair;
      sx += sign*x; sy += sign*y; sxx += sign*x*x; syy += sign*y*y; sxy += sign*x*y; valid += sign;
    }
    return rows.map(({date, pair:raw}, i) => {
      let pair = null;
      if (raw) {
        const [x,y] = raw;
        if (x0 === undefined) { x0 = x; y0 = y; }
        pair = [x-x0, y-y0];
      }
      returns.push(pair); accumulate(pair, 1);
      if (i >= period) accumulate(returns[i-period], -1);
      let value = null;
      if (valid === period) {
        const vx = sxx - sx*sx/period, vy = syy - sy*sy/period;
        // Price division and subtraction can introduce a few ulps of noise even
        // for exactly constant returns. Include that absolute precision floor.
        const precisionFloor = origin => period * (Number.EPSILON * Math.max(1, Math.abs(origin)) * 8) ** 2;
        if (vx > Math.max(precisionFloor(x0), Number.EPSILON * sxx * 8) && vy > Math.max(precisionFloor(y0), Number.EPSILON * syy * 8)) {
          const correlation = (sxy - sx*sy/period) / Math.sqrt(vx*vy);
          if (Number.isFinite(correlation)) value = Math.max(-1, Math.min(1, correlation));
        }
      }
      return {date, value};
    });
  }
  function correlationPairs(tickers, main) {
    const primary=tickers.includes(main) ? main : tickers[0];
    return tickers.filter(ticker=>ticker!==primary).map(ticker=>({left:primary,right:ticker}));
  }
  const CORRELATION_UNITS = {d:1,w:5,m:21,y:252};
  function correlationWindowSpecs(unit, counts) {
    if (!Object.hasOwn(CORRELATION_UNITS,unit) || !Array.isArray(counts) || counts.length!==3) throw new RangeError('Choose three valid correlation windows.');
    const maximum=Math.floor(2000/CORRELATION_UNITS[unit]);
    if (counts.some(count=>!Number.isInteger(count) || count<1 || count>maximum)) throw new RangeError('Enter whole numbers from 1 to '+maximum+'.');
    return counts.map(count=>({label:count+unit.toUpperCase(),days:count*CORRELATION_UNITS[unit]}));
  }
  function correlationSummary(left, right, from, to, windows = [21,63,126]) {
    const closes = sharedCloses(left,right).filter(row => row.date <= to);
    return windows.map(days => {
      if (!Number.isInteger(days) || days<1 || days>2000) throw new RangeError('Choose 1–2,000 shared trading days.');
      const paired = pairedReturns(closes,days).filter(row => row.pair);
      const observations = paired.filter(row => row.date >= from).length;
      // Rank like-for-like correlations using the current sample's pair count.
      const rows = observations < 2 ? [] : rollingPearson(paired,observations).filter(row => row.date >= from);
      const last = rows.at(-1), sample = rows.filter(row => row.value !== null);
      const latest = last?.value ?? null;
      // Treat floating-point noise as ties rather than ranking identical correlations.
      const ranked = value => value === null ? null : Number(value.toFixed(12));
      return { days, observations, date:last?.date || null, latest,
        percentile:percentile(ranked(latest), sample.map(row => ranked(row.value))), count:sample.length,
        sampleFrom:sample[0]?.date || null, sampleTo:sample.at(-1)?.date || null };
    });
  }
  function summaryRangeFor(loaded, period) {
    return {from:[loaded.from,shifted(loaded.to,period)].sort().at(-1),to:loaded.to};
  }
  function drawdown(rows, from, to) {
    let peak = 0;
    return rows.filter(row=>row.date>=from && row.date<=to).map(row=>{
      if (!Number.isFinite(row.value)) return {date:row.date,value:null};
      peak = Math.max(peak,row.value);
      return {date:row.date,value:peak>0 ? (row.value/peak-1)*100 : null};
    });
  }
  // Export pure calculations for deterministic tests without a browser or live feed.
  if (typeof module !== 'undefined' && module.exports) module.exports = { canonical, shifted, normalize, rolling, percentile, summary, priceOverlay, rollingCorrelation, percentileColor, forwardFill, correlationSummary, drawdown, summaryRangeFor, correlationWindowSpecs, correlationPairs };
  if (!root.document) return;
  const $ = id => document.getElementById('rc-' + id);
  let selected = [], history = {}, charts = [], initialized = false, matches = [], active = -1, generation = 0, controller, range = '5y', loadedRange = null, reusableRange = null, activeHistoryRange = null, restoredDates = null;
  let corrSummaryUnit='m', corrSummaryCounts={d:[1,3,6],w:[1,3,6],m:[1,3,6],y:[1,3,6]}, corrSummaryInvalid=false;
  const colors = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#b07aa1', '#76b7b2', '#edc949', '#af7aa1'];
  const text = (tag, content, cls) => { const e = document.createElement(tag); e.textContent = content; if (cls) e.className = cls; return e; };
  const chartViews = new WeakMap();
  function applyChartZoom(chart, view) {
    const axis = chart.config.options.scales.x;
    if (view) {
      [axis.min,axis.max] = view;
    } else {
      delete axis.min;
      delete axis.max;
    }
  }
  const chartZoom = {
    id:'rcChartZoom',
    beforeInit(chart) {
      const zoom = chartViews.get(chart.canvas);
      if (!zoom) return;
      const labels = chart.data.labels;
      if (chart.canvas === zoom.primary) {
        const domain = labels[0] + '|' + labels.at(-1);
        if (domain !== zoom.domain || zoom.view?.some(date=>!labels.includes(date))) zoom.view = null;
        zoom.domain = domain;
      }
      applyChartZoom(chart,zoom.view);
    }
  };
  function installChartZoom(primary, companion) {
    const zoom = {primary,companion,domain:null,view:null};
    for (const canvas of [primary,companion].filter(Boolean)) {
      chartViews.set(canvas,zoom);
      installChartGestures(canvas,zoom);
    }
  }
  function chartPointer(chart, event) {
    const area = chart.chartArea;
    const rect = chart.canvas.getBoundingClientRect();
    if (!area.width || !rect.width || !rect.height) return null;
    const x = (event.clientX-rect.left)*chart.width/rect.width;
    const y = (event.clientY-rect.top)*chart.height/rect.height;
    if (x<area.left || x>area.right || y<area.top || y>area.bottom) return null;
    return {fraction:(x-area.left)/area.width, width:area.width*rect.width/chart.width};
  }
  function installChartGestures(canvas, zoom) {
    let drag, suppressClick = false;
    canvas.addEventListener('wheel',event=>{
      if (!event.ctrlKey || !event.deltaY) return;
      const chart = Chart.getChart(canvas);
      if (!chart?.chartArea || chart.data.labels.length<3) return;
      const pointer = chartPointer(chart,event);
      if (!pointer) return;
      event.preventDefault();
      const {min,max} = chart.scales.x;
      const visible = max-min+1;
      const delta = event.deltaY * (event.deltaMode===1 ? 16 : event.deltaMode===2 ? 300 : 1);
      const scaled = visible * 2 ** (delta/300);
      const count = Math.max(2,Math.min(chart.data.labels.length,delta>0 ? Math.ceil(scaled) : Math.floor(scaled)));
      const start = Math.round(min+pointer.fraction*(visible-count));
      setChartView(zoom,start,count);
    },{passive:false});
    canvas.addEventListener('pointerdown',event=>{
      suppressClick = false;
      if (event.pointerType!=='mouse' || event.button!==0 || !zoom.view) return;
      const chart = Chart.getChart(canvas);
      const pointer = chart?.chartArea && chartPointer(chart,event);
      if (!pointer) return;
      const {min,max} = chart.scales.x;
      drag = {chart,id:event.pointerId,x:event.clientX,width:pointer.width,min,count:max-min+1};
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove',event=>{
      if (!drag || event.pointerId!==drag.id || Chart.getChart(canvas)!==drag.chart) return;
      const distance = drag.x-event.clientX;
      if (!suppressClick && Math.abs(distance)<4) return;
      suppressClick = true;
      canvas.classList.add('rc-chart-dragging');
      setChartView(zoom,drag.min+Math.round(distance*(drag.count-1)/drag.width),drag.count);
    });
    const stopDrag = event=>{
      if (event.pointerId!==drag?.id) return;
      drag = null;
      canvas.classList.remove('rc-chart-dragging');
    };
    for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,stopDrag);
    canvas.addEventListener('click',event=>{
      if (!suppressClick) return;
      suppressClick = false;
      // A drag can end over the legend. Only a click should toggle a series.
      event.stopImmediatePropagation();
    },true);
  }
  function setChartView(zoom, start, count) {
    const chart = Chart.getChart(zoom.primary);
    if (!chart) return;
    const labels = chart.data.labels;
    start = Math.max(0,Math.min(start,labels.length-count));
    const end = start+count-1;
    if (start===chart.scales.x.min && end===chart.scales.x.max) return;
    zoom.view = count===labels.length ? null : [labels[start],labels[end]];
    for (const plot of [chart,zoom.companion && Chart.getChart(zoom.companion)]) {
      if (!plot) continue;
      applyChartZoom(plot,zoom.view);
      plot.update('none');
    }
  }
  const zeroBaseline = { id: 'rcZeroBaseline', afterDraw(chart) {
    const axis = Object.values(chart.scales).find(s => s.axis === 'y' && s.options.display);
    if (!axis) return;
    const y = axis.getPixelForValue(0), {ctx, chartArea} = chart;
    ctx.save(); ctx.beginPath(); ctx.strokeStyle = '#808080'; ctx.lineWidth = 2;
    ctx.lineCap = 'round'; ctx.setLineDash([1, 5]);
    ctx.moveTo(chartArea.left, y); ctx.lineTo(chartArea.right, y); ctx.stroke(); ctx.restore();
  }};
  const horizontalAxisNames = {id:'rcHorizontalAxisNames',afterDraw(chart) {
    const rail=chart.scales.xNames;
    if (!rail) return;
    const ctx=chart.ctx; ctx.save(); ctx.font='10px Arial'; ctx.textAlign='center'; ctx.textBaseline='middle';
    for (const axis of Object.values(chart.scales)) {
      if (axis.axis!=='y' || !axis.options.display || !axis.options.title.text) continue;
      ctx.fillStyle=axis.options.ticks.color;
      ctx.fillText(axis.options.title.text,(axis.left+axis.right)/2,(rail.top+rail.bottom)/2,Math.max(1,axis.width-4));
    }
    ctx.restore();
  }};
  function axisNameWidth(ticker) {
    const ctx=$('chart-price').getContext('2d'); ctx.save(); ctx.font='10px Arial';
    const width=Math.max(85,ctx.measureText(ticker).width+18); ctx.restore(); return width;
  }
  function updatePriceNote() {
    const chart=Chart.getChart($('chart-price'));
    const missing=chart ? chart.data.datasets.filter(dataset=>!dataset.data.some(Number.isFinite)).map(dataset=>dataset.label) : [];
    $('price-note').textContent=[$('price-note').dataset.warning || '', missing.length ?
      'No chart values for '+missing.join(', ')+'. '+($('run').disabled ? 'Loading prices…' : 'Select Analyze to retry, or choose a wider date range.') : ''].filter(Boolean).join(' ');
  }
  const SETTINGS_KEY = 'jcap.rolling-analysis.settings.v1';
  let pickerRange, rangeUpdateTimer;
  let priceScaleChoice = null, changeMode = 'pct';
  const priceScale = () => priceScaleChoice || (selected.length > 1 ? 'pct' : 'raw');
  function syncChartControls() {
    document.querySelectorAll('[data-rc-change-mode]').forEach(button => {
      const active = button.dataset.rcChangeMode === changeMode;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-rc-price-scale]').forEach(b => {
      const active = b.dataset.rcPriceScale === priceScale();
      b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active));
    });
  }
  let knownCatalog = new Map(), searchGeneration = 0, searchController, searchTimer;
  let hiddenPairs = new Set(), mainAsset = null;
  function mainCorrelationAsset() {
    if(!selected.includes(mainAsset)) mainAsset=selected[0] || null;
    return mainAsset;
  }
  function paintMainAssetButtons() {
    const container=$('correlation-main'); container.replaceChildren(); container.hidden=!selected.length;
    const main=mainCorrelationAsset();
    if(!selected.length) return;
    container.append(text('span','Main asset','rc-control-label'));
    selected.forEach(ticker=>{
      const button=text('button',ticker,'rc-button'); button.type='button';
      button.dataset.correlationMain=ticker; button.setAttribute('aria-label','Use '+ticker+' as main asset');
      button.classList.toggle('active',ticker===main); button.setAttribute('aria-pressed',String(ticker===main));
      button.onclick=()=>{
        mainAsset=ticker;
        container.querySelectorAll('button').forEach(item=>{const active=item.dataset.correlationMain===ticker;item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active));});
        save(); redrawCorrelation();
        if(loadedRange) {const sample=summaryRangeFor(loadedRange,$('correlation-summary-period').value);drawCorrelationSummary(sample.from,sample.to);}
      };
      container.append(button);
    });
  }
  function redrawCorrelation() {
    if (!Object.keys(history).length) return;
    try { correlationPeriod(); }
    catch (error) { $('correlation-note').textContent = error.message; return; }
    const previous = Chart.getChart($('chart-correlation'));
    if (previous) { previous.destroy(); charts = charts.filter(chart=>chart!==previous); }
    const labels = Chart.getChart($('chart-price'))?.data.labels || [];
    const style = getComputedStyle(document.documentElement);
    drawCorrelation(labels, style.getPropertyValue('--muted').trim(), style.getPropertyValue('--border').trim());
    updateSaveButtons();
    updateTitles();
  }
  function periodValue(id) {
    const value = $(id).value === 'custom' ? $(id+'-count').value + $(id+'-unit').value : $(id).value;
    periodParts(value);
    return value;
  }
  function correlationPeriod() {
    const value = Number($('correlation-period').value === 'custom' ? $('correlation-count').value : $('correlation-period').value);
    if (!Number.isInteger(value) || value < 2 || value > 500) throw new RangeError('Choose 2–500 shared trading days for correlation.');
    return value;
  }
  function validSettings(includeSummary = true) {
    try { periodValue('first'); periodValue('second'); correlationPeriod(); if(includeSummary && corrSummaryInvalid) throw new RangeError('Choose valid correlation summary windows.'); return true; }
    catch (error) { $('status').textContent = error.message; return false; }
  }
  function syncCustomControls() {
    ['first','second'].forEach(id => { $(id+'-custom').hidden = $(id).value !== 'custom'; });
    $('correlation-custom').hidden = $('correlation-period').value !== 'custom';
  }
  function save() {
    mainCorrelationAsset();
    const customPeriods = Object.fromEntries(['first','second'].map(id => [id,{count:$(id+'-count').value,unit:$(id+'-unit').value}]));
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ selected, mainAsset, range, summaryPeriod:$('summary-period').value, correlationSummaryPeriod:$('correlation-summary-period').value, corrSummaryUnit, corrSummaryCounts, from: $('from').value, to: $('to').value, first: $('first').value, second: $('second').value, customPeriods, correlationPeriod:$('correlation-period').value, correlationCount:$('correlation-count').value, hiddenPairs:[...hiddenPairs], mode: changeMode, axes: $('axes').value, priceScale: priceScaleChoice })); } catch (_) {}
  }
  function setPriceLoading(loading) {
    $('run').disabled = loading;
    $('cancel').hidden = !loading;
    $('loading').hidden = !loading;
    $('results').setAttribute('aria-busy', String(loading));
    if (loading) {
      $('loading').classList.remove('rc-loading-background');
      $('loading').removeAttribute('title');
      $('loading-label').textContent = 'Requesting prices…';
    }
  }
  function showPriceUpdateProgress(pending) {
    const from = $('from').value, to = $('to').value;
    const missing = pending.filter(ticker =>
      !(history[ticker] || []).some(row => row.date >= from && row.date <= to));
    const background = missing.length === 0;
    $('loading').classList.toggle('rc-loading-background', background);
    const label = background ? 'Checking price history…' : 'Loading prices…';
    if ($('loading-label').textContent !== label) $('loading-label').textContent = label;
    $('loading').title = missing.length ? 'Waiting for '+missing.join(', ') : 'Available prices are displayed.';
    $('results').setAttribute('aria-busy', String(!background));
  }
  function invalidate() {
    generation++; if (controller) controller.abort();
    $('summary-tables').replaceChildren();
    clearCorrelationTables(); $('correlation-summary').removeAttribute('title');
    $('summary-period').title = ''; $('correlation-summary-period').title = ''; $('run').title = '';
    $('price-note').textContent = ''; $('price-note').dataset.warning = '';
    history = {}; loadedRange = null; reusableRange = null; activeHistoryRange = null; destroy(); updateSaveButtons(); $('results').classList.add('rc-results-empty'); updateTitles(); setPriceLoading(false);
    $('status').textContent = selected.length ? 'Ready. Select Analyze to use saved prices and fill missing dates.' : 'Select tickers to view rolling change analysis';
  }
  function renderSuggestions(q, items, allowDirect = false) {
    matches = items.filter(o => !selected.includes(o.ticker));
    const full = canonical(q) || (/^[a-z0-9][a-z0-9.\/-]* [a-z]{2}$/i.test(q) ? canonical(q + ' Equity') : null);
    if (allowDirect && !matches.length && full && !selected.includes(full)) matches.unshift({ ticker: full, name: 'Load Bloomberg history' });
    matches = matches.slice(0, 30); active = -1;
    const list = $('suggestions'); list.replaceChildren();
    matches.forEach((item, i) => {
      const b = text('button', ''); b.type = 'button'; b.id = 'rc-option-' + i;
      b.append(text('span', item.name, 'rc-option-name'));
      if (item.name !== item.ticker) b.append(text('span', item.ticker, 'rc-option-ticker'));
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', 'false');
      b.onmousedown = e => e.preventDefault(); b.onclick = () => add(item.ticker); list.append(b);
    });
    const open = q.length >= 2 && matches.length > 0;
    list.hidden = !open; $('search').setAttribute('aria-expanded', String(open)); $('search').removeAttribute('aria-activedescendant');
  }
  function suggest() {
    clearTimeout(searchTimer); if (searchController) searchController.abort();
    const mine = ++searchGeneration;
    const q = $('search').value.trim().toLowerCase().replace(/\s+/g, ' ');
    if (q.length < 2) { matches = []; $('suggestions').replaceChildren(); closeSuggestions(); return; }
    const cached = () => [...knownCatalog.values()].filter(o => (o.ticker + ' ' + o.name).toLowerCase().includes(q));
    renderSuggestions(q, cached());
    searchTimer = setTimeout(async () => {
      searchController = new AbortController();
      const signal = searchController.signal;
      const isCurrent = () => mine === searchGeneration && document.activeElement === $('search');
      const request = async (params) => {
        const response = await fetch('/api/instruments?' + new URLSearchParams(params), {credentials:'same-origin', signal});
        if (!response.ok) throw new Error('Catalog unavailable');
        return response.json();
      };
      const instruments = body => (Array.isArray(body.items) ? body.items : [])
        .map(item => ({ticker:canonical(item.ticker),name:String(item.name || item.ticker)}))
        .filter(item => item.ticker);
      let body;
      try {
        body = await request({q,quick:'true'});
      } catch (_) {
        if (isCurrent()) renderSuggestions(q, cached(), true);
        return;
      }
      if (!isCurrent()) return;
      const items = instruments(body);
      items.forEach(item => knownCatalog.set(item.ticker,item));
      renderSuggestions(q, items, true);
      if (!body.enrich) return;
      try {
        const details = await request({q});
        if (!isCurrent() || details.warning) return;
        const names = new Map(instruments(details).map(item => [item.ticker,item.name]));
        matches.forEach((item,index) => {
          const name = names.get(item.ticker);
          if (!name) return;
          item.name = name;
          const option = document.getElementById('rc-option-'+index);
          if (option) {
            option.querySelector('.rc-option-name').textContent = name;
            if (name !== item.ticker && !option.querySelector('.rc-option-ticker')) {
              option.append(text('span',item.ticker,'rc-option-ticker'));
            }
          }
        });
      } catch (_) {
        // The initial suggestions can still be selected if the optional names fail.
      }
    }, 200);
  }
  function closeSuggestions() {
    active = -1;
    ++searchGeneration; clearTimeout(searchTimer); if (searchController) searchController.abort();
    $('suggestions').hidden = true; $('search').setAttribute('aria-expanded', 'false'); $('search').removeAttribute('aria-activedescendant');
  }
  function add(ticker) {
    if (!selected.includes(ticker)) { selected.push(ticker); invalidate(); save(); paintChips(); }
    $('search').value = ''; closeSuggestions(); $('search').focus();
  }
  function paintChips() {
    syncChartControls(); paintMainAssetButtons();
    $('help').hidden = !selected.length;
    $('status').classList.toggle('rc-empty', !selected.length);
    if (!selected.length) $('status').textContent = 'Select tickers to view rolling change analysis';
    $('tickers').replaceChildren();
    selected.forEach(ticker => {
      const b = text('button', ticker + ' ×', 'rc-chip'); b.type = 'button'; b.setAttribute('aria-label', 'Remove ' + ticker);
      b.onclick = () => { selected = selected.filter(t => t !== ticker); invalidate(); save(); paintChips(); };
      $('tickers').append(b);
    });
  }
  function updateTitles() {
    const unitNames = {d:'day',w:'week',m:'month',y:'year'};
    ['first', 'second'].forEach(id => {
      const count = Number($(id+'-count').value), unit = unitNames[$(id+'-unit').value];
      const label = $(id).value === 'custom' ? count+' '+unit+(count===1?'':'s') : $(id).selectedOptions[0].textContent.toLowerCase();
      $('title-' + id).textContent = 'Rolling ' + label + ' change';
    });
    const correlationWindow = $('correlation-period').value === 'custom' ? $('correlation-count').value + ' days' : $('correlation-period').selectedOptions[0].textContent;
    $('title-correlation').textContent = 'Rolling correlation · ' + correlationWindow;
  }
  function destroy() { charts.forEach(c => c.destroy()); charts = []; }
  function pricesInRange(ticker) {
    const from = $('from').value, to = $('to').value;
    return (history[ticker] || []).filter(row => row.date >= from && row.date <= to);
  }
  function drawSummary(from, to, mode) {
    const container = $('summary-tables'); container.replaceChildren();
    for (const ticker of selected) {
      const result = summary(pricesInRange(ticker), from, to, mode);
      const card = text('section', '', 'rc-summary-card');
      card.append(text('h4', ticker));
      card.title = result.date ? 'As of ' + result.date : 'No prices in selected range';
      const table = document.createElement('table'); table.className = 'rc-summary-table';
      table.setAttribute('aria-label', ticker + ' rolling price change summary');
      const head = table.createTHead().insertRow();
      ['ROLL', mode === 'pct' ? 'LATEST (%)' : 'LATEST', 'PCTL'].forEach(label => { const th = text('th', label); th.scope = 'col'; head.append(th); });
      const body = table.createTBody();
      for (const period of result.periods) {
        const tr = body.insertRow(); const th = text('th', period.label); th.scope = 'row'; tr.append(th);
        const latest = period.latest;
        const value = latest === null ? '—' : (latest > 0 ? '+' : '') + latest.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: mode === 'pct' ? 1 : 4 }) + (mode === 'pct' ? '%' : '');
        const td = text('td', value); if (latest === null) td.title = 'Insufficient history or a zero percentage base at the latest close.'; tr.append(td);
        const rank = text('td', period.percentile === null ? '—' : String(Math.round(period.percentile)));
        rank.title = period.count + ' valid observations from '+from+' to '+to+'. Percentile uses average ranks for ties; at least two observations are required.';
        rank.style.backgroundColor = percentileColor(period.percentile);
        rank.style.color = percentileTextColor(period.percentile);
        tr.append(rank);
      }
      card.append(table); container.append(card);
    }
  }
  function clearCorrelationTables() {
    $('correlation-tables').querySelectorAll('tbody').forEach(body=>body.replaceChildren());
  }
  function drawCorrelationSummary(from, to) {
    const container = $('correlation-tables'); clearCorrelationTables(); $('correlation-summary').removeAttribute('title');
    if(corrSummaryInvalid) return;
    const specs=correlationWindowSpecs(corrSummaryUnit,corrSummaryCounts[corrSummaryUnit]);
    const pairs=correlationPairs(selected,mainCorrelationAsset()).map(pair=>({...pair,
      periods:correlationSummary(pricesInRange(pair.left),pricesInRange(pair.right),from,to,specs.map(window=>window.days))}));
    if (!pairs.length) return;
    for (const ranked of [false,true]) {
      const table=container.querySelectorAll('table')[ranked?1:0];
      if(ranked) table.querySelectorAll('[data-corr-period-label]').forEach((cell,index)=>{cell.textContent=specs[index].label;});
      const body=table.tBodies[0];
      for (const pair of pairs) {
        const row=body.insertRow();
        row.append(text('td',pair.left),text('td',pair.right));
        for (const period of pair.periods) {
          const value = ranked ? period.percentile : period.latest;
          const cell=text('td',value===null ? '—' : ranked ? String(Math.round(value)) : value.toFixed(2));
          cell.title = 'As of '+(period.date || '—')+'; '+period.days+'-trading-day returns; '+period.observations+' paired returns in the current sample. '+
            (period.count ? 'Percentile history: '+period.sampleFrom+' to '+period.sampleTo+'; '+period.count+' valid daily correlations.' : 'Insufficient shared history or constant returns.')+
            ' Percentiles use average ranks for ties; at least two readings are required.';
          if (ranked) { cell.style.backgroundColor=percentileColor(value); cell.style.color=percentileTextColor(value); }
          row.append(cell);
        }
      }
    }
    const dates=pairs.map(pair=>pair.periods[0].date).filter(Boolean).sort();
    const samples=pairs.flatMap(pair=>pair.periods).filter(period=>period.count);
    const sampleDates=samples.flatMap(period=>[period.sampleFrom,period.sampleTo]).sort();
    const dateLabel=dates.length ? (dates[0]===dates.at(-1) ? dates[0] : dates[0]+' to '+dates.at(-1)) : '—';
    const historyLabel=sampleDates.length ? sampleDates[0]+' to '+sampleDates.at(-1) : 'No valid readings';
    $('correlation-summary').title='As of '+dateLabel+'. Percentile history: '+historyLabel+'. Summary range: '+from+' to '+to+'.';
  }
  function updateSummaryColumnLabels() {
    const specs=correlationWindowSpecs(corrSummaryUnit,corrSummaryCounts[corrSummaryUnit]);
    document.querySelectorAll('.rc-corr-window-unit').forEach(label=>{label.textContent=corrSummaryUnit.toUpperCase();});
    $('correlation-tables').querySelectorAll('[data-corr-period-label]').forEach((cell,index)=>{cell.textContent=specs[index].label;});
  }
  function syncSummaryWindowControls() {
    document.querySelectorAll('[data-corr-summary-unit]').forEach(button=>{
      const active=button.dataset.corrSummaryUnit===corrSummaryUnit;
      button.classList.toggle('active',active); button.setAttribute('aria-pressed',String(active));
    });
    corrSummaryCounts[corrSummaryUnit].forEach((count,index)=>{
      const input=$('corr-summary-count-'+index); input.value=count; input.max=Math.floor(2000/CORRELATION_UNITS[corrSummaryUnit]); input.setAttribute('aria-invalid','false');
    });
    updateSummaryColumnLabels();
    corrSummaryInvalid=false; $('corr-summary-error').hidden=true;
  }
  function updateSummaryWindows() {
    const counts=[0,1,2].map(index=>Number($('corr-summary-count-'+index).value));
    try { correlationWindowSpecs(corrSummaryUnit,counts); }
    catch(error) {
      corrSummaryInvalid=true; [0,1,2].forEach(index=>{const input=$('corr-summary-count-'+index);input.setAttribute('aria-invalid',String(!input.validity.valid || !input.value));}); $('corr-summary-error').textContent=error.message; $('corr-summary-error').hidden=false;
      clearCorrelationTables(); $('correlation-summary').removeAttribute('title'); return;
    }
    corrSummaryCounts[corrSummaryUnit]=counts; [0,1,2].forEach(index=>$('corr-summary-count-'+index).setAttribute('aria-invalid','false')); corrSummaryInvalid=false; $('corr-summary-error').hidden=true;
    updateSummaryColumnLabels(); save(); drawSummaries();
  }
  function drawSummaries() {
    if (!loadedRange) return;
    const rollingSample=summaryRangeFor(loadedRange,$('summary-period').value);
    const correlationSample=summaryRangeFor(loadedRange,$('correlation-summary-period').value);
    for(const [id,sample] of [['summary-period',rollingSample],['correlation-summary-period',correlationSample]]) {
      const dates=Object.values(history).flatMap(rows=>rows.filter(row=>row.date>=sample.from && row.date<=sample.to).map(row=>row.date)).sort();
      $(id).title='Sample: '+sample.from+' to '+sample.to+(dates.length ? ' · Available closes: '+dates[0]+' to '+dates.at(-1) : ' · No prices available');
    }
    drawSummary(rollingSample.from,rollingSample.to,changeMode);
    drawCorrelationSummary(correlationSample.from,correlationSample.to);
  }
  const monthYear = new Intl.DateTimeFormat('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'});
  const dayMonth = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
  const dayMonthYear = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'2-digit',timeZone:'UTC'});
  function dateAxisTicks(color, compact) {
    const ticks = {color,maxTicksLimit:compact ? 5 : 7,maxRotation:0};
    if (!compact) return ticks;
    return {...ticks,autoSkipPadding:16,callback(value) {
      const first = this.getLabelForValue(this.min);
      const last = this.getLabelForValue(this.max);
      const date = Date.parse(this.getLabelForValue(value));
      if (!Number.isFinite(date)) return '';
      const span = Date.parse(last)-Date.parse(first);
      const format = span>120*86400000 ? monthYear : first.slice(0,4)===last.slice(0,4) ? dayMonth : dayMonthYear;
      return format.format(date);
    }};
  }
  function renderDrawdown(canvas, priceCanvas, labels, selected, prices, from, to, muted, grid, compact = false) {
    canvas.parentElement.style.minWidth=priceCanvas.parentElement.style.minWidth;
    const datasets = selected.map((ticker,index)=>({label:ticker,
      data:forwardFill(labels,new Map(drawdown(prices[ticker] || [],from,to).map(row=>[row.date,row.value]))),
      borderColor:colors[index%colors.length],borderDash:index<colors.length?[]:[6,3+Math.floor(index/colors.length)],
      borderWidth:1.7,pointRadius:0,pointHitRadius:7,spanGaps:false}));
    return new Chart(canvas,{type:'line',data:{labels,datasets},plugins:[chartZoom,zeroBaseline],options:{
      responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:{display:false},tooltip:{callbacks:{label:context=>context.dataset.label+': '+Number(context.parsed.y).toFixed(2)+'%'}}},
      scales:{x:{ticks:{...dateAxisTicks(muted,compact),align:compact ? 'center' : 'inner',padding:0},grid:{display:false}},y:{position:'right',max:0,afterFit:axis=>{const price=Chart.getChart(priceCanvas);if(price) axis.width=Math.max(axis.width,price.width-price.chartArea.right);},title:{display:false},ticks:{color:muted,callback:value=>value+'%'},grid:{color:context=>context.tick?.value===0?'transparent':grid}}}
    }});
  }
  function renderAssetChart(canvas, labels, {selected, prices, overlay, panel, window, scale, separate, mode, muted, grid, drawdownCanvas, compact = false}) {
    const plot = canvas.parentElement;
    plot.style.minWidth = separate && !compact ? (480 + selected.reduce((sum,ticker)=>sum+axisNameWidth(ticker),0)) + 'px' : '0';
    plot.parentElement.scrollLeft = 0;
    const datasets = selected.map((ticker, i) => {
      const rows = panel ? prices[ticker] : overlay.series[ticker];
      const values = panel ? rolling(rows, window, mode) : rows.map(r => r.value);
      const map = new Map(rows.map((r, j) => [r.date, values[j]]));
      const raw = new Map(rows.map(r => [r.date, panel ? r.value : r.raw]));
      return { label: ticker, yAxisID: separate && i ? 'y' + i : 'y', _raw: forwardFill(labels, raw), data: forwardFill(labels, map), borderColor: colors[i % colors.length], borderDash: i < colors.length ? [] : [6, 3 + Math.floor(i / colors.length)], borderWidth: 1.7, pointRadius: 0, pointHitRadius: 7, spanGaps: false };
    });
    const suffix = panel ? (mode === 'pct' ? '%' : '') : (scale === 'pct' ? '%' : scale === 'zscore' ? ' SD' : '');
    const showZeroBaseline = suffix === '%' || suffix === ' SD';
    const hasValues = datasets.map(dataset=>dataset.data.some(Number.isFinite));
    const yAxes = {};
    const axisCount = separate ? selected.length : 1;
    for (let i = 0; i < axisCount; i++) {
      const key = i ? 'y' + i : 'y';
      const color = separate ? colors[i % colors.length] : muted;
      const ticker = separate || selected.length===1 ? selected[i] : '';
      yAxes[key] = { type: 'linear', position: 'right',
        display: separate ? hasValues[i] : hasValues.some(Boolean),
        title: { display: false, text: compact ? ticker.split(' ',1)[0] : ticker },
        afterFit: compact ? undefined : axis=>{ if (!axis.options.display) return; axis.ctx.save(); axis.ctx.font='10px Arial'; axis.width=Math.max(axis.width,axis.ctx.measureText(axis.options.title.text).width+12); axis.ctx.restore(); },
        ticks: { color, maxTicksLimit: 6, padding: compact ? 3 : 6, font: { size: compact ? 10 : 11 }, callback: v => Number(v).toLocaleString(undefined, { maximumFractionDigits: 2, notation: Math.abs(v) >= (compact ? 1000 : 10000) ? 'compact' : 'standard' }) + suffix },
        grid: {
          color: context => showZeroBaseline && context.tick?.value === 0 ? 'transparent' : grid,
          lineWidth: 1,
          drawOnChartArea: i === (separate ? hasValues.findIndex(Boolean) : 0) } };
      if (showZeroBaseline) {
        // Symmetric bounds put zero at the same pixel on independent scales.
        let peak = 0;
        for (const dataset of datasets) {
          if (dataset.yAxisID !== key) continue;
          for (const value of dataset.data) {
            if (Number.isFinite(value)) peak = Math.max(peak, Math.abs(value));
          }
        }
        const power = peak > 0 ? 10 ** Math.floor(Math.log10(peak)) : 1;
        const bound = [1, 2, 5, 10].find(n => n * power >= peak) * power;
        yAxes[key].min = -bound;
        yAxes[key].max = bound;
        yAxes[key].ticks.stepSize = bound / 2;
        yAxes[key].ticks.autoSkip = false;
      }
    }

    return new Chart(canvas, { type: 'line', data: { labels, datasets },
      plugins: showZeroBaseline ? [chartZoom,horizontalAxisNames,zeroBaseline] : [chartZoom,horizontalAxisNames], options: {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { onClick: (_event, item, legend) => {
        const chart = legend.chart;
        const index = item.datasetIndex;
        chart.setDatasetVisibility(index, !chart.isDatasetVisible(index));
        const visible = chart.data.datasets.map((_, i) => i).filter(i => chart.isDatasetVisible(i) && chart.data.datasets[i].data.some(Number.isFinite));
        if (separate) {
          chart.data.datasets.forEach((dataset, i) => {
            const axis = chart.options.scales[dataset.yAxisID];
            axis.display = chart.isDatasetVisible(i) && dataset.data.some(Number.isFinite);
            axis.grid.drawOnChartArea = i === visible[0];
          });
          if (!compact) plot.style.minWidth = (480 + visible.reduce((sum,index)=>sum+axisNameWidth(selected[index]),0)) + 'px';
        } else { chart.options.scales.y.display = visible.some(i=>chart.data.datasets[i].data.some(Number.isFinite)); }
        chart.resize(); chart.update('none');
        if (drawdownCanvas) {
          const dd=Chart.getChart(drawdownCanvas);
          if (dd) { dd.setDatasetVisibility(index,chart.isDatasetVisible(index)); drawdownCanvas.parentElement.style.minWidth=plot.style.minWidth; dd.resize(); dd.update('none'); }
        }
      }, labels: { color: muted, usePointStyle: true, pointStyle: 'line', boxWidth: 22, padding: 18, font: { size: 11 } } }, tooltip: { callbacks: {
        label: ctx => {
          const plotted = ctx.dataset.label + ': ' + Number(ctx.parsed.y).toLocaleString(undefined, { maximumFractionDigits: 4 }) + suffix;
          return plotted;
        },
        afterLabel:ctx=>panel===0 && scale==='pct' && overlay.anchorDates[ctx.dataset.label] ? 'From '+overlay.anchorDates[ctx.dataset.label] : ''
      } } },
      scales: { x: { ticks: { ...dateAxisTicks(muted,compact),display:panel!==0 }, grid: { display: false } }, xNames:{axis:'x',position:'top',grid:{display:false,drawTicks:false},border:{display:false},ticks:{display:false},title:{display:true,text:' ',font:{size:10},padding:8}}, ...yAxes }
    } });
  }
  function draw() {
    if (!validSettings(false)) return;
    destroy();
    $('results').classList.remove('rc-results-empty');
    const today = new Date().toISOString().slice(0, 10);
    const from = $('from').value || shifted(today, '5y'), to = $('to').value || today, mode = changeMode;
    const windows = [periodValue('first'), periodValue('second')];
    const scale = priceScale();
    const separate = $('axes').value === 'separate' && selected.length > 1;
    const overlay = priceOverlay(Object.fromEntries(selected.map(t => [t, pricesInRange(t)])), scale, from, to);
    syncChartControls();
    $('price-note').dataset.warning = overlay.warning || '';
    updateTitles();
    const labels = [...new Set(Object.values(history).flatMap(rows => rows.filter(r => r.date >= from && r.date <= to).map(r => r.date)))].sort();
    const muted = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
    const grid = getComputedStyle(document.documentElement).getPropertyValue('--border').trim();
    $('axes-note').textContent = '';
    const prices = Object.fromEntries(selected.map(t => [t, pricesInRange(t)]));
    ['price', 'first', 'second'].forEach((id, panel) => {
      charts.push(renderAssetChart($('chart-'+id), labels, {
        selected, prices, overlay, panel, window:windows[panel-1], scale, separate, mode, muted, grid,
        drawdownCanvas:panel===0 ? $('chart-drawdown') : null
      }));
    });
    drawCorrelation(labels, muted, grid);
    drawSummaries();
    charts.push(renderDrawdown($('chart-drawdown'),$('chart-price'),labels,selected,prices,from,to,muted,grid));
    updateSaveButtons();
    updatePriceNote();
  }
  function renderCorrelation(canvas, labels, {selected, prices, mainAsset, period, hiddenPairs, muted, grid, onVisibilityChange, compact = false}) {
    const datasets = [];
    for (const {left,right} of correlationPairs(selected,mainAsset)) {
      const key=JSON.stringify([left,right].sort());
      const values=new Map(rollingCorrelation(prices[left],prices[right],period).map(row=>[row.date,row.value]));
      const data=forwardFill(labels,values), index=datasets.length;
      datasets.push({label:left+' / '+right,_pairKey:key,data,hidden:hiddenPairs.has(key),borderColor:colors[index%colors.length],borderDash:index<colors.length?[]:[6,3+Math.floor(index/colors.length)],borderWidth:1.7,pointRadius:0,pointHitRadius:7,spanGaps:false});
    }
    return new Chart(canvas, {type:'line', data:{labels,datasets}, plugins:[chartZoom,zeroBaseline], options:{
      responsive:true, maintainAspectRatio:false, animation:false, interaction:{mode:'index',intersect:false},
      plugins:{legend:{onClick:(_event,item,legend)=>{
        const chart=legend.chart, index=item.datasetIndex, key=chart.data.datasets[index]._pairKey;
        chart.setDatasetVisibility(index,!chart.isDatasetVisible(index));
        if (chart.isDatasetVisible(index)) hiddenPairs.delete(key); else hiddenPairs.add(key);
        onVisibilityChange(); chart.update('none');
      }, labels:{color:muted,usePointStyle:true,pointStyle:'line',boxWidth:22,padding:18,font:{size:11}}},
      tooltip:{callbacks:{label:context=>context.dataset.label+': '+Number(context.parsed.y).toFixed(3)}}},
      scales:{x:{ticks:dateAxisTicks(muted,compact),grid:{display:false}},y:{position:'right',min:-1,max:1,title:{display:true,text:'Correlation',color:muted},ticks:{color:muted,stepSize:.5},grid:{color:context=>context.tick?.value===0?'transparent':grid}}}
    }});
  }
  function drawCorrelation(labels, muted, grid) {
    const prices = Object.fromEntries(selected.map(t => [t, pricesInRange(t)]));
    const chart = renderCorrelation($('chart-correlation'), labels, {
      selected, prices, mainAsset:mainCorrelationAsset(), period:correlationPeriod(), hiddenPairs,
      muted, grid, onVisibilityChange:save
    });
    const hasValues = chart.data.datasets.some(dataset=>dataset.data.some(Number.isFinite));
    $('correlation-note').textContent = selected.length >= 2 && !hasValues ? 'Not enough shared prices for correlation in this date range.' : '';
    charts.push(chart);
  }
  const SAVED_CHARTS_KEY = 'jcap.rolling.savedCharts.v1';
  const chartNames = {
    price:'Price chart', first:'first rolling change chart',
    second:'second rolling change chart', correlation:'rolling correlation chart'
  };
  const savedCharts = new Map();
  let restoringSavedCharts, savedRefresh, activeSavedLoad;

  function persistSavedCharts() {
    localStorage.setItem(SAVED_CHARTS_KEY, JSON.stringify([...savedCharts.values()].map(card=>card.settings)));
  }
  function savedStatus(message) {
    const status = $('saved-status');
    status.textContent = message;
    status.hidden = !message;
  }
  function updateSaveButtons() {
    for (const id of Object.keys(chartNames)) {
      const chart = Chart.getChart($('chart-'+id));
      $('save-'+id).hidden = !chart?.data.datasets.some(dataset=>dataset.data.some(Number.isFinite));
    }
  }
  function savedChartToggles(entry) {
    const {settings,note} = entry;
    if (settings.kind === 'correlation') return null;
    const isPrice = settings.kind === 'price';
    const key = isPrice ? 'scale' : 'mode';
    const datasetKey = isPrice ? 'rcPriceScale' : 'rcChangeMode';
    const original = $('chart-'+(isPrice ? 'price' : 'first')).closest('.rc-chart-card');
    const controls = original.querySelector('.rc-scale-controls').cloneNode(true);
    const options = [...controls.querySelectorAll('button')].map(button=>{
      const value = button.dataset[datasetKey];
      delete button.dataset[datasetKey];
      return {button,value};
    });
    const sync = () => {
      for (const {button,value} of options) {
        const active = settings[key]===value;
        button.classList.toggle('active',active);
        button.setAttribute('aria-pressed',String(active));
      }
    };
    for (const {button,value} of options) {
      button.onclick = () => {
        const previous = settings[key];
        if (previous===value) return;
        settings[key] = value;
        try { persistSavedCharts(); }
        catch (_) {
          settings[key] = previous;
          note.textContent = 'Could not save this chart setting.';
          return;
        }
        sync();
        renderSavedChart(entry);
      };
    }
    sync();
    return controls;
  }
  function mountSavedChart(settings) {
    const card = text('article','','rc-chart-card rc-saved-chart');
    const header = text('div','','rc-price-header');
    const title = text('h3',settings.title);
    const remove = text('button','Remove','rc-button');
    remove.type = 'button';
    remove.onclick = () => {
      savedCharts.delete(settings.id);
      try { persistSavedCharts(); }
      catch (_) {
        savedCharts.set(settings.id, entry);
        entry.note.textContent = 'Could not remove this saved chart.';
        return;
      }
      entry.plots.forEach(plot=>plot.destroy());
      card.remove();
      $('saved').hidden = !savedCharts.size;
      if (!savedCharts.size) document.querySelector('#rc-results button:not([hidden])')?.focus();
    };
    const actions = text('div','','rc-saved-actions');
    header.append(title,actions);
    const details = text('p','','rc-saved-details');
    const note = text('p','','rc-hint');
    card.append(header,details,note);
    const canvas = appendSavedCanvas(card,settings.title);
    let drawdownCanvas;
    if (settings.kind === 'price') {
      const subchart = text('section','','rc-price-drawdown');
      subchart.append(text('h4','Drawdown'));
      drawdownCanvas = appendSavedCanvas(subchart,'Drawdown',' rc-drawdown-body');
      card.append(subchart);
    }
    installChartZoom(canvas,drawdownCanvas);
    const entry = {settings,card,details,note,canvas,drawdownCanvas,plots:[],prices:{},coverage:{}};
    const controls = savedChartToggles(entry);
    if (controls) actions.append(controls);
    actions.append(remove);
    savedCharts.set(settings.id,entry);
    $('saved-list').append(card);
    $('saved').hidden = false;
    describeSavedChart(entry);
    return entry;
  }
  function appendSavedCanvas(parent, label, extra = '') {
    const body = text('div','','rc-chart-body'+extra);
    const plot = text('div','','rc-chart-plot');
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',label);
    plot.append(canvas); body.append(plot); parent.append(body);
    return canvas;
  }
  function describeSavedChart({settings,details}) {
    const {from,to} = settings;
    details.textContent = from+' to '+to;
  }
  function renderSavedChart(entry) {
    const {settings,canvas,drawdownCanvas,note} = entry;
    const {kind,selected,from,to,scale,mode,separate,window} = settings;
    const style = getComputedStyle(document.documentElement);
    const muted = style.getPropertyValue('--muted').trim(), grid = style.getPropertyValue('--border').trim();
    const prices = Object.fromEntries(selected.map(ticker=>[ticker,(entry.prices[ticker] || []).filter(row=>row.date>=from && row.date<=to)]));
    const labels = [...new Set(Object.values(prices).flatMap(rows=>rows.map(row=>row.date)))].sort();
    entry.plots.forEach(plot=>plot.destroy());
    if (kind === 'correlation') {
      const hiddenPairs = new Set(settings.hiddenPairs);
      entry.plots = [renderCorrelation(canvas,labels,{
        selected,prices,mainAsset:settings.mainAsset,period:settings.period,hiddenPairs,muted,grid,compact:true,
        onVisibilityChange:()=>{
          settings.hiddenPairs = [...hiddenPairs];
          try { persistSavedCharts(); }
          catch (_) { savedStatus('Could not save chart settings in this browser.'); }
        }
      })];
    } else {
      const panel = kind === 'price' ? 0 : 1;
      const overlay = panel ? null : priceOverlay(prices,scale,from,to);
      entry.plots = [renderAssetChart(canvas,labels,{selected,prices,overlay,panel,window,scale,separate,mode,muted,grid,drawdownCanvas,compact:true})];
      if (drawdownCanvas) entry.plots.push(renderDrawdown(drawdownCanvas,canvas,labels,selected,prices,from,to,muted,grid,true));
    }
    note.textContent = entry.plots[0].data.datasets.some(dataset=>dataset.data.some(Number.isFinite))
      ? '' : 'No chart values for this date range.';
    describeSavedChart(entry);
  }
  function saveChart(kind) {
    const title = kind === 'price' ? 'Price' : $('title-'+kind).textContent;
    const bounds = pickerRange;
    const settings = {
      id:crypto.randomUUID(), kind, title, selected:selected.slice(), ...bounds,
      ...(kind === 'correlation' ? {
        mainAsset:mainCorrelationAsset(), period:correlationPeriod(), hiddenPairs:[...hiddenPairs]
      } : {
        separate:$('axes').value==='separate' && selected.length>1,
        ...(kind==='price' ? {scale:priceScale()} : {window:periodValue(kind),mode:changeMode})
      })
    };
    const entry = mountSavedChart(settings);
    try { persistSavedCharts(); }
    catch (_) {
      savedCharts.delete(settings.id);
      entry.card.remove();
      $('saved').hidden = !savedCharts.size;
      $('status').textContent = 'Could not save this chart in the browser.';
      return;
    }
    for (const ticker of selected) {
      const rows = history[ticker] || [];
      entry.prices[ticker] = rows;
      entry.coverage[ticker] = reusableRange || (rows.length ? {from:rows[0].date,to:rows.at(-1).date} : null);
    }
    renderSavedChart(entry);
    savedStatus('Chart saved.');
  }
  function setSavedRange(bounds) {
    pickerRange = bounds;
    if (savedRefresh && !coversChartRange(savedRefresh.bounds,bounds.from,bounds.to)) savedRefresh.controller.abort();
    for (const entry of savedCharts.values()) {
      const {settings} = entry;
      if (settings.from===bounds.from && settings.to===bounds.to) continue;
      Object.assign(settings,bounds);
      if (entry.plots.length) renderSavedChart(entry);
      else describeSavedChart(entry);
    }
  }
  function savedTickersFor(bounds, onlyMissing) {
    const needed = [...savedCharts.values()].flatMap(({settings,coverage})=>
      settings.selected.filter(ticker=>!onlyMissing || !coversChartRange(coverage[ticker],bounds.from,bounds.to)));
    return [...new Set(needed)];
  }
  function savedLoadCovers(load, bounds, tickers) {
    return load && !load.controller.signal.aborted && coversChartRange(load.bounds,bounds.from,bounds.to) &&
      tickers.every(ticker=>load.tickers.includes(ticker));
  }
  function historyErrors(errors = []) {
    return errors.filter(message=>!/^Price gaps remain for |^Some dates have no returned prices for /.test(message));
  }
  function applySavedPrices(incoming, bounds, result, cacheOnly = false) {
    const checked = !cacheOnly && result.status!=='refreshing' && !historyErrors(result.errors).length;
    for (const entry of savedCharts.values()) {
      let changed = false;
      for (const ticker of entry.settings.selected) {
        if (!Object.hasOwn(incoming,ticker)) continue;
        const prices = incoming[ticker];
        const rows = mergePrices(entry.prices[ticker],prices);
        if (JSON.stringify(entry.prices[ticker])!==JSON.stringify(rows)) {
          entry.prices[ticker] = rows;
          changed = true;
        }
        const coverage = checked ? bounds : prices.length ? {from:prices[0].date,to:prices.at(-1).date} : null;
        if (coverage) entry.coverage[ticker] = mergeCoveredRange(entry.coverage[ticker],coverage);
      }
      if (changed || !entry.plots.length) renderSavedChart(entry);
    }
  }
  async function updateSavedCharts({cacheOnly = false, bounds, tickers, signal}) {
    let hadError = false;
    for (let offset=0; offset<tickers.length; offset+=100) {
      const batch = tickers.slice(offset,offset+100);
      try {
        for await (const result of priceUpdates(batch,bounds,{cacheOnly,signal})) {
          if (signal?.aborted) return false;
          applySavedPrices(normalizedPrices(batch,result),bounds,result,cacheOnly);
          hadError ||= historyErrors(result.errors).length>0;
        }
      } catch (_) {
        if (signal?.aborted) return false;
        hadError = true;
      }
    }
    return hadError;
  }
  async function refreshSavedCharts({background = false, onlyMissing = false} = {}) {
    if (!savedCharts.size) return;
    const bounds = pickerRange;
    let tickers = savedTickersFor(bounds,onlyMissing);
    if (!tickers.length || savedLoadCovers(savedRefresh,bounds,tickers) || savedLoadCovers(activeSavedLoad,bounds,tickers)) return;
    savedRefresh?.controller.abort();
    const refresh = {bounds,tickers,controller:new AbortController()};
    savedRefresh = refresh;
    const {signal} = refresh.controller;
    $('saved-refresh').disabled = true;
    savedStatus(background ? '' : 'Refreshing saved charts…');
    try {
      await restoringSavedCharts;
      if (signal.aborted) return;
      tickers = savedTickersFor(bounds,onlyMissing);
      refresh.tickers = tickers;
      const hadError = await updateSavedCharts({bounds,tickers,signal});
      if (!signal.aborted) savedStatus(hadError ? 'Some saved charts could not refresh. Available prices are still shown.' : '');
    } finally {
      if (savedRefresh === refresh) {
        savedRefresh = null;
        $('saved-refresh').disabled = false;
      }
    }
  }
  function initSavedCharts() {
    const buttons = {
      price:$('chart-price').closest('.rc-chart-card').querySelector('.rc-chart-controls'),
      first:$('chart-first').closest('.rc-chart-card').querySelector('.rc-chart-controls'),
      second:$('chart-second').closest('.rc-chart-card').querySelector('.rc-price-header'),
      correlation:$('chart-correlation').closest('.rc-chart-card').querySelector('.rc-correlation-controls')
    };
    for (const [kind,container] of Object.entries(buttons)) {
      const button = text('button','Save','rc-button');
      button.type = 'button'; button.id = 'rc-save-'+kind; button.hidden = true;
      button.setAttribute('aria-label','Save '+chartNames[kind]);
      button.onclick = ()=>saveChart(kind);
      container.append(button);
    }
    $('saved-refresh').onclick = () => refreshSavedCharts();
    try {
      const stored = JSON.parse(localStorage.getItem(SAVED_CHARTS_KEY) || '[]');
      for (const settings of stored) {
        if (Object.hasOwn(chartNames,settings.kind) && Array.isArray(settings.selected)
            && isoDate(settings.from) && isoDate(settings.to)) mountSavedChart({...settings,...pickerRange});
      }
    } catch (_) {}
    restoringSavedCharts = updateSavedCharts({cacheOnly:true,bounds:pickerRange,tickers:savedTickersFor(pickerRange,false)}).then(hadError=>{
      if (hadError && !savedRefresh) savedStatus('Could not load saved prices. Select Refresh to try again.');
    });
  }
  function linkPlotScroll(first, second) {
    const left = first.parentElement.parentElement, right = second.parentElement.parentElement;
    left.onscroll = ()=>{ if (left.scrollLeft!==right.scrollLeft) right.scrollLeft=left.scrollLeft; };
    right.onscroll = ()=>{ if (right.scrollLeft!==left.scrollLeft) left.scrollLeft=right.scrollLeft; };
  }
  function coversChartRange(bounds, from, to) {
    return bounds && bounds.from <= from && to <= bounds.to;
  }
  function mergeCoveredRange(previous, bounds) {
    if (!previous || previous.from>bounds.to || bounds.from>previous.to) return bounds;
    return {
      from:previous.from<bounds.from ? previous.from : bounds.from,
      to:previous.to>bounds.to ? previous.to : bounds.to
    };
  }
  function normalizedPrices(tickers, result) {
    return Object.fromEntries(tickers.map(ticker=>[ticker,normalize(result.data[ticker] || {})]));
  }
  function mainNeedsRange({from,to}) {
    return loadedRange && !coversChartRange(reusableRange,from,to) && !coversChartRange(activeHistoryRange,from,to);
  }
  function dateRangeChanged(value) {
    const bounds = {from:value.from,to:value.to};
    range = value.preset;
    setSavedRange(bounds);
    save();
    clearTimeout(rangeUpdateTimer);
    if (!savedCharts.size && mainNeedsRange(bounds)) {
      void analyze();
      return;
    }
    if (loadedRange) {
      loadedRange = bounds;
      draw();
    }
    if (!savedCharts.size) return;
    rangeUpdateTimer = setTimeout(()=>{
      if ($('from').value!==bounds.from || $('to').value!==bounds.to) return;
      if (mainNeedsRange(bounds) && validSettings()) void analyze({includeSaved:true});
      else void refreshSavedCharts({background:true,onlyMissing:true});
    },300);
  }
  function resolveRange(preset) {
    const to = new Date().toISOString().slice(0,10);
    if (preset==='ytd') return {from:to.slice(0,4)+'-01-01',to};
    if (preset==='10y') return {from:shifted(shifted(to,'5y'),'5y'),to};
    return {from:shifted(to,preset),to};
  }
  function mergePrices(cached, incoming) {
    const combined = new Map((cached || []).map(row=>[row.date,row]));
    for (const row of incoming) combined.set(row.date,row);
    return [...combined.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  async function* priceUpdates(tickers, {from, to}, {signal, cacheOnly = false} = {}) {
    const params = new URLSearchParams({tickers:tickers.join(','), from, to, range:'1'});
    if (cacheOnly) params.set('cache_only', '1');
    const started = Date.now();
    while (true) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(60000);
      const response = await fetch('/api/history?' + params, {
        credentials:'same-origin', signal:signal ? AbortSignal.any([signal,timeout]) : timeout
      });
      if (!response.ok) throw new Error('History request failed (' + response.status + ')');
      const body = await response.json();
      if (!body.ok || !body.data) throw new Error(body.error || 'Saved prices unavailable');
      yield body;
      if (cacheOnly || body.status !== 'refreshing') return;
      if (!body.job || Date.now() - started > 600000) throw new Error('Price update is still running; please try again shortly.');
      params.set('job', body.job);
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 1500);
        signal?.addEventListener('abort', abort, {once:true});
        if (signal?.aborted) abort();
      });
    }
  }
  async function analyze({applySavedRange = false, includeSaved = false} = {}) {
    if (!validSettings()) return;
    const today = new Date().toISOString().slice(0, 10);
    const emptyDates = !$('from').value && !$('to').value;
    const from = emptyDates ? shifted(today, '5y') : $('from').value;
    const to = emptyDates ? today : $('to').value;
    if (!selected.length) { $('status').textContent = 'Add at least one ticker.'; return; }
    if (!isoDate(from) || !isoDate(to) || from > to || to > today) { $('status').textContent = 'Choose a valid date range ending today or earlier.'; return; }
    const requestedRange = {from,to};
    if (+isoDate(to)-+isoDate(from)>4000*86400000) {
      $('status').textContent = 'Choose a range of 4,000 calendar days or less.';
      return;
    }
    // Keep the displayed cached charts while the server fills gaps.
    generation++; if (controller) controller.abort();
    const mine = generation; controller = new AbortController(); const signal = controller.signal;
    loadedRange = requestedRange; activeHistoryRange = requestedRange;
    let answeredBatches = 0;
    const wanted = new Set(selected), failures = [];
    const missingSaved = includeSaved ? savedTickersFor(requestedRange,true) : [];
    const savedTickers = new Set(missingSaved.filter(ticker=>!savedLoadCovers(savedRefresh,requestedRange,[ticker])));
    const requestedTickers = [...new Set([...wanted,...savedTickers])];
    activeSavedLoad = savedTickers.size ? {bounds:requestedRange,tickers:[...savedTickers],controller} : null;
    setPriceLoading(true);
    $('status').textContent = '';
    if (applySavedRange) {
      clearTimeout(rangeUpdateTimer);
      setSavedRange(requestedRange);
    }
    save();
    if (applySavedRange) void refreshSavedCharts({background:true});
    if (Object.values(history).some(rows => rows.length)) draw();
    try {
      // One Analyze action; bounded requests and provider-side batches avoid
      // URL limits and an unbounded burst of Bloomberg requests.
      for (let i = 0; i < requestedTickers.length; i += 100) {
        const batch = requestedTickers.slice(i, i + 100);
        try {
          for await (const body of priceUpdates(batch, requestedRange, {signal})) {
            if (mine !== generation) return;
            const incoming = normalizedPrices(batch,body);
            const savedBatch = batch.filter(ticker=>savedTickers.has(ticker));
            if (savedBatch.length) applySavedPrices(Object.fromEntries(savedBatch.map(ticker=>[ticker,incoming[ticker]])),requestedRange,body);
            let changed = false;
            batch.filter(ticker=>wanted.has(ticker)).forEach(ticker => {
              const rows = mergePrices(history[ticker],incoming[ticker]);
              if (JSON.stringify(rows) !== JSON.stringify(history[ticker])) { history[ticker] = rows; changed = true; }
            });
            if (changed || !charts.length) draw();
            const refreshing = body.status === 'refreshing';
            showPriceUpdateProgress(requestedTickers.slice(refreshing ? i : i + batch.length).filter(ticker=>wanted.has(ticker)));
            if (!refreshing) {
              answeredBatches++; failures.push(...(body.errors || [])); break;
            }
          }
        } catch (e) {
          if (mine !== generation || e.name === 'AbortError') return;
          const message = e.name === 'TimeoutError' ? 'Price request timed out.' : e.message;
          failures.push(batch.join(', ') + ': ' + message);
          showPriceUpdateProgress(requestedTickers.slice(i + batch.length).filter(ticker=>wanted.has(ticker)));
        }
      }
      if (mine !== generation) return;
      draw();
      const viewFrom = $('from').value, viewTo = $('to').value;
      const missing = [...wanted].filter(t => !(history[t] || []).some(r => r.date >= viewFrom && r.date <= viewTo));
      const short = [...wanted].filter(t => {
        const rows = pricesInRange(t);
        return rows.some(r => r.date >= viewFrom && r.date <= viewTo) && [periodValue('first'), periodValue('second')].some(w => {
          const values = rolling(rows, w, changeMode);
          return !rows.some((r, i) => r.date >= viewFrom && r.date <= viewTo && values[i] !== null);
        });
      });
      const errors = historyErrors(failures);
      if (!errors.length && answeredBatches === Math.ceil(requestedTickers.length / 100)) {
        reusableRange = mergeCoveredRange(reusableRange,requestedRange);
      }
      $('run').title = failures.join('\n');
      $('status').textContent = [
        missing.length ? 'No prices: '+missing.join(', ')+'.' : '',
        short.length ? 'Insufficient rolling history: '+short.join(', ')+'.' : '',
        ...errors
      ].filter(Boolean).join(' ');
    } finally { if (mine === generation) { activeHistoryRange = null; activeSavedLoad = null; setPriceLoading(false); updatePriceNote(); } }
  }
  root.rcInit = function () {
    if (initialized) { charts.forEach(c => c.resize()); return; } initialized = true;
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (saved) {
        mainAsset=canonical(saved.mainAsset);
        if(Object.hasOwn(CORRELATION_UNITS,saved.corrSummaryUnit)) corrSummaryUnit=saved.corrSummaryUnit;
        for(const unit of Object.keys(CORRELATION_UNITS)) {
          try {correlationWindowSpecs(unit,saved.corrSummaryCounts?.[unit]); corrSummaryCounts[unit]=saved.corrSummaryCounts[unit].slice();} catch(_) {}
        }
        if (['1y','2y','5y'].includes(saved.summaryPeriod)) $('summary-period').value = saved.summaryPeriod;
        const correlationHistory=saved.correlationSummaryPeriod || saved.summaryPeriod;
        if (['1y','2y','5y'].includes(correlationHistory)) $('correlation-summary-period').value=correlationHistory;
        if (['ytd','1m','3m','6m','1y','2y','3y','5y','10y'].includes(saved.range)) range = saved.range;
        if (saved.range === 'custom' && isoDate(saved.from) && isoDate(saved.to) && saved.from <= saved.to) {
          range='custom'; restoredDates={from:saved.from,to:saved.to};
        }
        selected = [...new Set((Array.isArray(saved.selected) ? saved.selected : []).map(canonical).filter(Boolean))];
        ['first','second'].forEach(id => {
          if (Object.hasOwn(WINDOWS, saved[id])) $(id).value = saved[id];
          const custom = saved.customPeriods?.[id];
          if (custom && ['d','w','m','y'].includes(custom.unit)) {
            try {
              periodParts(custom.count + custom.unit);
              $(id+'-count').value = custom.count; $(id+'-unit').value = custom.unit;
              if (saved[id] === 'custom') $(id).value = 'custom';
            } catch (_) {}
          }
        });
        if (Number.isInteger(Number(saved.correlationCount)) && Number(saved.correlationCount)>=2 && Number(saved.correlationCount)<=500) $('correlation-count').value = saved.correlationCount;
        if ([...$('correlation-period').options].some(option=>option.value===saved.correlationPeriod)) $('correlation-period').value = saved.correlationPeriod;
        else if (['20','60','120'].includes(saved.correlationPeriod)) {
          $('correlation-period').value = 'custom'; $('correlation-count').value = saved.correlationPeriod;
        }
        if (Array.isArray(saved.hiddenPairs)) hiddenPairs = new Set(saved.hiddenPairs.filter(key=>typeof key==='string'));
        if (['pct', 'abs'].includes(saved.mode)) changeMode = saved.mode;
        if (['same','separate'].includes(saved.axes)) $('axes').value = saved.axes;
        if (['raw','pct','zscore'].includes(saved.priceScale)) priceScaleChoice = saved.priceScale;
        else if (saved.priceScale === 'rebase') priceScaleChoice = 'pct';
      }
    } catch (_) {}
    pickerRange = restoredDates || resolveRange(range);
    new root.JcapDateRangePicker($('date-picker'), {prefix:'rc',maxDate:new Date().toISOString().slice(0,10),minDate:resolveRange('10y').from,resolveRange,
      initial:{preset:range,...pickerRange},onChange:dateRangeChanged
    });
    syncCustomControls(); paintChips(); updateTitles();
    ['summary-period','correlation-summary-period'].forEach(id=>{$(id).onchange=()=>{save();drawSummaries();};});
    syncSummaryWindowControls();
    document.querySelectorAll('[data-corr-summary-unit]').forEach(button=>{button.onclick=()=>{
      corrSummaryUnit=button.dataset.corrSummaryUnit; syncSummaryWindowControls(); updateSummaryWindows();
    };});
    [0,1,2].forEach(index=>{$('corr-summary-count-'+index).onchange=updateSummaryWindows;});
    $('search').onpaste = e => {
      const raw = e.clipboardData.getData('text');
      if (!/[,;\n\t]/.test(raw)) return;
      e.preventDefault();
      const entries = raw.split(/[,;\n\t]+/).map(x => x.trim()).filter(Boolean);
      const tickers = entries.map(canonical);
      if (tickers.some(t => !t)) {
        $('status').textContent = 'Use full Bloomberg tickers for a list, separated by commas or new lines. Nothing added.'; return;
      }
      selected = [...new Set(selected.concat(tickers))];
      invalidate(); save(); paintChips(); $('search').value = ''; closeSuggestions();
    };
    $('search').oninput = suggest; $('search').onfocus = suggest; $('search').onblur = closeSuggestions;
    $('search').onkeydown = e => {
      if (e.key === 'Escape') { closeSuggestions(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if ($('suggestions').hidden) suggest();
        if (!matches.length) return;
        active = Math.max(0, Math.min(matches.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        [...$('suggestions').children].forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
        $('search').setAttribute('aria-activedescendant', 'rc-option-' + active);
        $('suggestions').children[active].scrollIntoView({ block: 'nearest' });
      }
      if (e.key === 'Enter') {
        e.preventDefault(); if ($('suggestions').hidden) suggest();
        if (active >= 0 && matches[active]) add(matches[active].ticker);
        else {
          const query = $('search').value.trim().toLowerCase();
          if (!query) return;
          const match = matches.find(m => m.ticker.toLowerCase() === query || String(m.name).toLowerCase() === query);
          if (match || matches.length) add((match || matches[0]).ticker);
          else $('status').textContent = 'Choose a suggestion to confirm the instrument and market.';
        }
      }
    };
    document.querySelectorAll('[data-rc-price-scale]').forEach(b => { b.onclick = () => {
      priceScaleChoice = b.dataset.rcPriceScale; syncChartControls(); save();
      if (Object.keys(history).length) draw();
    }; });
    document.querySelectorAll('[data-rc-change-mode]').forEach(button => { button.onclick = () => {
      changeMode = button.dataset.rcChangeMode; syncChartControls(); save();
      if (Object.keys(history).length) draw();
    }; });
    $('axes').onchange = () => { save(); if (Object.keys(history).length) draw(); };
    $('run').onclick = () => analyze({applySavedRange:true});
    ['first', 'second'].forEach(id => { $(id).onchange = () => {
      syncCustomControls();
      // A changed horizon can require older prices: reload before showing results.
      invalidate(); save();
    }; });
    ['first-count','first-unit','second-count','second-unit'].forEach(id => { $(id).onchange = () => {
      syncCustomControls(); invalidate(); save(); validSettings();
    }; });
    ['correlation-period','correlation-count'].forEach(id => { $(id).onchange = () => {
      syncCustomControls(); save(); redrawCorrelation();
    }; });
    $('cancel').onclick = () => {
      generation++; activeHistoryRange=null; if (controller) controller.abort();
      setPriceLoading(false);
      $('status').textContent = 'Update cancelled. Saved prices remain visible.';
      updatePriceNote();
    };
    $('clear').onclick = () => { selected = []; invalidate(); save(); paintChips(); };
    linkPlotScroll($('chart-price'),$('chart-drawdown'));
    installChartZoom($('chart-price'),$('chart-drawdown'));
    for (const id of ['first','second','correlation']) installChartZoom($('chart-'+id));
    initSavedCharts();
    $('status').textContent = selected.length ? 'Saved tickers restored. Select Analyze to load prices.' : 'Select tickers to view rolling change analysis';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', root.rcInit, { once: true });
  else root.rcInit();
})(typeof window === 'undefined' ? globalThis : window);
