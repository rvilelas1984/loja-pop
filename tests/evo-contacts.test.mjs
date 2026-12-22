// Contatos do cadastro EVO: formato lista e formato antigo {email, phone} viram a mesma lista.
import assert from 'node:assert/strict';
import {evoContacts} from '../lib/evo-contacts.mjs';
import {phoneFrom} from '../lib/journey-data.mjs';
import {cellPhone} from '../lib/birthday-whatsapp.mjs';
const list=[{contactType:'Cellphone',description:'(21) 98888-1111'},{contactType:'E-mail',description:'a@b.c'}];
assert.deepEqual(evoContacts(JSON.stringify(list)),list,'lista fica igual');
assert.deepEqual(evoContacts(JSON.stringify({email:'a@b.c',phone:'55 (21) 98888-1111'})),[{contactType:'Cellphone',description:'21988881111'},{contactType:'E-mail',description:'a@b.c'}]);
assert.deepEqual(evoContacts({phone:'(21) 98888-1111, 55 (21) 98888-1111'}),[{contactType:'Cellphone',description:'21988881111'}],'repetido vira um');
assert.equal(evoContacts({phone:'21988881111, 21977772222'}).length,2,'dois números diferentes continuam dois');
assert.deepEqual(evoContacts({email:'',phone:''}),[]);
assert.deepEqual(evoContacts('lixo'),[]);assert.deepEqual(evoContacts(null),[]);
// Quem usa: jornada/faltas e aniversário.
assert.equal(phoneFrom(JSON.stringify({email:'x',phone:'(21) 98888-1111, 55 (21) 98888-1111'})),'5521988881111');
assert.equal(phoneFrom(JSON.stringify(list)),'5521988881111');
assert.ok(String(cellPhone(JSON.stringify({email:'x',phone:'55 21 98888-1111'}))).endsWith('21988881111'));
console.log('PASS evo-contacts');
