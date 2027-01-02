'use strict';
// The mini chart mirrors the performance chart's display scope, without
// changing historical metadata or any strictly comparable statistics.
const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.env.GYMLOGG_TEST_CHECKOUT?path.resolve(process.env.GYMLOGG_TEST_CHECKOUT):require('./root.cjs');
const A=require(path.join(root,'analysis-phase2-engine.js'));
const E=require(path.join(root,'analysis-engine.js'));
const e={id:'bench',name:'Bench',muscle:'Bröst',loadType:'external'};
const now='2026-12-31',from='2026-12-01',to='2026-12-31';
const w=(id,date,loadType,templateId='push',sets=[{weight:50,reps:8}])=>({id,exerciseId:'bench',date,templateId,...(loadType===undefined?{}:{loadType}),sets});
const r=(workouts,options={},exercise=e)=>{
  const data={exercises:[exercise],workouts,templates:[{id:'push',exerciseIds:['bench']},{id:'other',exerciseIds:['bench']}]},before=JSON.stringify(data);
  const row=A.progressionRows({data,now,from,to,...options})[0];
  assert.equal(JSON.stringify(data),before,'display never mutates records');
  return row;
};
const strict=(row,n)=>{assert.equal(row.trend.length,n);assert.equal(row.observationCount,n);};
const plotPoints=row=>row.displayPlot?.series.flatMap(line=>line.points)||[];
const dated=(a,b)=>a.date.localeCompare(b.date)||a.workoutId.localeCompare(b.workoutId);
const first=w('a','2026-12-15','external'),second=w('b','2026-12-28','external');
let row=r([first,second]);strict(row,2);assert.equal(row.changePct,0);assert.equal(row.previous.workoutId,'a');
assert.equal(row.displayPlot.series.length,1);assert.deepEqual(plotPoints(row).map(p=>p.value),[E.performanceIndex(50,8),E.performanceIndex(50,8)]);
row=r([first,second],{includeDisplayPlot:false});strict(row,2);assert.equal(row.displayPlot,null);assert.equal(row.previous.workoutId,'a');
row=r([first]);strict(row,1);assert.equal(plotPoints(row).length,1);assert.equal(row.changePct,null);assert.equal(row.previous,null);
const unknown1=w('a','2026-12-15',undefined,null,[{weight:48.5,reps:5}]);
const unknown2=w('b','2026-12-28','unknown','push',[{weight:48.5,reps:6}]);
// User's screenshot: no template in first log, Upper B in second; one line.
row=r([unknown1,unknown2]);strict(row,0);assert.equal(row.changePct,null);assert.equal(row.previous,null);assert.equal(row.previousReason,'unknown-load-type');
assert.equal(row.displayPlot.workoutCount,2);assert.equal(row.displayPlot.unknownCount,2);assert.equal(row.displayPlot.series.length,1);
assert.deepEqual(plotPoints(row).sort(dated).map(p=>[p.weight,p.reps,p.value,p.templateId]),[[48.5,5,E.performanceIndex(48.5,5),null],[48.5,6,E.performanceIndex(48.5,6),'push']]);
assert.equal(row.displayLatest.workoutId,'b');assert.equal(row.displayPrevious.workoutId,'a');
row=r([unknown1,w('b','2026-12-28',undefined,'push',[{weight:50,reps:5}])]);assert.ok(plotPoints(row)[1].value>plotPoints(row)[0].value,'same reps higher weight rises');
row=r([unknown1,w('b','2026-12-28',undefined,'push',[{weight:48.5,reps:5}])]);assert.equal(plotPoints(row)[1].value,plotPoints(row)[0].value,'identical logged performance is flat');
row=r([unknown1,{...unknown2,date:unknown1.date}]);strict(row,0);assert.equal(row.displayPlot.workoutCount,2);assert.equal(row.displayPrevious,null);
const multi1=w('a','2026-12-15',undefined,null,[{weight:50,reps:8},{weight:90,reps:3}]);
const multi2=w('b','2026-12-28',undefined,'push',[{weight:50,reps:8},{weight:95,reps:3}]);
row=r([multi1,multi2],{set:2});strict(row,0);assert.deepEqual(plotPoints(row).sort(dated).map(p=>[p.weight,p.setIndex]),[[90,2],[95,2]]);
row=r([multi1,multi2],{set:3});strict(row,0);assert.equal(row.latest,null);assert.equal(row.displayPlot,null);
row=r([unknown1,unknown2],{from:'2026-12-20'});strict(row,0);assert.deepEqual(plotPoints(row).map(p=>p.workoutId),['b']);assert.equal(row.displayPlot.workoutCount,1);
row=r([first,{...second,templateId:'other'}]);strict(row,1);assert.equal(row.previous,null);assert.equal(row.changePct,null);
assert.equal(row.displayPlot.series.length,1);assert.equal(plotPoints(row).length,2);
row=r([first,{...second,templateId:'other'}],{templateId:'push'});strict(row,1);assert.equal(plotPoints(row).length,1);
row=r([unknown1,unknown2],{templateId:'push'});strict(row,0);assert.deepEqual(plotPoints(row).map(p=>p.workoutId),['b']);
row=r([unknown1,unknown2],{templateId:'none'});strict(row,0);assert.deepEqual(plotPoints(row).map(p=>p.workoutId),['a']);
row=r([unknown1,second]);strict(row,1);assert.equal(row.previous,null);assert.equal(row.changePct,null);assert.equal(row.displayPlot.series.length,1);
assert.deepEqual(plotPoints(row).map(p=>p.loadType),['unknown','external'],'actual optional type retained, no automatic inference');
// Marker splits visual trace; no comparison may cross explicit change.
row=r([first,second],{}, {...e,executionMarkers:[{id:'m1',type:'technique',date:'2026-12-20'}]});strict(row,1);assert.equal(row.changePct,null);assert.equal(row.previous,null);assert.equal(row.displayPrevious,null);
assert.deepEqual(row.displayPlot.series.map(line=>line.executionSegment).sort(),['','2026-12-20']);assert.ok(row.displayPlot.series.every(line=>line.points.length===1));
// Prior comparable outside current visible period is still exact previous,
// but should not become an extra point in the graph.
row=r([first,second],{from:'2026-12-20'});strict(row,1);assert.equal(row.previous.workoutId,'a');assert.equal(row.previousInRange,false);assert.equal(plotPoints(row).length,1);
row=r([w('a','2026-12-15','bodyweight','push',[{weight:0,reps:9},{weight:5,reps:7}]),w('b','2026-12-28','bodyweight','push',[{weight:0,reps:10},{weight:5,reps:8}])]);
assert.equal(row.displayPlot.series.length,2,'distinct extra loads keep separate rep series');assert.equal(row.displayPlot.displayLoadType,'bodyweight');
for(const line of row.displayPlot.series)assert.equal(new Set(line.points.map(p=>p.weight)).size,1);
console.log('PASS mini performance plot: optional metadata/template continuity, reps and weight, exact selection, marker breaks, immutable strict delta invariants');
