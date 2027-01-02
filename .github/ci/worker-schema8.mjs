import {makeWorker,randomPassword} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const h=makeWorker();
try{
 const {send,messages,sqlite}=h;
 const post=(path,body,token)=>send(path,{method:'POST',body,token});
 const email=randomUUID()+'@example.invalid',password=randomPassword();
 assert.equal((await post('/auth/register',{email,password})).status,202);
 assert.equal((await post('/auth/verify/confirm',{token:messages[0].textContent.match(/token=([\w-]+)/)[1]})).status,200);
 const token=(await post('/auth/login',{email,password})).data.token;
 assert.equal((await send('/me',{token})).headers['x-gymlogg-data-schema'],'10');
 const now='2026-12-30T00:00:00.000Z';
 const ex=(id,step)=>({id,name:'Exercise '+id,muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',secondaryMuscles:['Triceps'],createdAt:now,...(step!==undefined?{weightStepKg:step}:{})});
 const original={exercises:[ex('a',1.25),ex('b',2.3),ex('c',0.5),ex('d',10),ex('e',undefined),ex('f',0.01),ex('g',2000)],
  workouts:[{id:'w',exerciseId:'a',date:'2026-12-30',loadType:'external',primaryMuscle:'Bröst',secondaryMuscles:['Triceps'],sets:[{weight:61.25,reps:8,rir:0,restSeconds:180}]}],
  templates:[],bodyWeights:[{id:'bw',date:'2026-12-30',weight:61.95}],trainingPhases:[{id:'phase',name:'Building',startDate:'2026-12-15',endDate:'2027-01-20',description:'Fixture',createdAt:now,updatedAt:now}],cardioEntries:[],cardioPlans:[]};
 const put=(data,revision,version=8)=>send('/sync',{method:'PUT',body:{data,baseRevision:revision,...(version===null?{}:{dataSchemaVersion:version})},token});
 const get=async()=>(await send('/sync',{token})).data.data;
 const find=(data,id)=>data.exercises.find(e=>e.id===id);
 let rev=0;
 assert.equal((await put(original,rev++)).status,200);
 let cloud=await get();
 assert.deepEqual(cloud.exercises.map(x=>x.weightStepKg),[1.25,2.3,0.5,10,undefined,0.01,2000]);
 assert.deepEqual(cloud.workouts[0].sets,original.workouts[0].sets);
 assert.equal(sqlite.prepare("SELECT typeof(data) AS t, hex(substr(data,1,4)) AS f FROM sync_data").get().t,'blob');
 assert.equal(sqlite.prepare("SELECT hex(substr(data,1,4)) AS f FROM sync_data").get().f,'474C4731');
 for(const bad of [0,-0.01,0.001,1.251,2000.01,'1.25',true,{},[]]){
   const v=structuredClone(cloud);find(v,'a').weightStepKg=bad;
   assert.equal((await put(v,rev)).status,400,JSON.stringify(bad));
 }
 const invalid=structuredClone(cloud);invalid.workouts[0].weightStepKg=1.25;assert.equal((await put(invalid,rev)).status,400);
 assert.deepEqual(await get(),cloud);
 for(const version of [7,6,5,4,3,2,1,null,11]){
   const v=structuredClone(cloud);
   for(const e of v.exercises)delete e.weightStepKg;
   find(v,'a').name='Renamed '+String(version);
   // Even if an older client passes through a modified new field, don't overwrite.
   find(v,'b').weightStepKg=1.5;
   if(version===7) v.exercises=v.exercises.filter(x=>x.id!=='d');
   if(version!==null && version<5){delete v.trainingPhases;delete v.cardioEntries;}
   if(version!==null && version<6)delete v.cardioPlans;
   assert.equal((await put(v,rev++,version)).status,200,String(version));
   cloud=await get();
   assert.equal(find(cloud,'a').weightStepKg,1.25);
   assert.equal(find(cloud,'b').weightStepKg,2.3);
   assert.equal(find(cloud,'d'),undefined);
   assert.equal(find(cloud,'e').weightStepKg,undefined);
   assert.deepEqual(cloud.workouts[0].sets,original.workouts[0].sets);
 }
 // A v8 upgrade that lacks the field is not a deliberate reset.
 let update=structuredClone(cloud);delete find(update,'a').weightStepKg;
 assert.equal((await put(update,rev++)).status,200);
 cloud=await get();assert.equal(find(cloud,'a').weightStepKg,1.25);
 // Explicit reset and new step; v8 can also deliberately clear older fields.
 update=structuredClone(cloud);find(update,'a').weightStepKg=null;find(update,'b').weightStepKg=1.25;
 delete find(update,'a').muscleRegion;update.trainingPhases=[];
 assert.equal((await put(update,rev++)).status,200);cloud=await get();
 assert.equal(find(cloud,'a').weightStepKg,null);assert.equal(find(cloud,'a').muscleRegion,undefined);assert.equal(find(cloud,'b').weightStepKg,1.25);
 assert.equal(cloud.trainingPhases.length,0);
 const old=structuredClone(cloud);delete find(old,'a').weightStepKg;delete find(old,'b').weightStepKg;
 assert.equal((await put(old,rev++,7)).status,200);cloud=await get();assert.equal(find(cloud,'a').weightStepKg,null);assert.equal(find(cloud,'b').weightStepKg,1.25);
 // Legacy writes cannot resurrect removed exercise IDs or override newer revision.
 assert.equal((await put(old,rev-1,7)).status,409);
 const backup=await send('/sync/backups',{token});assert.equal(backup.status,200);
 const restored=await post('/sync/restore',{sourceRevision:1,baseRevision:rev,currentPassword:password,confirm:true},token);
 assert.equal(restored.status,200,JSON.stringify(restored.data));const restoredData=await get();
 assert.equal(find(restoredData,'a').weightStepKg,1.25);assert.equal(find(restoredData,'d').weightStepKg,10);
 assert.deepEqual(restoredData.workouts[0].sets,original.workouts[0].sets);
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 console.log('PASS schema8 exact weight steps, strict bounds, explicit reset, schemas 1–7/unknown/absent retention, deletion, old fields, revision conflict and encrypted backup/restore');
}finally{h.close();}
