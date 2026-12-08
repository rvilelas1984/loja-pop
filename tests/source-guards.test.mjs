import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
// A line comment holding a literal "\n" silently comments out the code after it
// (this once disabled the Pix refund key and broke every refund).
const files=['club-pop-worker.mjs',...readdirSync('lib').filter(f=>/\.m?js$/.test(f)).map(f=>'lib/'+f),...readdirSync('api').filter(f=>/\.m?js$/.test(f)).map(f=>'api/'+f)];
for(const f of files){
 readFileSync(f,'utf8').split('\n').forEach((line,i)=>{
  if(/^\s*\/\/.*\\n\s*(\/\/|const |let |var |return |if\s*\(|await )/.test(line))assert.fail(f+':'+(i+1)+' line comment swallows code after a literal \\n');
 });
}
const w=readFileSync('club-pop-worker.mjs','utf8');
assert.ok(w.indexOf('const refundKey=')>0&&w.indexOf('const refundKey=')<w.indexOf('"X-Idempotency-Key":refundKey'),'Pix refund key declared before use');
console.log('source guard tests passed');
