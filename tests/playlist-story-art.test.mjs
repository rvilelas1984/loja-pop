// Playlists especiais · story image helpers: teacher filter, ordering, pagination and the weekly rotation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

vm.runInThisContext(readFileSync(new URL('../playlist-story-art.js',import.meta.url),'utf8'));
const PS=globalThis.PlaylistStory;
const list=[
 {class_name:'Ludmilla',class_date:'2026-12-03',class_time:'20:15',teacher_name:'Douglas',rhythm:'Funk',artists:'Ludmilla'},
 {class_name:'Ludmilla',class_date:'2026-12-03',class_time:'18:15',teacher_name:'Douglas',rhythm:'Funk',artists:'Ludmilla'},
 {class_name:'Rock',class_date:'2026-12-08',class_time:'19:30',teacher_name:'Rafa',evo_teacher:'Robinho',rhythm:'Rock',artists:'Skank'}];

assert.deepEqual(PS.teachersOf(list),[{name:'Douglas',count:2},{name:'Robinho',count:1}],'teacher shown in EVO wins');
assert.equal(PS.byTeacher(list,'').length,3,'"Todos" keeps every class');
assert.equal(PS.byTeacher(list,'Douglas').length,2);
assert.equal(PS.byTeacher(list,'Robinho')[0].class_name,'Rock');
assert.equal(PS.byTeacher(list,'Ninguém').length,0);
assert.deepEqual(PS.sortList(list).map(t=>t.class_time),['18:15','20:15','19:30'],'ordered by date and time');
assert.equal(PS.mainTitle(PS.byTeacher(list,'Douglas')),'Ludmilla');
assert.equal(PS.mainTitle(list),'Playlists especiais');
assert.equal(PS.mainTitle([{class_name:'Pagode Pop',rhythm:'Pagode & Samba',artists:'Thiaguinho, Exaltasamba'},{class_name:'Pagode Pop',rhythm:'Pagode & Samba',artists:'Péricles'}]),'Pagode Pop','class name is the highlight');
assert.equal(PS.MODELS.length,15);
assert.equal(PS.pageCount(list,'hero'),3,'one class per image');
assert.equal(PS.pageCount(list,'cards'),1);
const w=PS.weekCombo('2026-12-03');
assert.deepEqual(PS.weekCombo('2026-12-06'),w,'same week, same combination');
assert.notDeepEqual(PS.weekCombo('2026-12-10'),w,'next week changes');
assert.ok(PS.MODELS.some(m=>m.id===w.model)&&(w.pal==='auto'||PS.PALS.some(p=>p.id===w.pal)));
console.log('playlist-story-art ok');
