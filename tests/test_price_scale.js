const assert = require('node:assert/strict');
const { priceOverlay, shifted } = require('../static/rolling-change.js');
const prices = {BIG:[{date:'2026-01-02',value:1000},{date:'2026-01-05',value:1100}],SMALL:[{date:'2026-01-02',value:10},{date:'2026-01-05',value:11}]};
const result = priceOverlay(prices,'pct','2026-01-02','2026-01-05');
assert.deepEqual(result.anchorDates,{BIG:'2026-01-02',SMALL:'2026-01-02'});
for (const ticker of ['BIG','SMALL']) {
 assert.equal(result.series[ticker][0].value,0);
 assert.ok(Math.abs(result.series[ticker][1].value-10)<1e-10);
}
assert.equal(result.series.BIG[1].raw,1100);
assert.equal(result.series.SMALL[1].raw,11);
console.log('Price scaling worked example passed');

const snapshot = JSON.stringify(prices);
const pct = priceOverlay(prices,'pct','2026-01-02','2026-01-05');
assert.equal(pct.series.BIG[0].value,0);
assert.ok(Math.abs(pct.series.SMALL[1].value-10)<1e-10);
const delayed = priceOverlay({...prices,SMALL:[{date:'2026-01-05',value:11}]},'pct','2026-01-02','2026-01-05');
assert.deepEqual(delayed.anchorDates,{BIG:'2026-01-02',SMALL:'2026-01-05'});
assert.equal(delayed.series.BIG[0].value,0);
assert.ok(Math.abs(delayed.series.BIG[1].value-10)<1e-10);
assert.equal(delayed.series.SMALL[0].value,0);
assert.deepEqual(delayed.series.BIG,result.series.BIG,'adding a newer asset does not alter the older asset returns');
assert.equal(priceOverlay({A:[{date:'2026-01-02',value:0}]},'pct','2026-01-02','2026-01-05').series.A[0].value,null);
const disjoint = priceOverlay({A:[{date:'2026-01-02',value:1}],B:[{date:'2026-01-05',value:2}]},'pct','2026-01-02','2026-01-05');
assert.deepEqual(disjoint.anchorDates,{A:'2026-01-02',B:'2026-01-05'});
assert.equal(disjoint.warning,'');
assert.equal(disjoint.series.A[0].value,0);
assert.equal(disjoint.series.B[0].value,0);
assert.deepEqual(priceOverlay({...prices,MISSING:[]},'pct','2026-01-02','2026-01-05').anchorDates,{BIG:'2026-01-02',SMALL:'2026-01-02',MISSING:null});
assert.equal(priceOverlay(prices,'raw','2026-01-02','2026-01-05').series.BIG[1].value,1100);
assert.equal(JSON.stringify(prices),snapshot);
const days = Array.from({length:61},(_,i)=>({date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),value:i===59?160:100}));
const z = priceOverlay({A:days.slice(0,60)},'zscore','2026-01-01','2026-03-31');
assert.ok(z.series.A.slice(0,59).every(r=>r.value===null),'60-close warmup');
assert.ok(Math.abs(z.series.A[59].value-7.681145747868608)<1e-9,'known 59 equal prices + one outlier');
assert.equal(z.series.A[59].raw,160);
const extended = priceOverlay({A:[...days.slice(0,60),{date:'2026-03-02',value:1000000}]},'zscore','2026-01-01','2026-03-31');
assert.equal(extended.series.A[59].value,z.series.A[59].value,'future prices cannot change an earlier z-score');
const constant = priceOverlay({A:days.slice(0,59).concat({date:days[59].date,value:100})},'zscore','2026-01-01','2026-03-31');
assert.equal(constant.series.A[59].value,null,'zero SD stays undefined');
const warmed = priceOverlay({A:days},'zscore',days[59].date,days[60].date);
assert.ok(Math.abs(warmed.series.A[0].value-7.681145747868608)<1e-9,'lookback before visible range supplies warmup');
console.log('Price scaling date, missing-data, Z-score and no-lookahead regressions passed');

const loss=priceOverlay({A:[{date:"2026-01-02",value:10},{date:"2026-01-05",value:9}]},"pct","2026-01-02","2026-01-05");
assert.ok(Math.abs(loss.series.A[1].value+10)<1e-10,"negative returns remain negative percentages");

assert.equal(shifted('2026-10-28','18m'),'2025-04-28');
assert.equal(shifted('2026-08-31','18m'),'2025-02-28');

const independent=priceOverlay({
 OLD:[{date:'2021-11-24',value:80},{date:'2023-04-10',value:100},{date:'2026-11-24',value:120}],
 NEW:[{date:'2023-04-10',value:20},{date:'2026-11-24',value:40}]
},'pct','2021-11-24','2026-11-24');
assert.equal(independent.series.OLD.at(-1).value,50);
assert.equal(independent.series.NEW.at(-1).value,100);
assert.deepEqual(independent.anchorDates,{OLD:'2021-11-24',NEW:'2023-04-10'});
