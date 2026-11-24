const assert = require('node:assert/strict');
const {drawdown, dataRangeFor, summaryRangeFor} = require('../static/rolling-change.js');
assert.deepEqual(dataRangeFor('2y','2024-11-24','2026-11-24','2026-11-24'),{from:'2021-11-24',to:'2026-11-24'},'chart presets still load five years');
assert.deepEqual(dataRangeFor('custom','2023-02-01','2025-02-01','2026-11-24'),{from:'2023-02-01',to:'2025-02-01'},'custom dates override the default request');
assert.deepEqual(summaryRangeFor({from:'2021-11-24',to:'2026-11-24'},'2y'),{from:'2024-11-24',to:'2026-11-24'});
assert.deepEqual(summaryRangeFor({from:'2025-02-01',to:'2026-02-01'},'5y'),{from:'2025-02-01',to:'2026-02-01'},'summary history cannot exceed a custom request');
const rows=[{date:'2025-01-01',value:200},{date:'2026-01-01',value:100},{date:'2026-01-02',value:120},{date:'2026-01-03',value:90},{date:'2026-01-04',value:150},{date:'2026-01-05',value:0},{date:'2026-01-06',value:-1}];
assert.deepEqual(drawdown(rows,'2026-01-01','2026-01-05').map(r=>r.value),[0,0,-25,0,-100],'drawdown uses the running high in the chart period, including a total loss');
assert.deepEqual(drawdown(rows,'2026-01-03','2026-01-03'),[{date:'2026-01-03',value:0}],'changing the chart start resets the high');
assert.deepEqual(drawdown([], '2026-01-01','2026-01-06'),[]);
console.log('PASS: five-year default, custom requests, summary sample bounds and drawdown calculations.');

assert.ok(Math.abs(drawdown(rows,'2026-01-01','2026-01-06').at(-1).value-(-100.66666666666667))<1e-10,'negative futures prices can draw down more than 100 percent from a positive high');
