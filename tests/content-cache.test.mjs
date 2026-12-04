// Leitura pública do conteúdo (alunos) usa cache do CDN; leitura do admin continua sem cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/content.js';
const mkRes=()=>{const r={headers:{},status(c){r.code=c;return r},setHeader(k,v){r.headers[k.toLowerCase()]=v;return r},send(b){r.body=b;return r}};return r};
test('pub=1 é cacheável por 60s e sem pub continua no-store',async()=>{
 const saved=globalThis.fetch;globalThis.fetch=async()=>Response.json({ok:true,content:{products:[{id:'a'}]}});
 try{
  const a=mkRes();await handler({method:'GET',query:{pub:'1'},headers:{}},a);
  assert.equal(a.code,200);assert.match(a.headers['cache-control'],/s-maxage=60/);assert.deepEqual(JSON.parse(a.body),{products:[{id:'a'}]});
  const b=mkRes();await handler({method:'GET',query:{},headers:{}},b);
  assert.equal(b.headers['cache-control'],'no-store');
 }finally{globalThis.fetch=saved}
});
