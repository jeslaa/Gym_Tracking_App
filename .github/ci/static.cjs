'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const root = require('./root.cjs');
const read = f=>fs.readFileSync(path.join(root,f),'utf8');
const app = read('app.js'), html = read('index.html'), sw = read('sw.js');
const appVersion = app.match(/\bAPP_VERSION\s*=\s*['"](\d+)['"]/)?.[1];
const cacheVersion = sw.match(/\bCACHE\s*=\s*['"]gymlogg-v(\d+)['"]/)?.[1];
assert.ok(appVersion, 'app version undefined');
assert.equal(cacheVersion,appVersion,'service worker cache version differs from app');
const list = sw.match(/\bPRECACHE\s*=\s*\[([^\]]+)\]/s)?.[1];
assert.ok(list,'precache list missing');
const precache = [...list.matchAll(/['"]([^'"]+)['"]/g)].map(m=>m[1]);
assert.equal(new Set(precache).size,precache.length,'duplicate precache item');
for (const required of ['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png'])assert.ok(precache.includes(required), 'missing precache '+required);
const references = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi)].map(m=>m[1]).filter(x=>!x.includes('://')&&!x.startsWith('data:'));
const versioned = references.filter(x=>/\.(?:js|css)(?:\?|$)/.test(x));
for(const ref of versioned){
  assert.match(ref,new RegExp('\\?v='+appVersion+'$'),'stale version: '+ref);
  assert.ok(precache.includes(ref),'asset missing from service worker: '+ref);
}
for (const ref of precache) {
  if(ref==='./')continue;
  const file=ref.split('?')[0];assert.ok(fs.existsSync(path.join(root,file)), 'missing precache asset '+file);
  if(/\.(?:js|css)$/.test(file))assert.ok(versioned.includes(ref),'orphan/stale precache '+ref);
}
const manifest=JSON.parse(read('manifest.webmanifest'));
for(const icon of manifest.icons||[])assert.ok(fs.existsSync(path.join(root,icon.src)),'missing manifest icon '+icon.src);
for(const file of fs.readdirSync(root).filter(x=>x.endsWith('.js')||x.endsWith('.mjs'))){
 const result=spawnSync(process.execPath,['--check',path.join(root,file)],{encoding:'utf8'});
 assert.equal(result.status,0,'JS syntax '+file+': '+result.stderr);
}
console.log('PASS client/cache versions, all referenced/precache assets, manifest icons, JavaScript syntax');
