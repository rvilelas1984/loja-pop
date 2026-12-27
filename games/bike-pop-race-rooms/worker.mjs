// Bike Pop Race · salas ao vivo (WebSocket). Uma sala = um Durable Object, pelo código de 4 letras.
// Até MAX_PLAYERS pessoas por sala. Protocolo (JSON): cliente → hello{name,sex} · cfg{mode,goal,dur,bots} (só o dono) · start (só o dono) · st{d,kmh,fin} · ping{t}
//                   servidor → lobby{you,host,players,cfg,phase} · start{at,seed,cfg,players} · st{id,d,kmh,fin} · left{id} · pong{t,s} · err{msg}
// Sem banco: o estado vive na memória da sala e some quando todos saem.
export const MAX_PLAYERS = 8;
export const CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
const MODES = { distance: [200, 500, 1000], time: [30, 60] };

export function cleanName(v) { return String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 18) || 'Ciclista'; }
export function cleanCfg(c) {
  // Bike de Força (cabo de guerra): 1 contra 1, sem bots
  if (c?.mode === 'forca') return { mode: 'forca', goal: 500, dur: 60, bots: 0 };
  const mode = c?.mode === 'time' ? 'time' : 'distance';
  const goal = MODES.distance.includes(Number(c?.goal)) ? Number(c.goal) : 500;
  const dur = MODES.time.includes(Number(c?.dur)) ? Number(c.dur) : 30;
  const bots = [0, 3, 5, 7].includes(Number(c?.bots)) ? Number(c.bots) : 0;
  return { mode, goal, dur, bots };
}
const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/' || url.pathname === '/health') return new Response(JSON.stringify({ ok: true, game: 'bike-pop-race' }), { headers: { 'content-type': 'application/json', ...cors } });
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]{4})$/);
    if (!m) return new Response('not found', { status: 404, headers: cors });
    const code = m[1].toUpperCase();
    if (!CODE_RE.test(code)) return new Response('código inválido', { status: 400, headers: cors });
    if (req.headers.get('upgrade') !== 'websocket') return new Response('use websocket', { status: 426, headers: cors });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  }
};

export class Room {
  constructor(state) { this.state = state; this.players = new Map(); this.host = null; this.cfg = cleanCfg({}); this.phase = 'lobby'; this.seq = 0; }
  async fetch(req) {
    if (this.players.size >= MAX_PLAYERS) return new Response('sala cheia', { status: 409 });
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    server.accept();
    const id = 'p' + (++this.seq); const p = { id, ws: server, name: 'Ciclista', sex: 'm', joined: false };
    this.players.set(id, p);
    server.addEventListener('message', e => this.onMsg(p, e.data));
    const bye = () => this.onLeave(p);
    server.addEventListener('close', bye); server.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: client });
  }
  send(p, o) { try { p.ws.send(JSON.stringify(o)); } catch (e) { } }
  all(o, except) { for (const p of this.players.values()) if (p.joined && p !== except) this.send(p, o); }
  list() { return [...this.players.values()].filter(p => p.joined).map(p => ({ id: p.id, name: p.name, sex: p.sex })); }
  lobby() { for (const p of this.players.values()) if (p.joined) this.send(p, { type: 'lobby', you: p.id, host: this.host, players: this.list(), cfg: this.cfg, phase: this.phase }); }
  onMsg(p, raw) {
    if (typeof raw !== 'string' || raw.length > 2000) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.type === 'ping') return this.send(p, { type: 'pong', t: m.t, s: Date.now() });
    if (m.type === 'hello') {
      p.name = cleanName(m.name); p.sex = m.sex === 'f' ? 'f' : 'm'; p.joined = true;
      if (!this.host || !this.players.get(this.host)?.joined) this.host = p.id;
      if (m.cfg && this.host === p.id) this.cfg = cleanCfg(m.cfg);
      return this.lobby();
    }
    if (!p.joined) return;
    if (m.type === 'cfg' && p.id === this.host && this.phase !== 'race') { this.cfg = cleanCfg(m.cfg); return this.lobby(); }
    if (m.type === 'start' && p.id === this.host) {
      if (this.list().length < 2) return this.send(p, { type: 'err', msg: 'Espere seu amigo entrar na sala.' });
      if (this.cfg.mode === 'forca' && this.list().length > 2) return this.send(p, { type: 'err', msg: 'O Bike de Força é 1 contra 1: a sala precisa ter só 2 pessoas.' });
      this.phase = 'race';
      const at = Date.now() + 4500, seed = (Math.random() * 2 ** 31) | 0;
      return this.all({ type: 'start', at, seed, cfg: this.cfg, players: this.list() });
    }
    if (m.type === 'st' && this.phase === 'race') {
      const d = num(m.d, -50, 100000), kmh = num(m.kmh, 0, 120), fin = m.fin == null ? null : num(m.fin, 0, 3600);
      if (d == null || kmh == null) return;
      return this.all({ type: 'st', id: p.id, d, kmh, fin }, p);
    }
    if (m.type === 'end' && p.id === this.host) { this.phase = 'lobby'; return this.lobby(); }
  }
  onLeave(p) {
    if (!this.players.has(p.id)) return;
    this.players.delete(p.id);
    if (this.host === p.id) this.host = this.list()[0]?.id ?? null;
    if (!this.list().length) { this.phase = 'lobby'; return; }
    this.all({ type: 'left', id: p.id }); this.lobby();
  }
}
