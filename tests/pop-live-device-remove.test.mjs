import assert from "node:assert/strict";
import {removePopLiveDevice} from "../lib/pop-live-device-remove.mjs";
function fakeDb({fk}){const calls=[];return{calls,prepare(sql){return{bind(...a){return{async run(){calls.push(sql);
  if(sql.startsWith("DELETE")){if(fk)throw Error("D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT");return{meta:{changes:1}}}
  if(sql.startsWith("ALTER"))throw Error("duplicate column name: removed_at");
  return{meta:{changes:1}}}}},async run(){calls.push(sql);if(sql.startsWith("ALTER"))throw Error("duplicate column name: removed_at");return{}}}}}}
{const db=fakeDb({fk:false});const r=await removePopLiveDevice(db,5);assert.deepEqual(r,{ok:true,deleted:1});assert.equal(db.calls.length,1)}
{const db=fakeDb({fk:true});const r=await removePopLiveDevice(db,37);assert.equal(r.deleted,1);assert.equal(r.archived,true);
 const upd=db.calls.find(c=>c.startsWith("UPDATE"));assert.match(upd,/active=0/);assert.match(upd,/removed_at=CURRENT_TIMESTAMP/);assert.match(upd,/removido #/)}
{const db={prepare(){return{bind(){return{async run(){throw Error("other failure")}}}}}};await assert.rejects(removePopLiveDevice(db,1),/other failure/)}
console.log("pop-live-device-remove ok");
