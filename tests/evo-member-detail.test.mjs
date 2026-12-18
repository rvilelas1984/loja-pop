import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchEvoMemberDetail,missingEvoFields} from '../lib/evo-member-detail.js';
const evo=responses=>{const calls=[];return {calls,fetch:async url=>{calls.push(url);const r=responses[calls.length-1];return Response.json(r.body,{status:r.status})}}};

test('detalhe OK: 1 requisição',async()=>{
 const e=evo([{status:200,body:{idMember:5,firstName:'Ana'}}]);
 const r=await fetchEvoMemberDetail(e,'5');
 assert.equal(r.ok,true);assert.equal(r.requests,1);assert.equal(r.member.firstName,'Ana');assert.equal(e.calls.length,1);
});
test('detalhe 400 sem descrição: busca pela lista (2 requisições)',async()=>{
 const e=evo([{status:400,body:{}},{status:200,body:[{idMember:7,firstName:'Outra'},{idMember:2468702,firstName:'Aluna',document:'',birthDate:null}]}]);
 const r=await fetchEvoMemberDetail(e,'2468702');
 assert.equal(r.ok,true);assert.equal(r.requests,2);assert.equal(r.source,'lista');assert.equal(r.member.idMember,2468702);
 assert.match(e.calls[1],/\/api\/v2\/members\?idsMembers=2468702&/);
 assert.deepEqual(missingEvoFields(r.member),['cpf','birth_date','last_name']);
});
test('lista sem o ID: diz para conferir o número',async()=>{
 const r=await fetchEvoMemberDetail(evo([{status:400,body:{}},{status:200,body:{data:[]}}]),'99');
 assert.equal(r.ok,false);assert.equal(r.error,'ID_NAO_ENCONTRADO_NA_EVO');assert.equal(r.status,404);assert.match(r.diagnostic,/Confira o número/);
});
test('erro 500 no detalhe não tenta a lista',async()=>{
 const e=evo([{status:500,body:{message:'falha'}}]);
 const r=await fetchEvoMemberDetail(e,'5');
 assert.equal(r.ok,false);assert.equal(r.error,'EVO_ALUNO_HTTP_500');assert.equal(r.diagnostic,'falha');assert.equal(e.calls.length,1);
});
test('cadastro completo: nada falta',()=>{
 assert.deepEqual(missingEvoFields({document:'529.982.247-25',birthDate:'1990-01-01T00:00:00',lastName:'Lima'}),[]);
});
