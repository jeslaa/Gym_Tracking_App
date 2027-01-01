'use strict';
const assert=require('node:assert/strict');
const E=require(require('node:path').join(require('./root.cjs'),'body-weight-engine.js'));
const rows=[{id:'a',date:'2026-12-17',weight:60},{id:'b',date:'2026-12-18',weight:60.5},{id:'c',date:'2026-12-19',weight:60.5},
{id:'d',date:'2026-12-24',weight:61},{id:'e',date:'2026-12-25',weight:61.5},{id:'f',date:'2026-12-30',weight:62},{id:'g',date:'2026-12-31',weight:62.5}];
const before=JSON.stringify(rows),close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);
let r=E.summarize(rows,'2026-12-31',1);
assert.deepEqual([r.current.from,r.current.to,r.current.count],['2026-12-25','2026-12-31',3]);close(r.current.value,62);
assert.deepEqual([r.previous.from,r.previous.to,r.previous.count],['2026-12-18','2026-12-24',3]);close(r.previous.value,(60.5+60.5+61)/3);
close(r.change,62-(60.5+60.5+61)/3);close(r.changePct,r.change/r.previous.value*100);
assert.equal(r.periodChange,2.5);assert.equal(r.latest.id,'g');
const week=E.summarize(rows,'2026-12-31','week');assert.equal(week.fromDate,'2026-12-25');assert.equal(week.toDate,'2026-12-31');assert.deepEqual(week.rows.map(x=>x.date),['2026-12-25','2026-12-30','2026-12-31']);close(week.current.value,r.current.value);
assert.equal(r.trend.find(x=>x.date==='2026-12-19').count,3);
assert.equal(r.trend.find(x=>x.date==='2026-12-17').count,1);assert.equal(r.trend.find(x=>x.date==='2026-12-18').count,2);
r=E.summarize(rows,'2027-01-08',3);assert.equal(r.current.count,0);assert.equal(r.current.value,null);assert.equal(r.change,null);assert.equal(r.latest.id,'g');
r=E.summarize([...rows,{date:'2026-12-31',weight:63,id:'same-day'},{date:'2027-01-01',weight:500},{date:'2026-02-31',weight:50}],'2026-12-31',0);assert.equal(r.current.count,3);assert.equal(r.latest.id,'same-day');assert.equal(r.all.length,rows.length);
assert.equal(E.key(E.monthStart(E.day('2026-03-31'),1)),'2026-02-28');assert.equal(E.key(E.monthStart(E.day('2024-03-31'),1)),'2024-02-29');assert.equal(E.key(E.monthStart(E.day('2027-01-31'),3)),'2026-10-31');
r=E.summarize([],'2026-12-31',3);assert.deepEqual(r.rows,[]);assert.equal(r.latest,null);assert.equal(r.periodChange,null);
const sparse=[{id:'prev',date:'2026-12-22',weight:61.5},{id:'sun',date:'2026-12-27',weight:61.75},{id:'thu',date:'2026-12-31',weight:61.95}];
r=E.summarize(sparse,'2027-01-01','week');
assert.deepEqual(r.raw.map(p=>[p.date,p.value,p.segment]),[['2026-12-27',61.75,0],['2026-12-31',61.95,0]]);assert.equal(r.current.count,2);close(r.current.value,61.85);assert.equal(r.previous.count,1);close(r.change,.35);
r=E.summarize(sparse.filter(x=>x.id!=='sun'),'2027-01-01','week');assert.equal(r.current.count,1);close(r.current.value,61.95);close(r.change,.45);
r=E.summarize(sparse.filter(x=>x.id!=='prev'),'2027-01-01','week');assert.equal(r.previous.count,0);assert.equal(r.change,null);close(r.current.value,61.85);
r=E.summarize([{date:'2026-12-01',weight:60},{date:'2026-12-30',weight:61}],'2026-12-31',1);assert.equal(r.raw[0].segment,r.raw[1].segment);assert.notEqual(r.trend[0].segment,r.trend[1].segment);
const history=Array.from({length:3650},(_,i)=>({id:String(i),date:E.key(E.day('2017-01-01')+i),weight:60+(i%17)/10}));
r=E.summarize(history,'2026-12-31',0);assert.equal(r.rows.length,3650);assert.equal(r.raw.length,3650);
for(const points of [r.raw,r.trend]){const sample=E.sample(points);assert.ok(sample.length<=120);assert.equal(sample[0],points[0]);assert.equal(sample.at(-1),points.at(-1));}
assert.equal(JSON.stringify(rows),before);console.log('PASS bodyweight calendar dates, 1–7/7 actual coverage, preceding seven days, connected raw measurements, no invented points, stale/empty, duplicates, month clamp, 10-year bounded plot');
