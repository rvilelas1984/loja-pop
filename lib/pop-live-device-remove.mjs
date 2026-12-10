// Exclusão de sensor/relógio do Pop Live.
// Um dispositivo que já participou de aulas é referenciado pelo histórico
// (pop_live_session_devices, pop_free_rides) e o D1 bloqueia o DELETE por
// chave estrangeira. Nesse caso o dispositivo é arquivado: sai da lista e de
// todas as consultas (active=0) e o histórico das aulas fica intacto.
let removedColumnReady=false;
export async function ensureDeviceRemovedColumn(db){
  if(removedColumnReady)return;
  try{await db.prepare("ALTER TABLE pop_live_devices ADD COLUMN removed_at TEXT").run()}
  catch(e){if(!/duplicate column/i.test(String(e?.message||e)))throw e}
  removedColumnReady=true;
}
export async function removePopLiveDevice(db,id){
  try{
    const r=await db.prepare("DELETE FROM pop_live_devices WHERE id=?").bind(id).run();
    return {ok:true,deleted:r.meta?.changes||0};
  }catch(e){
    if(!/FOREIGN KEY/i.test(String(e?.message||e)))throw e;
  }
  await ensureDeviceRemovedColumn(db);
  // O fabricante ganha um sufixo porque a restrição UNIQUE(device_type,manufacturer,reference_number)
  // vale também para inativos; assim um sensor novo pode receber o mesmo número.
  const r=await db.prepare("UPDATE pop_live_devices SET active=0,removed_at=CURRENT_TIMESTAMP,manufacturer=substr(manufacturer,1,60)||' (removido #'||id||')',updated_at=CURRENT_TIMESTAMP WHERE id=? AND removed_at IS NULL").bind(id).run();
  return {ok:true,deleted:r.meta?.changes||0,archived:true};
}
// "Alterar Bike" também acerta o nº de cadastro (usado no check-in do aluno e no telão),
// quando nenhum outro dispositivo do mesmo tipo usa esse número (ativos, ou inativos com o
// mesmo fabricante, por causa da restrição UNIQUE da tabela). Se estiver ocupado, mantém o atual.
export async function syncBikeReference(db,id,bike){
  const ref=String(bike);
  const r=await db.prepare(`UPDATE pop_live_devices SET reference_number=? WHERE id=? AND reference_number<>?
    AND NOT EXISTS(SELECT 1 FROM pop_live_devices o WHERE o.id<>pop_live_devices.id AND o.device_type=pop_live_devices.device_type
      AND o.reference_number=? AND (o.active=1 OR o.manufacturer=pop_live_devices.manufacturer))`).bind(ref,id,ref,ref).run();
  return (r.meta?.changes||0)>0;
}
