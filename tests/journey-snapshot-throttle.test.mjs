import assert from 'node:assert/strict';
import {needsSnapshot,SNAPSHOT_EVERY_MIN} from '../lib/journey-engine.mjs';
// The heavy student snapshot is rebuilt every few minutes, not every minute (D1 read cost).
const at=m=>new Date(Date.UTC(2026,11,10,12,m,20));
assert.equal(SNAPSHOT_EVERY_MIN,5);
assert.deepEqual([0,1,2,3,4,5,6,10].map(m=>needsSnapshot({now:at(m)})),[true,false,false,false,false,true,false,true]);
// A minute with a send to process (scheduled slot, "Enviar agora", retry) always gets a fresh snapshot.
assert.equal(needsSnapshot({now:at(3),busy:true}),true);
assert.equal(needsSnapshot({now:at(3),force:true}),true);
const perDay=[...Array(1440).keys()].filter(m=>needsSnapshot({now:new Date(Date.UTC(2026,11,10,0,m))})).length;
assert.equal(perDay,288,'288 snapshots a day instead of 1440');
console.log('journey snapshot throttle tests passed');
