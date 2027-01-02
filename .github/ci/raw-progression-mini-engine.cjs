'use strict';
// Mini-chart fallback is independent of strict progression, including known
// but incompatible template/marker contexts. No historical load inference.
const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.env.GYMLOGG_TEST_CHECKOUT?path.resolve(process.env.GYMLOGG_TEST_CHECKOUT):require('./root.cjs');
const A=require(path.join(root,'analysis-phase2-engine.js'));
const e={id:'bench',name:'Bench',muscle:'Bröst',loadType:'external'};
const now='2026-12-31',from='2026-12-01',to='2026-12-31';
const w=(id,date,loadType,templateId='push',sets=[{weight:50,reps:8}])=>({id,exerciseId:'bench',date,templateId,...(loadType===undefined?{}:{loadType}),sets});
const r=(workouts,options={},exercise=e)=>{
  const data={exercises:[exercise],workouts,templates:[{id:'push',exerciseIds:['bench']},{id:'other',exerciseIds:['bench']}]},before=JSON.stringify(data);
  const row=A.progressionRows({data,now,from,to,...options})[0];
  assert.equal(JSON.stringify(data),before,'raw display never mutates records');
  return row;
};
const strict=(row,n)=>{assert.equal(row.trend.length,n);assert.equal(row.observationCount,n);};
const rawPoints=row=>row.rawDisplay?.series.flatMap(line=>line.points)||[];
const dated=(a,b)=>a.date.localeCompare(b.date)||a.workoutId.localeCompare(b.workoutId);
const first=w('a','2026-12-15','external'),second=w('b','2026-12-28','external');
let row=r([first,second]);strict(row,2);assert.equal(row.changePct,0);assert.equal(row.previous.workoutId,'a');assert.equal(row.rawDisplay,null);
row=r([first]);strict(row,1);assert.equal(row.rawDisplay,null);assert.equal(row.changePct,null);assert.equal(row.previous,null);
const unknown1=w('a','2026-12-15',undefined,'push',[{weight:50,reps:8},{weight:90,reps:3}]);
const unknown2=w('b','2026-12-28','unknown','push',[{weight:50,reps:8},{weight:95,reps:3}]);
row=r([unknown1,unknown2]);strict(row,0);assert.equal(row.changePct,null);assert.equal(row.previous,null);assert.equal(row.previousReason,'unknown-load-type');
assert.equal(row.rawDisplay.metric,'weight');assert.equal(row.rawDisplay.workoutCount,2);assert.equal(row.rawDisplay.unknownCount,2);
assert.equal(row.rawDisplay.series.length,1);assert.equal(row.rawDisplay.series[0].loadType,'unknown');assert.deepEqual(rawPoints(row).sort(dated).map(p=>[p.value,p.setIndex]),[[50,1],[50,1]]);
// Even duplicate workout dates in pure input do not invent a strength trend.
// App storage may merge these by existing exercise/date normalization.
row=r([unknown1,{...unknown2,date:unknown1.date}]);strict(row,0);assert.equal(row.rawDisplay.workoutCount,2);assert.deepEqual(rawPoints(row).map(p=>p.value),[50,50]);
row=r([unknown1,unknown2],{set:2});strict(row,0);assert.deepEqual(rawPoints(row).sort(dated).map(p=>[p.value,p.setIndex]),[[90,2],[95,2]]);
row=r([unknown1,unknown2],{set:3});strict(row,0);assert.equal(row.latest,null);assert.equal(row.rawDisplay,null);
row=r([unknown1,unknown2],{from:'2026-12-20'});strict(row,0);assert.deepEqual(rawPoints(row).map(p=>p.workoutId),['b']);assert.equal(row.rawDisplay.workoutCount,1);
row=r([first,{...second,templateId:'other'}]);strict(row,1);assert.equal(row.previous,null);assert.equal(row.changePct,null);
assert.equal(row.rawDisplay.series.length,2);for(const line of row.rawDisplay.series)assert.equal(line.points.length,1);
row=r([first,{...second,templateId:'other'}],{templateId:'push'});strict(row,1);assert.equal(row.rawDisplay,null);
row=r([unknown1,{...unknown2,templateId:'other'}],{templateId:'push'});strict(row,0);assert.deepEqual(rawPoints(row).map(p=>p.workoutId),['a']);
row=r([unknown1,second]);strict(row,1);assert.equal(row.previous,null);assert.equal(row.changePct,null);
assert.deepEqual(row.rawDisplay.series.map(line=>line.loadType).sort(),['external','unknown']);assert.ok(row.rawDisplay.series.every(line=>line.points.length===1));
// Marker separates two raw display series; no line or comparable delta may
// cross the technique boundary.
row=r([first,second],{}, {...e,executionMarkers:[{id:'m1',type:'technique',date:'2026-12-20'}]});strict(row,1);assert.equal(row.changePct,null);assert.equal(row.previous,null);
assert.deepEqual(row.rawDisplay.series.map(line=>line.executionSegment).sort(),['','2026-12-20']);assert.ok(row.rawDisplay.series.every(line=>line.points.length===1));
// Prior comparable outside current visible period is still the exact previous
// comparison. The raw display cannot include it as a new point.
row=r([first,second],{from:'2026-12-20'});strict(row,1);assert.equal(row.previous.workoutId,'a');assert.equal(row.previousInRange,false);assert.equal(row.rawDisplay,null);
// One known workout with more than one assistance/additional load remains a
// single comparable dot; displaying it is not a two-workout trend.
row=r([w('a','2026-12-15','bodyweight','push',[{weight:0,reps:9},{weight:5,reps:7}])]);strict(row,1);assert.equal(row.rawDisplay,null);
console.log('PASS raw mini fallback with equal weights, same date, set ordinal, date & template scope, mixed types, markers, single dots and strict delta invariants');
