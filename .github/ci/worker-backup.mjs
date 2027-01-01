import {makeWorker,randomPassword} from './worker-backup-harness.mjs';
import {randomBytes,randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
const w=makeWorker();
try{const {send,sqlite,messages,env}=w;
const key=env.SYNC_ENCRYPTION_KEY, now=new Date().toISOString(),day=now.slice(0,10);
const post=(path,body,token)=>send(path,{method:'POST',body,token});
async function user(verify=true){
 const email=randomUUID()+'@example.invalid',password=randomPassword();const i=messages.length;
 assert.equal((await post('/auth/register',{email,password})).status,202);
 if(verify)assert.equal((await post('/auth/verify/confirm',{token:messages[i].textContent.match(/token=([\w-]+)/)[1]})).status,200);
 const login=await post('/auth/login',{email,password});assert.equal(login.status,200);return {id:login.data.user.id,token:login.data.token,password};
}
const a=await user(),b=await user(),unverified=await user(false);
assert.equal((await send('/health/encryption')).status,404);
assert.equal((await send('/sync/backups')).status,401);
assert.equal((await send('/sync/backups',{token:unverified.token})).status,403);
assert.equal((await post('/sync/restore',{confirm:true,baseRevision:0,sourceRevision:1,currentPassword:unverified.password},unverified.token)).status,403);
const marker='PRIVATE_TEST_'+randomUUID();
const original={exercises:[{id:'ex',name:marker,muscle:'Bröst',loadType:'external',secondaryMuscles:['Axlar'],createdAt:now}],workouts:[{id:'w',exerciseId:'ex',date:day,sets:[{reps:8,weight:75,rir:0,restSeconds:0}],primaryMuscle:'Bröst',secondaryMuscles:['Axlar'],loadType:'external'}],templates:[],bodyWeights:[{id:'bw',date:day,weight:61.95}],trainingPhases:[{id:'p',name:'Bulk',startDate:day,createdAt:now,updatedAt:now}],cardioEntries:[{id:'c',date:day,activity:'bike',durationMinutes:10,planId:'cp',templateId:'t',templateName:'Old name',createdAt:now,updatedAt:now}],cardioPlans:[{id:'cp',activity:'bike',weekdays:[],templateIds:['t'],templateDays:[{templateId:'t',weekdays:[1]}],createdAt:now,updatedAt:now}]};
const seed=sqlite.prepare('INSERT INTO sync_data (user_id,data,revision,updated_at) VALUES(?,?,?,?)');
seed.run(a.id,JSON.stringify(original),1,now);seed.run(b.id,JSON.stringify(original),50,now);
const row=id=>sqlite.prepare('SELECT data,revision,updated_at,typeof(data) AS type FROM sync_data WHERE user_id=?').get(id);
const versions=id=>sqlite.prepare('SELECT revision,data,typeof(data) AS type FROM sync_versions WHERE user_id=? ORDER BY revision').all(id);
const dailies=id=>sqlite.prepare('SELECT day,revision FROM sync_daily WHERE user_id=? ORDER BY day').all(id);
const sync=(u,revision,data=original,version=7)=>send('/sync',{method:'PUT',body:{data,baseRevision:revision,dataSchemaVersion:version},token:u.token});
const get=u=>send('/sync',{token:u.token});
const list=u=>send('/sync/backups',{token:u.token});
const restore=(u,sourceRevision,baseRevision,password=u.password)=>post('/sync/restore',{sourceRevision,baseRevision,currentPassword:password,confirm:true},u.token);
async function cron(when=Date.now()){let task;await w.worker.scheduled({scheduledTime:when},env,{waitUntil(p){task=p}});await task;}
assert.equal((await get(a)).data.data.exercises[0].name,marker);assert.equal(row(a.id).type,'text');
await cron();assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_versions').get().n,1);
assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_backup_runs').get().n,0,'incomplete backup never marks daily done');
await cron();assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_versions').get().n,2);assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_daily').get().n,2);
await cron();assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_daily').get().n,2);
let old=versions(a.id)[0];assert.equal(old.type,'blob');assert.equal(Buffer.from(old.data).subarray(0,4).toString(),'GLG1');assert.ok(!Buffer.from(old.data).includes(marker));
const v6=structuredClone(original);delete v6.cardioPlans[0].templateDays;v6.workouts[0].sets[0].reps=9;
assert.equal((await sync(a,1,v6,6)).status,200);assert.equal(row(a.id).type,'text','stage A primary legacy-readable');assert.equal(row(a.id).revision,2);assert.equal(versions(a.id).length,2);
assert.deepEqual((await get(a)).data.data.cardioPlans[0].templateDays,[{templateId:'t',weekdays:[1]}]);
const listing=await list(a);assert.deepEqual(listing.data.items.map(x=>x.revision),[2,1]);assert.equal(listing.data.currentRevision,2);assert.deepEqual(listing.data.items[1].days,[day]);assert.ok(!JSON.stringify(listing.data).includes(marker));assert.ok(!JSON.stringify(listing.data).includes(b.id));
assert.deepEqual((await list(b)).data.items.map(x=>x.revision),[50]);
assert.equal((await restore(a,50,2)).status,404,'cross-user source inaccessible');
assert.equal((await restore(a,1,1)).status,409,'stale restore revision');
assert.equal((await restore(a,1,2,randomPassword())).status,403,'wrong password');
assert.equal((await restore(a,1,2)).status,200);assert.equal((await get(a)).data.data.bodyWeights[0].weight,61.95);assert.equal(row(a.id).revision,3);assert.equal((await get(a)).data.data.workouts[0].sets[0].reps,8);assert.equal(row(a.id).type,'text');
w.failBatchAfter(1);const before=versions(a.id).length;assert.equal((await sync(a,3)).status,500);assert.equal(row(a.id).revision,3);assert.equal(versions(a.id).length,before,'batch rollback new snapshot+primary');
const concurrent=await Promise.all([sync(a,3),sync(a,3)]);assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,409]);assert.equal(row(a.id).revision,4);
env.SYNC_ENCRYPTION_KEY=randomBytes(32).toString('base64');assert.equal((await sync(a,4)).status,500);assert.equal(row(a.id).revision,4);delete env.SYNC_ENCRYPTION_KEY;assert.equal((await sync(a,4)).status,500);assert.equal(row(a.id).revision,4);env.SYNC_ENCRYPTION_KEY=key;
w.setStageB();w.setBlobArrays(true);
await cron();await cron();assert.equal(row(a.id).type,'blob');assert.equal(row(b.id).type,'blob');assert.equal(row(a.id).revision,4);assert.equal(row(b.id).revision,50);assert.equal((await get(a)).status,200);assert.equal((await get(a)).data.data.exercises[0].name,marker);assert.ok(!Buffer.from(row(a.id).data).includes(marker));
assert.equal((await sync(a,4,v6,6)).status,200);assert.equal((await get(a)).data.data.bodyWeights[0].weight,61.95);assert.deepEqual((await get(a)).data.data.cardioPlans[0].templateDays,[{templateId:'t',weekdays:[1]}]);assert.equal(row(a.id).revision,5);const intact=Buffer.from(row(a.id).data);assert.equal(intact.subarray(0,4).toString(),'GLG1');assert.notDeepEqual(intact,Buffer.from(versions(a.id).find(x=>x.revision===4).data));
const tampered=Buffer.from(intact);tampered[tampered.length-1]^=1;sqlite.prepare('UPDATE sync_data SET data=? WHERE user_id=?').run(tampered,a.id);assert.equal((await get(a)).status,500);assert.equal((await sync(a,5)).status,500);assert.equal(row(a.id).revision,5);sqlite.prepare('UPDATE sync_data SET data=? WHERE user_id=?').run(intact,a.id);
const backup5=Buffer.from(versions(a.id).find(x=>x.revision===5).data);const badBackup=Buffer.from(backup5);badBackup[badBackup.length-1]^=1;sqlite.prepare('UPDATE sync_versions SET data=? WHERE user_id=? AND revision=5').run(badBackup,a.id);
assert.equal((await sync(a,5)).status,500,'tampered current backup blocks overwrite');assert.equal(row(a.id).revision,5);sqlite.prepare('UPDATE sync_versions SET data=? WHERE user_id=? AND revision=5').run(backup5,a.id);
env.SYNC_ENCRYPTION_KEY=randomBytes(32).toString('base64');assert.equal((await get(a)).status,500);assert.equal((await sync(a,5)).status,500);env.SYNC_ENCRYPTION_KEY=key;
const c=await user();env.SYNC_ENCRYPTION_KEY=randomBytes(32).toString('base64');assert.equal((await sync(c,0)).status,500,'wrong key blocks fresh account');assert.equal(row(c.id),undefined);env.SYNC_ENCRYPTION_KEY=key;
assert.equal((await sync(c,0)).status,200);assert.equal(row(c.id).type,'blob');
// Last 20 revision rows plus daily revision 1. Daily capture not repeated.
let rev=5;for(let i=0;i<25;i++)assert.equal((await sync(a,rev++)).status,200);
assert.equal(row(a.id).revision,rev);assert.equal(versions(a.id).length,21);assert.equal(versions(a.id)[0].revision,1);
assert.equal(dailies(a.id).length,1);assert.equal(dailies(a.id)[0].revision,1);
for(let i=1;i<=31;i++)await cron(Date.now()+i*86400000);
assert.equal(dailies(a.id).length,30);assert.equal(versions(a.id).length,20);assert.equal(dailies(a.id).every(x=>x.revision===rev),true);
// A backup selected then concurrently removed must not be restored.
const source=versions(b.id)[0].revision;w.beforeBatch(s=>s.prepare('DELETE FROM sync_versions WHERE user_id=? AND revision=?').run(b.id,source));
assert.equal((await restore(b,source,50)).status,409);assert.equal(row(b.id).revision,50);
assert.equal((await post('/auth/delete-account',{currentPassword:c.password,confirm:true},c.token)).status,200);assert.equal(row(c.id),undefined);assert.equal(versions(c.id).length,0);assert.equal(dailies(c.id).length,0);
assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
console.log('PASS stage A backfill/privacy/legacy primary, authenticated restore/CAS/rollback, stage B binary migration and schema7 preservation, wrong or tampered key/frame fail closed, retention/daily idempotency, concurrent source pruning and account cascade');

}finally{w.close();}
