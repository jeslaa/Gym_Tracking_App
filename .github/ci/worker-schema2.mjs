import {makeWorker,randomPassword} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const harness=makeWorker();
try{const {send,messages,sqlite}=harness;
const post=(path,body,token)=>send(path,{method:'POST',body,token});
const email=randomUUID()+'@example.invalid',password=randomPassword();
await post('/auth/register',{email,password});
await post('/auth/verify/confirm',{token:messages[0].textContent.match(/token=([\w-]+)/)[1]});
const reg=await post('/auth/login',{email,password});const token=reg.data.token;
const date='2026-12-30',stamp='2026-01-01T00:00:00.000Z';
const value={exercises:[{id:'a',name:'Bänkpress',muscle:'Bröst',muscleRegion:'Övre bröst',createdAt:stamp}],workouts:[{id:'w',exerciseId:'a',date,sets:[{reps:8,weight:75,rir:0},{reps:6,weight:75,rir:1.5}],templateId:'upper-a',templateName:'Upper A'}],templates:[],activeTemplateSession:null,selectedExerciseId:'a',bodyWeights:[]};
const sync=(data,baseRevision,advanced=true)=>send('/sync',{method:'PUT',body:{data,baseRevision,...(advanced?{dataSchemaVersion:2}:{})},token});
assert.equal((await sync(value,0)).status,200);
let cloud=(await send('/sync',{token})).data.data;assert.equal(cloud.exercises[0].muscleRegion,'Övre bröst');assert.equal(cloud.workouts[0].sets[0].rir,0);assert.equal(cloud.workouts[0].sets[1].rir,1.5);assert.equal(cloud.workouts[0].templateId,'upper-a');
const legacy=JSON.parse(JSON.stringify(cloud));delete legacy.exercises[0].muscleRegion;delete legacy.workouts[0].templateId;delete legacy.workouts[0].templateName;legacy.workouts[0].sets.forEach(s=>delete s.rir);
assert.equal((await sync(legacy,1,false)).status,200);cloud=(await send('/sync',{token})).data.data;assert.equal(cloud.exercises[0].muscleRegion,'Övre bröst');assert.equal(cloud.workouts[0].sets[1].rir,1.5);assert.equal(cloud.workouts[0].templateId,'upper-a');
const bad=JSON.parse(JSON.stringify(cloud));bad.exercises[0].muscleRegion='Lats';assert.equal((await sync(bad,2)).status,400);bad.exercises[0].muscleRegion='Övre bröst';bad.workouts[0].sets[0].rir=11;assert.equal((await sync(bad,2)).status,400);
assert.equal((await sync(legacy,2,true)).status,200);cloud=(await send('/sync',{token})).data.data;assert.equal(cloud.exercises[0].muscleRegion,undefined);assert.equal(cloud.workouts[0].sets[0].rir,undefined);assert.equal(cloud.workouts[0].templateId,undefined);assert.equal((await sync(value,2)).status,409);
console.log('PASS new fields whitelist, strict validation, legacy write preservation, explicit clearing, revision conflict');

}finally{harness.close();}
