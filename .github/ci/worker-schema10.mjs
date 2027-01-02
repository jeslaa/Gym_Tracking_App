import {makeWorker,randomPassword,mailToken} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const h=makeWorker();
try{
 const {send,messages,sqlite}=h;
 const post=(path,body,token)=>send(path,{method:'POST',body,token});
 const email=randomUUID()+'@example.invalid',password=randomPassword();
 assert.equal((await post('/auth/register',{email,password})).status,202);
 assert.equal((await post('/auth/verify/confirm',{token:mailToken(messages[0])})).status,200);
 const login=await post('/auth/login',{email,password});
 assert.equal(login.status,200);const {token}=login.data;
 assert.equal((await send('/me',{token})).headers['x-gymlogg-data-schema'],'10');
 const stamp='2026-12-30T00:00:00.000Z';
 const marker={id:'technique',date:'2026-12-19',type:'technique'};
 const ex=(id)=>({id,name:'Exercise '+id,muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',secondaryMuscles:['Triceps'],weightStepKg:1.25,executionMarkers:[marker],createdAt:stamp});
 const note='PRIVATE_REMINDER_TEST_'+randomUUID();
 const workout=(id,day,exerciseId='a',flag)=>({id,exerciseId,date:'2026-12-'+day,loadType:'external',primaryMuscle:'Bröst',secondaryMuscles:['Triceps'],sets:[{weight:48.5,reps:8,rir:0,restSeconds:180}],note,...(flag!==undefined?{increaseWeightNext:flag}:{})});
 const original={exercises:[ex('a'),ex('b')],workouts:[workout('yes','20','a',true),workout('no','21','a',false),workout('absent','22','a'),workout('deleted','23','a',true),workout('changed','24','a',true)],templates:[{id:'upper',name:'Upper',exerciseIds:['a'],createdAt:stamp,updatedAt:stamp}],bodyWeights:[{id:'bw',date:'2026-12-30',weight:61.95}],trainingPhases:[{id:'phase',name:'Building',startDate:'2026-12-15',createdAt:stamp,updatedAt:stamp}],cardioEntries:[{id:'c',date:'2026-12-30',activity:'bike',durationMinutes:10,planId:'cp',templateId:'upper',templateName:'Upper',createdAt:stamp,updatedAt:stamp}],cardioPlans:[{id:'cp',activity:'bike',weekdays:[],templateIds:['upper'],templateDays:[{templateId:'upper',weekdays:[1]}],createdAt:stamp,updatedAt:stamp}]};
 const put=(data,revision,version=10)=>send('/sync',{method:'PUT',body:{data,baseRevision:revision,...(version===null?{}:{dataSchemaVersion:version})},token});
 const get=async()=>{const r=await send('/sync',{token});assert.equal(r.status,200);return r.data.data};
 const find=(data,id)=>data.workouts.find(w=>w.id===id);
 const field=(data,id)=>find(data,id)?.increaseWeightNext;
 const restore=(sourceRevision,baseRevision,version=10)=>post('/sync/restore',{sourceRevision,baseRevision,currentPassword:password,confirm:true,...(version===null?{}:{dataSchemaVersion:version})},token);
 let rev=0,cloud;
 const write=async(data,version=10)=>{
   const response=await put(data,rev,version);
   assert.equal(response.status,200,String(version)+' '+JSON.stringify(response.data));
   assert.equal(response.data.revision,rev+1);rev++;
   return get();
 };
 const restoreTo=async(source,version=10)=>{
   const response=await restore(source,rev,version);assert.equal(response.status,200,JSON.stringify(response.data));
   assert.equal(response.data.revision,rev+1);rev++;
   return get();
 };
 // Backend is deployed before the v10 client: an existing v9 client can
 // continue writing its own metadata but cannot inject a new field.
 cloud=await write(original,9);
 assert.ok(cloud.workouts.every(w=>!Object.hasOwn(w,'increaseWeightNext')));
 assert.equal(cloud.exercises[0].weightStepKg,1.25);
 assert.deepEqual(cloud.exercises[0].executionMarkers,[marker]);
 const absentRevision=rev,absentSnapshot=structuredClone(cloud);
 let update=structuredClone(cloud);
 find(update,'yes').increaseWeightNext=true;
 find(update,'no').increaseWeightNext=false;
 find(update,'deleted').increaseWeightNext=true;
 find(update,'changed').increaseWeightNext=true;
 // v10 remains fully authorized to edit the prior supported metadata.
 update.exercises[0].weightStepKg=.5;
 update.exercises[0].executionMarkers=[];
 delete update.exercises[0].muscleRegion;
 update.trainingPhases=[];update.cardioEntries=[];update.cardioPlans=[];
 cloud=await write(update);
 const markedRevision=rev,markedSnapshot=structuredClone(cloud);
 assert.equal(field(cloud,'yes'),true);assert.equal(field(cloud,'no'),false);
 assert.ok(!Object.hasOwn(find(cloud,'absent'),'increaseWeightNext'));
 assert.equal(cloud.exercises[0].weightStepKg,.5);assert.deepEqual(cloud.exercises[0].executionMarkers,[]);
 assert.equal(cloud.exercises[0].muscleRegion,undefined);
 assert.deepEqual(cloud.trainingPhases,[]);assert.deepEqual(cloud.cardioEntries,[]);assert.deepEqual(cloud.cardioPlans,[]);
 assert.deepEqual(cloud.workouts.map(w=>w.sets),original.workouts.map(w=>w.sets));
 assert.deepEqual(cloud.bodyWeights,absentSnapshot.bodyWeights);assert.deepEqual(cloud.templates,absentSnapshot.templates);
 // Optional means absent or a genuine JSON boolean: never truthiness,
 // coercion, null, a nested object, or an exercise/set-level property.
 for(const bad of [null,0,1,-1,'', 'true','false',{},[],[true]]){
   update=structuredClone(cloud);find(update,'yes').increaseWeightNext=bad;
   assert.equal((await put(update,rev)).status,400,JSON.stringify(bad));
 }
 update=structuredClone(cloud);update.exercises[0].increaseWeightNext=true;
 assert.equal((await put(update,rev)).status,400);
 update=structuredClone(cloud);update.workouts[0].sets[0].increaseWeightNext=true;
 assert.equal((await put(update,rev)).status,400);
 assert.deepEqual(await get(),cloud);
 // An upgraded v10 client may have rewritten a compact store using an old
 // client. Absence preserves true and false; actual set edits remain valid.
 update=structuredClone(cloud);
 delete find(update,'yes').increaseWeightNext;delete find(update,'no').increaseWeightNext;
 find(update,'yes').sets[0].reps=9;
 cloud=await write(update);
 assert.equal(field(cloud,'yes'),true);assert.equal(field(cloud,'no'),false);
 assert.equal(find(cloud,'yes').sets[0].reps,9);
 // Every prior supported version and unknown declarations can edit its
 // own data, never inject or erase the boolean for a stable workout.
 for(const version of [9,8,7,6,5,4,3,2,1,null,11,'10']){
   update=structuredClone(cloud);
   if(version===9){
     update.workouts=update.workouts.filter(w=>w.id!=='deleted');
     find(update,'changed').exerciseId='b'; // same ID, different exercise
   }else if(!find(update,'deleted'))update.workouts.push(workout('deleted','23','a',true));
   find(update,'yes').increaseWeightNext=false;find(update,'yes').date='2026-12-29';
   find(update,'yes').sets[0].reps++;
   if(version===8)delete find(update,'no').increaseWeightNext;else find(update,'no').increaseWeightNext=true;
   find(update,'absent').increaseWeightNext=true;
   find(update,'changed').increaseWeightNext=true;
   update.workouts=update.workouts.filter(w=>w.id!=='legacy-new');
   update.workouts.push(workout('legacy-new','25','b',true));
   const previousReps=find(update,'yes').sets[0].reps;
   cloud=await write(update,version);
   assert.equal(field(cloud,'yes'),true,String(version));assert.equal(field(cloud,'no'),false,String(version));
   assert.equal(field(cloud,'absent'),undefined);assert.equal(field(cloud,'changed'),undefined);
   assert.equal(field(cloud,'legacy-new'),undefined);
   if(version===9)assert.equal(find(cloud,'deleted'),undefined);
   else assert.equal(field(cloud,'deleted'),undefined); // deleted ID re-used: no resurrected metadata
   assert.equal(find(cloud,'yes').date,'2026-12-29');assert.equal(find(cloud,'yes').sets[0].reps,previousReps);
   assert.equal(find(cloud,'changed').exerciseId,'b');
   assert.equal(cloud.exercises[0].weightStepKg,.5);assert.deepEqual(cloud.exercises[0].executionMarkers,[]);
 }
 // Explicit false is authoritative in schema10; a stale baseRevision
 // cannot overwrite that update. Current data is returned only to this user.
 update=structuredClone(cloud);find(update,'yes').increaseWeightNext=false;find(update,'no').increaseWeightNext=true;
 cloud=await write(update);
 assert.equal(field(cloud,'yes'),false);assert.equal(field(cloud,'no'),true);
 const conflict=await put(markedSnapshot,rev-1,10);
 assert.equal(conflict.status,409);assert.equal(conflict.data.revision,rev);
 assert.equal(field(conflict.data.data,'yes'),false);assert.equal(field(conflict.data.data,'no'),true);
 assert.deepEqual(await get(),cloud);
 // A v9 restore of older actual workout values must preserve explicit
 // current reminders for stable exercise-log identities.
 cloud=await restoreTo(markedRevision,9);
 assert.equal(field(cloud,'yes'),false);assert.equal(field(cloud,'no'),true);
 assert.equal(field(cloud,'deleted'),undefined);
 assert.equal(find(cloud,'yes').date,find(markedSnapshot,'yes').date);
 assert.deepEqual(find(cloud,'yes').sets,find(markedSnapshot,'yes').sets);
 // A v10 restore is an exact authenticated snapshot, including the
 // original absence. It cannot inherit flags from the current revision.
 cloud=await restoreTo(absentRevision,10);
 assert.deepEqual(cloud,absentSnapshot);
 // Legacy restore of a source that did contain flags cannot inject flags
 // into matching workouts which currently have no reminder.
 cloud=await restoreTo(markedRevision,11);
 assert.ok(cloud.workouts.every(w=>!Object.hasOwn(w,'increaseWeightNext')));
 // Modern restore deliberately recovers true/false and all other data.
 cloud=await restoreTo(markedRevision,10);
 assert.deepEqual(cloud,markedSnapshot);
 const primary=sqlite.prepare('SELECT data,revision,typeof(data) AS t FROM sync_data').get();
 assert.equal(primary.revision,rev);assert.equal(primary.t,'blob');
 assert.equal(Buffer.from(primary.data).subarray(0,4).toString(),'GLG1');
 assert.equal(Buffer.from(primary.data).includes('increaseWeightNext'),false);
 for(const row of sqlite.prepare('SELECT data,typeof(data) AS t FROM sync_versions').all()){
   assert.equal(row.t,'blob');const bytes=Buffer.from(row.data);
   assert.equal(bytes.subarray(0,4).toString(),'GLG1');
   assert.equal(bytes.includes('increaseWeightNext'),false);assert.equal(bytes.includes(note),false);
 }
 const listing=await send('/sync/backups',{token});assert.equal(listing.status,200);
 assert.equal(JSON.stringify(listing.data).includes(note),false);
 assert.equal(JSON.stringify(listing.data).includes('increaseWeightNext'),false);
 console.log('PASS schema10 optional strict boolean, explicit false/absence, legacy writes/restores, v8/v9 authority, stable exercise identity, deletion, conflict, exact encrypted backup/restore');
}finally{h.close();}
