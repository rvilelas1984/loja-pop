// Bike broke mid-class: the student moves their own check-in to another free bike.
// The tablet polls participants every 10 s; when a student's bike changes during
// the class it keeps their accumulated distance, calories and time and starts
// reading the new bike (PopSession.merge), so the workout continues.
export async function switchBike(db,{unit,memberId,classId,number}){
 if(unit!=='bike')return {status:400,error:'TROCA_EXCLUSIVA_BIKE'};
 const manual=/^manual-([1-9]\d*)$/.exec(String(classId||''));
 if((!manual&&!/^\d+$/.test(String(classId||'')))||!/^\d{1,6}$/.test(String(number||'')))return {status:400,error:'DADOS_INVALIDOS'};
 // Only the student's own active check-in in this class can be moved.
 const current=await db.prepare(`SELECT a.session_id,a.device_id,d.reference_number,d.bike_number,s.status FROM pop_live_session_devices a
  JOIN pop_live_sessions s ON s.id=a.session_id JOIN pop_live_devices d ON d.id=a.device_id
  WHERE a.member_id=? AND s.unit='bike' AND s.status IN ('planned','running') AND ${manual?"s.source='manual' AND s.id=?":"s.source='d1' AND s.source_class_id=?"}
  ORDER BY a.session_id DESC LIMIT 1`).bind(String(memberId),manual?Number(manual[1]):String(classId)).first();
 if(!current)return {status:409,error:'CHECKIN_NAO_ENCONTRADO'};
 const target=await db.prepare("SELECT id,reference_number,bike_number FROM pop_live_devices WHERE reference_number=? AND device_type='cadence' AND active=1 AND unit_bike=1").bind(String(number)).first();
 if(!target)return {status:404,error:'DISPOSITIVO_NAO_CADASTRADO'};
 if(Number(target.id)===Number(current.device_id))return {status:200,ok:true,unchanged:true,session_id:current.session_id,device_number:String(target.reference_number),bike:String(target.bike_number||target.reference_number)};
 let moved;
 try{moved=await db.prepare(`UPDATE pop_live_session_devices SET device_id=?,connected_at=CURRENT_TIMESTAMP
  WHERE session_id=? AND member_id=? AND device_id=? AND NOT EXISTS(SELECT 1 FROM pop_live_session_devices WHERE session_id=? AND device_id=?)`)
  .bind(target.id,current.session_id,String(memberId),current.device_id,current.session_id,target.id).run();}
 catch(e){if(/UNIQUE|constraint/i.test(String(e?.message)))return {status:409,error:'BIKE_OCUPADA'};throw e}
 if(!moved.meta?.changes)return {status:409,error:'BIKE_OCUPADA'};
 return {status:200,ok:true,session_id:current.session_id,device_number:String(target.reference_number),bike:String(target.bike_number||target.reference_number),previous_bike:String(current.bike_number||current.reference_number)};
}
