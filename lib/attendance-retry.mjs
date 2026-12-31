// Repescagem automática da sincronização de presenças (usada pelo cron do club-pop-worker).
export const ATTENDANCE_RETRY_MAX=4,ATTENDANCE_RETRY_BASE_MIN=20,ATTENDANCE_RETRY_DAYS=3;
export const attendanceRetryable=err=>/HTTP_(429|5\d\d)\b|fetch|network|timeout|timed out/i.test(String(err||''));
export function attendanceRetryPlan(rows,today,nowMs){
 const byDate=new Map();
 for(const r of rows){let d={};try{d=JSON.parse(r.detail||'{}')}catch{}const date=String(d.date||String(r.scheduled_minute).slice(0,10));if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>=today)continue;
  if(!byDate.has(date))byDate.set(date,[]);byDate.get(date).push({...r,d,at:Date.parse(String(r.updated_at).replace(' ','T')+'Z')||0});}
 const plan=[];
 for(const [date,list] of byDate){
  list.sort((a,b)=>a.at-b.at);const last=list[list.length-1];
  if(last.status!=='failed'||!attendanceRetryable(last.d.error))continue;
  const tries=list.filter(r=>String(r.scheduled_minute).includes('-retry-')).length;if(tries>=ATTENDANCE_RETRY_MAX)continue;
  if(nowMs-last.at<ATTENDANCE_RETRY_BASE_MIN*2**tries*6e4)continue;
  plan.push({date,key:date+'-retry-'+(tries+1)});
 }
 return plan.sort((a,b)=>a.date.localeCompare(b.date)).slice(0,1);
}
