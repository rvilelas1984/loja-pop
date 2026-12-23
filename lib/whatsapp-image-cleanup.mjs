// Limpeza das imagens de parabéns enviadas por WhatsApp (vencedores do Pop Live e Missão Fidelidade).
// Elas só precisam existir até o ChatPro/WhatsApp baixarem a imagem; depois de KEEP_DAYS são apagadas
// do armazenamento de mídia (R2). Roda uma vez por dia, pelo cron. Não usa o banco D1.
export const WHATSAPP_IMAGE_PREFIXES = ['pop-live-win/', 'loyalty-wa/'];
export const WHATSAPP_IMAGE_KEEP_DAYS = 7;
export async function cleanupWhatsappImages(bucket, { now = Date.now(), days = WHATSAPP_IMAGE_KEEP_DAYS, prefixes = WHATSAPP_IMAGE_PREFIXES, maxPages = 20 } = {}) {
  if (!bucket) return { ok: false, deleted: 0 };
  const limit = now - days * 86400000; let deleted = 0, kept = 0;
  for (const prefix of prefixes) {
    let cursor, pages = 0;
    do {
      const r = await bucket.list({ prefix, cursor, limit: 1000 });
      const old = (r.objects || []).filter(o => +new Date(o.uploaded) < limit).map(o => o.key);
      kept += (r.objects || []).length - old.length;
      for (let i = 0; i < old.length; i += 1000) { await bucket.delete(old.slice(i, i + 1000)); deleted += Math.min(1000, old.length - i); }
      cursor = r.truncated ? r.cursor : undefined;
    } while (cursor && ++pages < maxPages);
  }
  return { ok: true, deleted, kept };
}
