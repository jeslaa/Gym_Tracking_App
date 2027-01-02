'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const Q=require(require('node:path').join(require('./root.cjs'),'analysis-overview.js'));
const S=(weight,reps,rir,restSeconds)=>({weight,reps,...(rir===undefined?{}:{rir}),...(restSeconds===undefined?{}:{restSeconds})});
const W=(id,exerciseId,date,sets,extra={})=>({id,exerciseId,date,sets,...extra});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const data={exercises:[{id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external'},{id:'lat',name:'Assisterade chins',muscle:'Rygg',loadType:'assisted'},{id:'curl',name:'Bicepscurl',muscle:'Biceps',loadType:'external'},{id:'bw',name:'Armhävning',muscle:'Bröst',loadType:'bodyweight'}],
 templates:[{id:'upper',name:'Upper',exerciseIds:['bench','lat'],trainingDays:[0,3],setCounts:{bench:3}}],
 workouts:[
 W('old1','bench','2026-12-01',[S(75,8,2),S(80,6,0)],{templateId:'upper',primaryMuscle:'Axlar',secondaryMuscles:['Bröst']}),
 W('old2','bench','2026-12-24',[S(80,8,0),S(85,6,1)],{templateId:'upper',primaryMuscle:'Bröst'}),
 W('old3','lat','2026-12-24',[S(30,8,1),S(25,6,0)],{}),
 W('old4','bw','2026-12-26',[S(0,10,1)],{}),
 W('m1','bench','2026-12-28',[S(85,8,0),S(85,6,1,120)],{templateId:'upper',primaryMuscle:'Bröst'}),
 W('m2','curl','2026-12-28',[S(20,12),S(20,8)],{rir:0}),
 W('t1','lat','2026-12-29',[S(30,10,0),S(25,8,1,0)],{}),
 W('w1','bench','2026-12-30',[S(90,8,1),S(90,7,0,180)],{templateId:'upper',primaryMuscle:'Bröst'}),
 W('future','bench','2026-12-31',[S(120,12,0)],{}),
 W('next-week','lat','2027-01-04',[S(10,20,0)],{}),
 ].map(w=>({...w,loadType:({bench:'external',lat:'assisted',curl:'external',bw:'bodyweight'})[w.exerciseId]})),bodyWeights:[{date:'2026-12-20',weight:61},{date:'2026-12-28',weight:62},{date:'2026-12-30',weight:62.1},{date:'2026-12-30',weight:62.2},{date:'2026-12-31',weight:65}],
 cardioEntries:[{id:'c0',date:'2026-12-01',activity:'bike',durationMinutes:20},{id:'c1',date:'2026-12-28',activity:'treadmill_walk',durationMinutes:30},{id:'c2',date:'2026-12-30',activity:'bike',durationMinutes:10},{id:'future',date:'2026-12-31',activity:'bike',durationMinutes:110}]
};
const recoveryHistory=[{date:'2026-12-27',sleepMinutes:430,sleepScore:77,hrv:66},{date:'2026-12-28',steps:0,sleepMinutes:440},{date:'2026-12-29',hrv:72,bodyBattery:0},{date:'2026-12-30',sleepScore:83},{date:'2026-12-30',sleepMinutes:450,stress:0},{date:'2026-12-31',sleepScore:99,hrv:100}];
const before=JSON.stringify({data,recoveryHistory});
const range={from:'2026-12-28',to:'2027-01-03',period:'week'};
const calc=options=>Q.calculate({data,range,now:'2026-12-30',recoveryHistory,...options});
let r=calc();
assert.equal(r.range.currentWeek,true);assert.equal(r.range.from,'2026-12-28');assert.equal(r.range.to,'2026-12-30');assert.equal(r.range.displayTo,'2027-01-03');assert.equal(r.range.days,3);
assert.equal(r.overview.workouts,3);assert.equal(r.overview.sets,8);assert.equal(r.overview.workoutsPerWeek,3);assert.equal(r.overview.setsPerWeek,8);close(r.overview.normalizedWorkoutsPerWeek,7);close(r.overview.normalizedSetsPerWeek,56/3);assert.equal(r.overview.rirCount,6);close(r.overview.avgRir,.5);close(r.overview.rirCoverage,.75);
assert.equal(r.volume.currentWeek.from,'2026-12-28');assert.equal(r.volume.currentWeek.to,'2027-01-03');assert.equal(r.volume.currentWeek.actualThrough,'2026-12-30');assert.equal(r.volume.currentWeek.direct,8);assert.equal(r.volume.currentWeek.scheduledPasses,2);assert.equal(r.volume.currentWeek.plannedDirect,10); // 3 explicit ×2, 2 latest autos ×2; future log does not count
assert.equal(r.volume.periodSets,8);assert.equal(r.volume.setsPerWeek,8);
assert.equal(r.progression.mode,'recent');assert.equal(r.progression.favoriteCount,0);assert.deepEqual(r.progression.items.map(item=>item.exerciseId),['bench','lat','curl']);assert.ok(r.progression.items.every(item=>item.favorite===false));
let [bench,lat]=r.progression.items;assert.equal(bench.exerciseId,'bench');assert.equal(bench.latest.date,'2026-12-30');assert.equal(bench.latest.weight,90);assert.equal(bench.latest.reps,8);assert.equal(bench.previous.date,'2026-12-28');assert.equal(bench.changeWeight,5);assert.equal(bench.changeReps,null);assert.equal(bench.unit,'kg');assert.equal(bench.previousInRange,true);close(bench.changePct,5/85*100);
assert.equal(lat.exerciseId,'lat');assert.equal(lat.latest.weight,30);assert.equal(lat.latest.reps,10);assert.equal(lat.previous.date,'2026-12-24');assert.equal(lat.previous.reps,8);assert.equal(lat.changeWeight,null);assert.equal(lat.changeReps,2);assert.equal(lat.unit,'reps');assert.equal(lat.previousInRange,false);close(lat.changePct,25);
assert.equal(r.setAnalysis.latest.exerciseId,'bench');assert.equal(r.setAnalysis.latest.date,'2026-12-30');assert.equal(r.setAnalysis.latest.first.reps,8);assert.equal(r.setAnalysis.latest.second.reps,7);assert.equal(r.setAnalysis.latest.second.restSeconds,180);assert.equal(r.setAnalysis.latest.first.restSeconds,null);assert.equal(r.setAnalysis.latest.second.rir,0);assert.equal(r.setAnalysis.latest.changeReps,-1);close(r.setAnalysis.latest.changePct,-12.5);
assert.equal(r.pr.latest.date,'2026-12-30');assert.equal(r.pr.latest.exerciseId,'bench');assert.equal(r.pr.latest.estimated,false);assert.equal(r.pr.latest.groupKey,'weight');
assert.equal(r.weight.count,2);assert.equal(r.weight.first.weight,62);assert.equal(r.weight.latest.weight,62.2);close(r.weight.change,.2);close(r.weight.avg,62.1);
assert.equal(r.cardio.count,2);assert.equal(r.cardio.minutes,40);assert.equal(r.cardio.minutesPerWeek,40);close(r.cardio.normalizedMinutesPerWeek,40/(3/7));assert.equal(r.cardio.currentWeek.count,2);assert.equal(r.cardio.currentWeek.minutes,40);
assert.equal(r.recovery.count,3);assert.equal(r.recovery.latest.date,'2026-12-30');assert.equal(r.recovery.latest.metrics.sleepMinutes,450);assert.equal(r.recovery.latest.metrics.stress,0);assert.equal(r.recovery.hrv.date,'2026-12-29');assert.equal(r.recovery.hrv.value,72);assert.equal(r.recovery.sleepScore.date,'2026-12-30');assert.equal(r.recovery.sleepScore.value,83);
r=calc({range:{from:'2026-12-01',to:'2026-12-31',period:'custom'}});assert.equal(r.range.days,30);assert.equal(r.range.currentWeek,false);assert.equal(r.overview.workouts,6);close(r.overview.workoutsPerWeek,6/(30/7));assert.equal(r.volume.currentWeek.direct,8);assert.equal(r.cardio.minutes,60);close(r.cardio.minutesPerWeek,60/(30/7));
r=calc({range:{from:'2026-12-24',to:'2026-12-24',period:'custom'}});assert.equal(r.progression.items.length,2);assert.equal(r.volume.currentWeek.direct,8);assert.equal(r.overview.workouts,1);assert.equal(r.overview.workoutsPerWeek,7);assert.equal(r.weight.latest,null);assert.equal(r.weight.change,null);assert.equal(r.recovery.latest,null);
r=calc({range:{from:'2026-12-29',to:'2026-12-29',period:'custom'}});assert.equal(r.setAnalysis.latest,null);assert.equal(r.progression.items[0].exerciseId,'lat');assert.equal(r.progression.items[0].previous.date,'2026-12-24');
r=calc({range:{from:'2026-12-01',to:'2026-12-01',period:'custom'}});assert.equal(r.pr.latest,null); // baseline only
r=calc({range:{from:'2027-01-05',to:'2027-01-12',period:'custom'}});assert.equal(r.range.days,0);assert.equal(r.overview.workouts,null);assert.equal(r.overview.workoutsPerWeek,null);assert.equal(r.progression.items.length,0);assert.equal(r.cardio.minutes,null);assert.equal(r.cardio.currentWeek.minutes,40);
const unknown={exercises:[{id:'x',name:'Unspecified',muscle:'Rygg'}],workouts:[W('1','x','2026-12-01',[S(30,8,0)]),W('2','x','2026-12-29',[S(35,8,0)])]};
r=calc({data:unknown});assert.equal(r.progression.items[0].previous,null);assert.equal(r.progression.items[0].changePct,null);assert.equal(r.volume.currentWeek.plannedDirect,null);
const mixed={exercises:[{id:'x',name:'Mixed',muscle:'Rygg',loadType:'external'}],workouts:[W('1','x','2026-12-01',[S(30,8,0)],{loadType:'external'}),W('2','x','2026-12-29',[S(30,10,0)],{loadType:'assisted'})]};r=calc({data:mixed});assert.equal(r.progression.items[0].previous,null);
const strict={exercises:[{id:'x',name:'Strict',muscle:'Rygg',loadType:'external'}],workouts:[
 W('confirmed','x','2026-12-01',[S(40,8,0)],{loadType:'external',templateId:'a'}),
 W('other','x','2026-12-22',[S(99,8,0)],{loadType:'external',templateId:'b'}),
 W('legacy','x','2026-12-24',[S(100,8,0)],{templateId:'a'}),
 W('latest','x','2026-12-29',[S(42.5,8,0)],{loadType:'external',templateId:'a'})
]};r=calc({data:strict});assert.equal(r.progression.items[0].previous.workoutId,'confirmed');assert.equal(r.progression.items[0].changeWeight,2.5);
const noConfirmed={...strict,workouts:strict.workouts.slice(1)};r=calc({data:noConfirmed});assert.equal(r.progression.items[0].previous,null);assert.equal(r.progression.items[0].latest.weight,42.5);
const latestUnknown={...strict,workouts:[...strict.workouts,W('unknown-last','x','2026-12-30',[S(110,8)],{templateId:'a'})]};r=calc({data:latestUnknown});assert.equal(r.progression.items[0].latest.loadType,'unknown');assert.equal(r.progression.items[0].latest.weight,110);assert.equal(r.progression.items[0].previous,null);
// 4.1: existing favorite flag controls a bounded selection, independent of
// newer non-favorites, with latest actual rows and no invented observations.
const fe=(id,name,favorite=true,extra={})=>({id,name,muscle:'Bröst',loadType:'external',favorite,...extra});
const favWorkout=(id,exerciseId,date,weight,extra={})=>W(id,exerciseId,date,[S(weight,8,0)],{loadType:'external',templateId:'a',...extra});
const favoriteData={exercises:[
 fe('bench-fav','Bench'),fe('unknown-fav','Unknown'),fe('marker-fav','Technique',true,{executionMarkers:[{id:'m',date:'2026-12-27',type:'technique'}]}),
 fe('empty-z','Zeta'),fe('empty-a','Alpha'),fe('not-fav','Unstarred',false),fe('not-bool','Not canonical','true')
],workouts:[
 favWorkout('f1','bench-fav','2026-12-10',80),favWorkout('f2','bench-fav','2026-12-20',82.5),
 favWorkout('u1','unknown-fav','2026-12-15',30),favWorkout('u2','unknown-fav','2026-12-23',35,{loadType:'unknown'}),
 favWorkout('m1','marker-fav','2026-12-19',70),favWorkout('m2','marker-fav','2026-12-25',72.5),
 favWorkout('n1','not-fav','2026-12-30',100),favWorkout('n2','not-bool','2026-12-30',110),
 favWorkout('future','empty-a','2027-01-03',50)
]};
const favoriteBefore=JSON.stringify(favoriteData),wide={from:'2026-12-01',to:'2026-12-30'};
r=calc({data:favoriteData,range:wide});
assert.equal(r.progression.mode,'favorites');assert.equal(r.progression.favoriteCount,5);assert.deepEqual(r.progression.items.map(x=>x.exerciseId),['marker-fav','unknown-fav','bench-fav']);assert.ok(r.progression.items.every(x=>x.favorite===true));
const [markerFav,unknownFav,benchFav]=r.progression.items;
assert.equal(markerFav.latest.weight,72.5);assert.equal(markerFav.previous,null);assert.equal(markerFav.change,null);assert.equal(markerFav.changePct,null);assert.equal(markerFav.executionPending,true);
assert.equal(unknownFav.latest.weight,35);assert.equal(unknownFav.latest.loadType,'unknown');assert.equal(unknownFav.previous,null);assert.equal(unknownFav.change,null);
assert.equal(benchFav.latest.weight,82.5);assert.equal(benchFav.previous.weight,80);assert.equal(benchFav.changeWeight,2.5);
// If selected period has few actual favorite logs, fill only with favorite
// empty states; do not silently reuse older/future observations or unstarred logs.
r=calc({data:favoriteData,range:{from:'2026-12-21',to:'2026-12-30'}});
assert.deepEqual(r.progression.items.map(x=>x.exerciseId),['marker-fav','unknown-fav','empty-a']);
const emptyFav=r.progression.items[2];assert.equal(emptyFav.latest,null);assert.equal(emptyFav.previous,null);assert.equal(emptyFav.previousInRange,false);assert.equal(emptyFav.changeWeight,null);assert.equal(emptyFav.changeReps,null);assert.equal(emptyFav.changePct,null);assert.equal(emptyFav.unit,null);
r=calc({data:favoriteData,range:{from:'2027-01-02',to:'2027-01-05'}});assert.equal(r.range.days,0);assert.equal(r.progression.favoriteCount,5);assert.equal(r.progression.items.length,3);assert.ok(r.progression.items.every(x=>x.latest===null&&x.previous===null&&x.change===null));
// Backward-looking comparison can be before the displayed period, but must
// not choose another template or untyped log. Favorite selection is not a new formula.
r=calc({data:{...strict,exercises:strict.exercises.map(x=>({...x,favorite:true}))},range:{from:'2026-12-29',to:'2026-12-30'}});
assert.equal(r.progression.items[0].previous.workoutId,'confirmed');assert.equal(r.progression.items[0].previousInRange,false);assert.equal(r.progression.items[0].changeWeight,2.5);
// Deterministic equal-date selection, even with input arrays reordered and
// identical captions. IDs stay independent; no duplicate row per exercise.
const ties={exercises:[fe('z','Same'),fe('b','Same'),fe('a','Same'),fe('first','A')],workouts:['z','b','a','first'].map(id=>favWorkout('tie-'+id,id,'2026-12-20',80))};
const both=calc({data:ties,range:wide}).progression;
const reversed=calc({data:{exercises:[...ties.exercises].reverse(),workouts:[...ties.workouts].reverse()},range:wide}).progression;
assert.equal(both.favoriteCount,4);assert.deepEqual(both.items.map(x=>x.exerciseId),['first','a','b']);assert.deepEqual(both,reversed);
assert.equal(JSON.stringify(favoriteData),favoriteBefore);
assert.equal(JSON.stringify({data,recoveryHistory}),before);
assert.deepEqual(Q.weekOf('2027-01-01'),{from:'2026-12-28',to:'2027-01-03',actualThrough:'2027-01-01',days:5});
assert.deepEqual(Q.weekOf('2026-03-29'),{from:'2026-03-23',to:'2026-03-29',actualThrough:'2026-03-29',days:7});
const big={exercises:Array.from({length:80},(_,i)=>({id:'ex'+i,name:'Exercise '+i,muscle:'Bröst',loadType:'external'})),workouts:[],templates:[],bodyWeights:[],cardioEntries:[]};
for(let i=0;i<3650;i++){
 const date=new Date(Date.UTC(2016,0,i+1)).toISOString().slice(0,10);
 for(let j=0;j<5;j++)big.workouts.push(W('w'+i+'-'+j,'ex'+((i*5+j)%80),date,[S(30+i%60,6+i%10,1),S(30+i%60,5+i%10,0,120),S(30+i%60,4+i%10,null,120)],{loadType:'external'}));
 big.bodyWeights.push({date,weight:60+i/1000});big.cardioEntries.push({id:'c'+i,date,activity:'bike',durationMinutes:20});
}
const start=performance.now();r=Q.calculate({data:big,range:{from:'2016-01-01',to:'2026-01-01',period:'all'},now:'2026-01-01'});const elapsed=performance.now()-start;
assert.equal(r.overview.workouts,3650);assert.equal(r.overview.sets,54750);assert.equal(r.progression.items.length,3);assert.ok(r.pr.latest);assert.equal(r.cardio.minutes,73000);assert.ok(elapsed<10000,`Slow ${elapsed}ms`);
console.log(`PASS dashboard: actual current week, future clipping, normalized alternate ranges, current plan, compatible progress and prior date, same-weight set 1/2, actual PR, actual weight/cardio/local recovery, missing values; 10y 18,250 exercise entries/54,750 sets ${elapsed.toFixed(1)}ms, no mutation`);

const bigFavorites={...big,exercises:big.exercises.map(e=>({...e,favorite:true}))};
const favoriteStart=performance.now();r=Q.calculate({data:bigFavorites,range:{from:'2016-01-01',to:'2026-01-01',period:'all'},now:'2026-01-01'});const favoriteElapsed=performance.now()-favoriteStart;
assert.equal(r.progression.mode,'favorites');assert.equal(r.progression.favoriteCount,80);assert.equal(r.progression.items.length,3);assert.equal(new Set(r.progression.items.map(x=>x.exerciseId)).size,3);assert.ok(r.progression.items.every(x=>x.favorite&&x.latest));assert.ok(favoriteElapsed<10000,`Slow favorites ${favoriteElapsed}ms`);
console.log(`PASS dashboard favorites: priority, no selected-period data, missing load/changed execution, deterministic ties, real comparison, 80 favorites and 18,250 entries ${favoriteElapsed.toFixed(1)}ms, no mutation`);
