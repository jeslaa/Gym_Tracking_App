import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url), root=require('./root.cjs');
const {default:worker}=await import(pathToFileURL(resolve(root,'sync-worker.js')));
export const randomPassword=()=>randomBytes(24).toString('base64url');
export const schemaSql=()=>readFileSync(resolve(root,'sync-schema.sql'),'utf8');
export function makeWorker(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(schemaSql());
 class Statement {
  constructor(sql,values=[]){this.sql=sql;this.values=values.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v);}
  bind(...v){return new Statement(this.sql,v)}
  async first(column){const row=sqlite.prepare(this.sql).get(...this.values)||null;return column&&row?row[column]:row;}
  async all(){return {results:sqlite.prepare(this.sql).all(...this.values)}}
  async run(){let r=sqlite.prepare(this.sql).run(...this.values);return {meta:{changes:Number(r.changes)}};}
 }
 const DB={prepare(sql){return new Statement(sql)},async batch(stmts){sqlite.exec('BEGIN');try{let out=[];for(const stmt of stmts)out.push(await stmt.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 // Random temporary values are generated inside this isolated test only.
 // Never load or use Cloudflare/Brevo/account credentials from environment.
 const env={DB,BREVO_API_KEY:randomPassword(),RESET_FROM_EMAIL:'test@example.invalid',SYNC_ENCRYPTION_KEY:randomBytes(32).toString('base64')};
 const messages=[];const previous=globalThis.fetch;
 let unexpected=0;
 globalThis.fetch=async (url,options)=>{
   if(String(url)==='https://api.brevo.com/v3/smtp/email'&&options?.method==='POST'){
     messages.push(JSON.parse(options.body));return new Response('{}',{status:201});
   }
   unexpected++;throw new Error('test blocked unexpected network access');
 };
 const send=async(path,{method='GET',body,token,origin='https://jeslaa.github.io',ip='192.0.2.1',headers={}}={})=>{
   const h={Origin:origin,'CF-Connecting-IP':ip,...headers};if(body!==undefined)h['Content-Type']='application/json';if(token)h.Authorization='Bearer '+token;
   const pending=[];const result=await worker.fetch(new Request('https://example.invalid'+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)}),env,{waitUntil(p){pending.push(p)}});
   await Promise.all(pending);const text=await result.text();
   return {status:result.status,data:text?JSON.parse(text):null,headers:Object.fromEntries(result.headers)};
 };
 function close(){globalThis.fetch=previous;sqlite.close();assert.equal(unexpected,0,'unexpected network attempts');}
 return {send,sqlite,messages,env,worker,close};
}
export function mailToken(message){const token=message?.textContent?.match(/token=([\w-]+)/)?.[1];assert.ok(token,'mocked mail missing token');return token;}
