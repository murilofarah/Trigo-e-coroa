{
const R = window.Regras;
const $ = (s) => document.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('pt-BR');
const clone = (o) => JSON.parse(JSON.stringify(o));
const rnd = Math.random;
const ANO0 = 1400;

let db = null, uid = null, online = false, p2p = false;
let code = null, g = null, unsub = null, d = null, ver = null, msg = '', aviso = '', confirmar = null;
let carregando = false, timer = null;

// ---------- armazenamento ----------
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function guardarLocal() { if (!code || !g) return; const all = ls.get('tc-jogos') || {}; all[code] = g; ls.set('tc-jogos', all); }

// ----- modo conexão direta (PeerJS): o aparelho do anfitrião guarda a partida -----
const PREF = 'trigocoroa-v1-';
let peer = null, conns = [], hostConn = null, souHost = false;
function novoPeer(id) {
  return new Promise((res, rej) => {
    const p = id ? new window.Peer(id, window.P2P_CFG || {}) : new window.Peer(window.P2P_CFG || {});
    p.on('open', () => res(p));
    p.on('error', (e) => rej(e));
  });
}
async function iniciarHost(c) {
  if (peer && !peer.destroyed && souHost && peer.id === PREF + c) { if (peer.disconnected) peer.reconnect(); return; }
  if (peer) try { peer.destroy(); } catch {}
  let erro;
  for (let i = 0; i < 12; i++) {
    try { peer = await novoPeer(PREF + c); erro = null; break; }
    catch (e) { erro = e; if (e.type !== 'unavailable-id') break; await espera(3000); }
  }
  if (erro) throw erro;
  souHost = true; conns = [];
  peer.on('disconnected', () => setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch {} }, 2000));
  peer.on('connection', (conn) => {
    conn.on('open', () => { conns.push(conn); if (g) conn.send({ t: 'state', g }); });
    conn.on('data', (m) => mensagemHost(conn, m));
    conn.on('close', () => { conns = conns.filter((x) => x !== conn); });
  });
}
function transmitir() { for (const c of conns) try { if (c.open) c.send({ t: 'state', g }); } catch {} }
function mensagemHost(conn, m) {
  if (!g || !m) return;
  if (m.t === 'ola') conn.send({ t: 'state', g });
  else if (m.t === 'ping') { conn.send({ t: 'pong', rev: g.rev || 0 }); if ((m.rev || 0) < (g.rev || 0)) conn.send({ t: 'state', g }); }
  else if (m.t === 'set' && m.g) {
    if ((m.g.rev || 0) > (g.rev || 0)) { g = m.g; guardarLocal(); render(); transmitir(); }
    else if (m.g.rev === g.rev && JSON.stringify(m.g) === JSON.stringify(g)) conn.send({ t: 'state', g });
    else conn.send({ t: 'state', g, rejeitado: m.g.rev });
  } else if (m.t === 'join' && m.j) {
    const r = aplicarEntrada(clone(g), m.j);
    if (r.erro) conn.send({ t: 'erro', msg: r.erro });
    else if (r.ng) { r.ng.rev = (g.rev || 0) + 1; g = r.ng; guardarLocal(); render(); transmitir(); }
    else conn.send({ t: 'state', g });
  }
}
function conectarHost(c) {
  return new Promise(async (res, rej) => {
    try { if (!peer || peer.destroyed) { peer = await novoPeer(); peer.on('disconnected', () => { try { peer.reconnect(); } catch {} }); } } catch (e) { rej(new Error('Sem conexão com a internet.')); return; }
    souHost = false;
    const conn = peer.connect(PREF + c, { reliable: true });
    const falha = (t) => { clearTimeout(to); rej(new Error(t)); };
    const to = setTimeout(() => falha('Não achei a partida ' + c + '. O anfitrião precisa estar com o jogo aberto.'), 15000);
    peer.once('error', (e) => { if (e.type === 'peer-unavailable') falha('Não achei a partida ' + c + '. Confira o código e se o anfitrião está com o jogo aberto.'); });
    conn.on('open', () => { clearTimeout(to); hostConn = conn; ultimoContato = Date.now(); aviso = ''; enviarPendente(); res(conn); });
    conn.on('data', (m) => {
      if (hostConn === conn) ultimoContato = Date.now();
      if (m?.t === 'state' && m.g && m.g.codigo === code) {
        const pend = pendente();
        if (pend && m.rejeitado != null && m.rejeitado >= pend.rev) { limparPendente(); aviso = 'Uma jogada sua chegou atrasada e não valeu. Confira o estado atual.'; g = m.g; render(); return; }
        if (pend && (m.g.rev || 0) >= pend.rev) limparPendente();
        if (pendente()) { enviarPendente(); return; }
        if (!g || (m.g.rev || 0) >= (g.rev || 0) || m.rejeitado != null) { g = m.g; carregando = false; clearTimeout(timer); guardarLocal(); render(); }
      } else if (m?.t === 'pong') {
        const pend = pendente();
        if (pend && m.rev < pend.rev) enviarPendente();
      } else if (m?.t === 'erro') { msg = m.msg; if (!g) { code = null; carregando = false; } render(); }
    });
    conn.on('close', () => { if (hostConn !== conn) return; hostConn = null; if (code === c) { aviso = 'A conexão com o anfitrião caiu. Tentando de novo…'; render(); setTimeout(reconectar, 3000); } });
  });
}
let ultimoContato = 0;
const pendente = () => (code ? ls.get('tc-pend-' + code) : null);
function limparPendente() { if (code) ls.set('tc-pend-' + code, null); }
function enviarPendente() { const p = pendente(); if (p && hostConn?.open) try { hostConn.send({ t: 'set', g: p }); } catch {} }
setInterval(() => {
  if (!p2p || !code) return;
  if (souHost) { if (peer && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch {} return; }
  if (hostConn?.open) {
    try { hostConn.send({ t: 'ping', rev: g?.rev || 0 }); } catch {}
    if (Date.now() - ultimoContato > 15000) { const c = hostConn; hostConn = null; try { c.close(); } catch {} aviso = 'Reconectando ao anfitrião…'; render(); reconectar(); }
  } else if (!hostConn) reconectar();
}, 4000);
let reconectando = false;
async function reconectar() {
  if (reconectando) return; reconectando = true;
  try { await reconectar0(); } finally { reconectando = false; }
}
async function reconectar0() {
  if (!code || souHost || hostConn || !p2p) return;
  try { await conectarHost(code); } catch { if (!souHost && code) setTimeout(reconectar, 5000); }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !p2p || !code) return;
  if (souHost) iniciarHost(code).catch(() => {}); else reconectar();
});

let fila = Promise.resolve();
function salvar(ng) {
  ng.rev = (g?.rev || 0) + 1;
  g = clone(ng);
  render();
  const c = code, data = clone(ng);
  fila = fila.then(async () => {
    if (online) {
      try { await db.doc('jogos/' + c).set(data); }
      catch (e) {
        if (e?.code === 'unavailable') { await espera(800 + rnd() * 800); await db.doc('jogos/' + c).set(data); }
        else { aviso = 'Não foi possível salvar a jogada (' + (e?.code || 'erro') + '). Peça ao dono do jogo para te convidar como Editor.'; render(); }
      }
    } else if (p2p && !souHost) {
      guardarLocal();
      ls.set('tc-pend-' + c, data);
      if (hostConn?.open) enviarPendente();
      else { aviso = 'Sem conexão com o anfitrião: a jogada será enviada quando reconectar.'; render(); reconectar(); }
    } else { guardarLocal(); if (p2p) transmitir(); }
  }).catch(() => {});
  return fila;
}
async function lerJogo(c) {
  if (online) { const s = await db.doc('jogos/' + c).get(); return s.exists ? clone(s.data()) : null; }
  return (ls.get('tc-jogos') || {})[c] || null;
}
async function comTrava(c, fn) {
  if (!online) return fn();
  const ref = db.doc('jogos/' + c);
  for (let i = 0; i < 8; i++) {
    const l = await ref.acquire({ holder: uid, ttlMs: 6000 });
    if (l.acquired) return fn();
    await espera(700 + rnd() * 600);
  }
  throw new Error('Sala ocupada, tente de novo.');
}
// Mudança na sala (começar, adicionar jogador). Só quem guarda a partida aplica.
async function mudarSala(fn) {
  if (online) return comTrava(code, async () => { const ng = await lerJogo(code); fn(ng); await salvar(ng); });
  if (p2p && !souHost) throw new Error('Só o anfitrião pode fazer isso.');
  const ng = clone(g); fn(ng); await salvar(ng);
}
function aplicarEntrada(ng, j) {
  if (ng.jogadores.some((p) => p.uid === j.uid) && !j.extra) return {};
  if (ng.estado !== 'sala') return { erro: 'Essa partida já começou.' };
  if (ng.jogadores.length >= 4) return { erro: 'A partida já tem 4 jogadores.' };
  const usadas = ng.jogadores.map((p) => p.cidade);
  let cidade = j.cidade;
  if (!R.CIDADES.some((x) => x.id === cidade) || usadas.includes(cidade)) cidade = R.CIDADES.find((x) => !usadas.includes(x.id)).id;
  ng.jogadores.push({ uid: j.uid, nome: String(j.nome).slice(0, 18), cidade, genero: j.genero === 'f' ? 'f' : 'm', feudo: R.novoFeudo(rnd), pend: null, ultimo: null });
  return { ng };
}
async function pedirEntrada(c, j) {
  if (online) {
    await comTrava(c, async () => {
      const ng = await lerJogo(c);
      if (!ng) throw new Error('Partida não encontrada.');
      const r = aplicarEntrada(ng, j);
      if (r.erro) throw new Error(r.erro);
      if (r.ng) { code = c; g = { rev: ng.rev }; await salvar(r.ng); }
    });
  } else if (p2p && !souHost) {
    if (!hostConn?.open || code !== c) { code = c; g = null; await conectarHost(c); }
    hostConn.send({ t: 'join', j });
  } else {
    const ng = c === code && g ? clone(g) : await lerJogo(c);
    if (!ng) throw new Error('Partida não encontrada neste aparelho.');
    const r = aplicarEntrada(ng, j);
    if (r.erro) throw new Error(r.erro);
    code = c; if (r.ng) await salvar(r.ng);
  }
}
async function abrir(c) {
  code = c; g = null; if (!d || d.code !== c) d = null; ver = null; msg = ''; aviso = '';
  ls.set('tc-ultimo', c);
  try { if (location.hash !== '#' + c) history.replaceState(null, '', '#' + c); } catch {}
  if (unsub) unsub();
  carregando = true; render();
  clearTimeout(timer);
  timer = setTimeout(() => { if (carregando) { aviso = p2p ? 'Ainda tentando falar com o anfitrião. Ele precisa estar com o jogo aberto.' : 'Sem resposta do servidor ainda. Verifique a internet.'; render(); } }, 10000);
  if (online) {
    unsub = db.doc('jogos/' + c).onSnapshot((s) => {
      if (!s.metadata.fromCache) { clearTimeout(timer); aviso = ''; }
      carregando = false;
      if (!s.exists) { if (!s.metadata.fromCache) { g = null; msg = 'Partida não encontrada.'; code = null; ls.set('tc-ultimo', null); } render(); return; }
      const ng = clone(s.data());
      if (!g || (ng.rev || 0) >= (g.rev || 0)) { g = ng; render(); }
    }, (e) => { clearTimeout(timer); carregando = false; aviso = 'Conexão com a partida perdida (' + e.code + '). Recarregue a página.'; render(); });
  } else if (p2p && !ls.get('tc-host-' + c)) {
    g = (ls.get('tc-jogos') || {})[c] || null; // mostra a última cópia enquanto conecta
    if (g) carregando = false;
    render();
    try { if (hostConn?.open && hostConn.peer === PREF + c) hostConn.send({ t: 'ola' }); else await conectarHost(c); }
    catch (e) { if (code !== c) return; if (!g) { carregando = false; clearTimeout(timer); msg = e.message; code = null; render(); } else { aviso = e.message; render(); setTimeout(reconectar, 5000); } }
  } else {
    carregando = false; clearTimeout(timer);
    g = (ls.get('tc-jogos') || {})[c] || null;
    if (!g) { msg = 'Partida não encontrada neste aparelho.'; code = null; render(); return; }
    render();
    if (p2p) { try { await iniciarHost(c); } catch (e) { aviso = 'Não consegui abrir a partida para os outros (' + (e.type || e.message) + '). Verifique a internet e recarregue.'; render(); } }
  }
}
function sair() {
  if (unsub) unsub(); unsub = null;
  if (peer) { try { peer.destroy(); } catch {} peer = null; } hostConn = null; conns = []; souHost = false;
  code = null; g = null; d = null; ls.set('tc-ultimo', null);
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
  render();
}

// ---------- helpers de jogo ----------
const cid = (id) => R.CIDADES.find((c) => c.id === id) || R.CIDADES[0];
const titulo = (p) => (p.genero === 'f' ? R.TITULOS_F : R.TITULOS)[p.feudo.titulo];
const nomeP = (p) => `${titulo(p)} ${p.nome} de ${cid(p.cidade).nome}`;
const meus = () => (g ? g.jogadores.map((p, i) => (p.uid === uid ? i : -1)).filter((i) => i >= 0) : []);
const ehMinhaVez = () => g && g.estado === 'jogo' && g.jogadores[g.vez]?.uid === uid;
function addLog(ng, txt) { ng.log = [{ ano: ng.ano, txt }, ...(ng.log || [])].slice(0, 60); }

function novoCodigo() { const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < 4; i++) s += L[Math.floor(rnd() * L.length)]; return s; }

async function criar(nome, cidade, genero, anos) {
  let c = novoCodigo();
  for (let i = 0; i < 5 && (await lerJogo(c)); i++) c = novoCodigo();
  if (p2p) {
    for (let i = 0; ; i++) {
      try { await iniciarHost(c); break; }
      catch (e) { if (e.type === 'unavailable-id' && i < 4) { c = novoCodigo(); continue; } throw new Error('Não consegui criar a partida online (' + (e.type || e.message) + '). Verifique a internet.'); }
    }
    ls.set('tc-host-' + c, true);
  }
  const ng = { codigo: c, anfitriao: uid, estado: 'sala', ano: ANO0, anos, vez: 0, rev: 0,
    jogadores: [{ uid, nome, cidade, genero, feudo: R.novoFeudo(rnd), pend: null, ultimo: null }], log: [], vencedor: null };
  code = c; g = null;
  await salvar(ng);
  abrir(c);
}
async function entrar(c, nome, cidade, genero) {
  c = c.toUpperCase().replace(/[^A-Z]/g, '');
  if (c.length !== 4) throw new Error('O código tem 4 letras.');
  if (p2p && ls.get('tc-host-' + c)) { abrir(c); return; }
  if (p2p) { code = c; carregando = true; render(); }
  await pedirEntrada(c, { uid, nome, cidade, genero });
  abrir(c);
}

function rivaisDe(ng, i) { return ng.jogadores.map((p, j) => ({ feudo: p.feudo, nome: nomeP(p), j })).filter((x) => x.j !== i); }

function fecharAno(ng, i, f, liberado) {
  const p = ng.jogadores[i];
  p.feudo = f;
  const res = R.encerrarAno(f, liberado, rnd, rivaisDe(ng, i));
  p.ultimo = { ano: ng.ano, ev: [...(d && d.saqueTxt ? [d.saqueTxt] : []), ...res.ev] };
  p.pend = null;
  addLog(ng, `${nomeP(p)}: ${res.ev.filter((e) => /SUBIU|tomou|peste|fome|desert|Vitória|fracass/.test(e)).join(' ') || 'ano tranquilo.'}`);
  if (f.titulo >= 7) {
    ng.estado = 'fim'; ng.vencedor = i;
    addLog(ng, `${nomeP(p)} foi coroado(a) e venceu a partida!`);
    return;
  }
  let v = ng.vez + 1;
  if (v >= ng.jogadores.length) { v = 0; ng.ano++; }
  ng.vez = v;
  if (ng.ano >= ANO0 + ng.anos) {
    ng.estado = 'fim';
    let best = 0; ng.jogadores.forEach((q, j) => { if (R.pontos(q.feudo) > R.pontos(ng.jogadores[best].feudo)) best = j; });
    ng.vencedor = best;
    addLog(ng, `O tempo acabou. ${nomeP(ng.jogadores[best])} venceu com mais prestígio.`);
  }
}

function rolarSePreciso() {
  if (!ehMinhaVez()) return;
  const p = g.jogadores[g.vez];
  if (p.pend && p.pend.ano === g.ano) return;
  const ng = clone(g); const q = ng.jogadores[ng.vez];
  q.pend = { ...R.rolarAno(q.feudo, rnd), ano: ng.ano };
  d = null;
  salvar(ng);
}

function novoRascunho() {
  const p = g.jogadores[g.vez];
  const f = clone(p.feudo);
  return { code, ano: g.ano, vez: g.vez, fase: 0, f, base: clone(f), liberar: Math.min(f.grao, R.necessidade(f)),
    coletado: false, saqueTxt: '', saqueFeito: false, rivais: null, alvo: '' };
}

// Jogada automática (quando o anfitrião pula a vez de alguém)
function pularVez() {
  const ng = clone(g); const p = ng.jogadores[ng.vez];
  if (!p.pend || p.pend.ano !== ng.ano) p.pend = { ...R.rolarAno(p.feudo, rnd), ano: ng.ano };
  const f = clone(p.feudo);
  f.ouro += R.receitas(f).total;
  d = null;
  addLog(ng, `${nomeP(p)} teve a vez pulada pelo anfitrião.`);
  fecharAno(ng, ng.vez, f, Math.min(f.grao, R.necessidade(f)));
  salvar(ng);
}

// ---------- desenho da cidade ----------
function cidadeSVG(p) {
  const f = p.feudo, cor = cid(p.cidade).cor;
  const W = 360, H = 170;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cidade de ${esc(cid(p.cidade).nome)}">
  <defs><linearGradient id="ceu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c2a6b"/><stop offset="1" stop-color="#5a70c8"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#ceu)"/>
  <circle cx="310" cy="32" r="16" fill="#f6d57a"/>
  <path d="M0 110 Q60 70 130 100 T260 92 T360 98 V170 H0Z" fill="#3c5a2a"/>`;
  const faixas = Math.min(12, Math.round(f.terra / 2000));
  for (let i = 0; i < faixas; i++) { const x = (i * 31) % 360; s += `<rect x="${x}" y="${136 + (i % 3) * 10}" width="28" height="8" rx="2" fill="${i % 2 ? '#d9b44a' : '#c49a2c'}"/>`; }
  s += `<rect x="40" y="96" width="280" height="40" fill="#8b8fa6"/><path d="M40 96 h280" stroke="#6d7189" stroke-width="4" stroke-dasharray="8 6"/>`;
  const casas = Math.min(10, Math.max(2, Math.round(f.servos / 400)));
  for (let i = 0; i < casas; i++) { const x = 48 + i * 27; s += `<rect x="${x}" y="114" width="18" height="16" fill="#e9dcc2"/><path d="M${x - 2} 114 l11 -9 l11 9z" fill="${cor}"/>`; }
  for (let i = 0; i < Math.min(f.feiras, 5); i++) { const x = 52 + i * 20; s += `<path d="M${x} 96 l8 -12 l8 12z" fill="${i % 2 ? '#f2c94c' : cor}"/>`; }
  for (let i = 0; i < Math.min(f.moinhos, 3); i++) { const x = 18 + i * 300 / 3 * (i ? 1.1 : 0) + (i ? 0 : 0); const cx = i === 0 ? 20 : i === 1 ? 340 : 26; const cy = i === 2 ? 140 : 110;
    s += `<rect x="${cx - 4}" y="${cy - 6}" width="8" height="18" fill="#e9dcc2"/><path d="M${cx} ${cy - 6} l-12 -12 M${cx} ${cy - 6} l12 -12 M${cx} ${cy - 6} l-12 12 M${cx} ${cy - 6} l12 12" stroke="#fff" stroke-width="3"/>`; }
  if (f.paco > 0) { const w = 30 + Math.min(f.paco, 8) * 8; s += `<rect x="${170 - w / 2}" y="${96 - 18 - Math.min(f.paco, 6) * 3}" width="${w}" height="${18 + Math.min(f.paco, 6) * 3}" fill="#d8d2c4"/><rect x="${170 - w / 2 - 6}" y="${70 - Math.min(f.paco, 6) * 3}" width="10" height="${26 + Math.min(f.paco, 6) * 3}" fill="#cfc8b8"/><rect x="${170 + w / 2 - 4}" y="${70 - Math.min(f.paco, 6) * 3}" width="10" height="${26 + Math.min(f.paco, 6) * 3}" fill="#cfc8b8"/><path d="M170 ${60 - Math.min(f.paco, 6) * 3} v-14" stroke="#333" stroke-width="2"/><path d="M170 ${46 - Math.min(f.paco, 6) * 3} h14 l-4 5 l4 5 h-14z" fill="${cor}"/>`; }
  if (f.se > 0) { const h = 30 + Math.min(f.se, 6) * 8; s += `<rect x="252" y="${96 - h / 2}" width="40" height="${h / 2}" fill="#eee7d6"/><rect x="262" y="${96 - h}" width="14" height="${h / 2 + 2}" fill="#eee7d6"/><path d="M262 ${96 - h} l7 -14 l7 14z" fill="#8a6d3b"/><path d="M269 ${82 - h} v-10 M265 ${78 - h} h8" stroke="#f2c94c" stroke-width="2"/>`; }
  const band = Math.min(8, Math.ceil(f.soldados / 25));
  for (let i = 0; i < band; i++) { const x = 60 + i * 30; s += `<path d="M${x} 96 v-12" stroke="#333" stroke-width="1.5"/><path d="M${x} 84 h7 l-2 3 l2 3 h-7z" fill="${cor}"/>`; }
  return s + '</svg>';
}

// ---------- telas ----------
function telaInicio() {
  const ult = ls.get('tc-ultimo');
  return `
  <div class="hero">${cidadeSVG({ cidade: 'pedralta', feudo: { ...R.novoFeudo(() => 0.5), feiras: 3, moinhos: 2, paco: 3, se: 2, soldados: 120 } })}
  <div class="cap"><h2>Governe seu feudo, chegue a Soberano</h2><span>1 a 4 jogadores</span></div></div>
  <p>Colha e venda grão, alimente seu povo, cobre impostos e erga feiras, moinhos, paço e sé. Quem chegar primeiro ao título de <b>Soberano</b> vence.</p>
  ${!online && !p2p ? '<p class="card">Modo deste aparelho: sem conexão ao servidor, a partida fica salva só aqui (vocês podem jogar passando o celular).</p>' : ''}
  <div class="card"><h3>Seu nobre</h3>
   <label for="nome">Seu nome</label><input id="nome" maxlength="18" placeholder="Ex.: Murilo" value="${esc(ls.get('tc-nome') || '')}">
   <div class="row"><div><label for="gen">Forma do título</label><select id="gen"><option value="m">Senhor (Duque, Conde…)</option><option value="f" ${ls.get('tc-gen') === 'f' ? 'selected' : ''}>Senhora (Duquesa, Condessa…)</option></select></div>
   <div><label for="cid">Cidade</label><select id="cid">${R.CIDADES.map((c) => `<option value="${c.id}">${c.nome}</option>`).join('')}</select></div></div>
  </div>
  <div class="card"><h3>Criar partida</h3>
   <label for="anos">Duração máxima</label><select id="anos"><option value="20">Curta, 20 anos</option><option value="30" selected>Normal, 30 anos</option><option value="45">Longa, 45 anos</option></select>
   <p class="mut">Se ninguém virar Soberano até o fim, vence quem tiver mais prestígio.</p>
   <button id="bCriar" class="gold">Criar partida</button></div>
  <div class="card"><h3>Entrar numa partida</h3>
   <label for="cod">Código de 4 letras</label><input id="cod" maxlength="4" autocapitalize="characters" placeholder="ABCD" value="${esc((location.hash || '').slice(1, 5).toUpperCase())}">
   <p><button id="bEntrar">Entrar</button></p></div>
  ${ult ? `<p><button class="sec" id="bVoltar">Voltar à partida ${esc(ult)}</button></p>` : ''}
  <p class="msg" id="erro">${esc(msg)}</p>
  ${regras()}`;
}
function regras() {
  return `<details class="card"><summary>Como jogar</summary>
  <p>Os jogadores jogam um de cada vez. Cada vez é um ano do seu feudo, em 5 etapas:</p>
  <ol><li><b>Relatório</b>: o clima define a colheita. Ratos podem comer parte do celeiro.</li>
  <li><b>Mercado</b>: compre ou venda grão e terras. Mais terra só produz se houver servos para lavrar (5 jeiras por servo).</li>
  <li><b>Alimentar</b>: cada pessoa come 2,5 alqueires por ano (os soldados comem do soldo). Pouca comida mata e espanta; fartura atrai gente nova.</li>
  <li><b>Impostos</b>: alfândega e vendas vêm dos mercadores; renda e justiça vêm de todos. Impostos e justiça pesados fazem servos fugirem.</li>
  <li><b>Obras e exército</b>: feiras atraem mercadores, moinhos aumentam a colheita, o paço atrai nobres e a sé atrai clero. Cada soldado custa 3 de ouro por ano. Com defesa fraca (menos de 1 soldado por 250 jeiras) você pode perder terras; com exército forte pode saquear um rival uma vez por ano.</li></ol>
  <p>Títulos: ${R.TITULOS.map((t, i) => `${t} (${R.LIMIAR[i]})`).join(', ')}. O número é o prestígio necessário.</p></details>`;
}

function telaSala() {
  const host = g.anfitriao === uid;
  return `<div class="card" style="text-align:center"><p>Código da partida</p><div class="big">${esc(g.codigo)}</div>
  <p class="mut">Os amigos abrem este mesmo jogo, tocam em <b>Entrar numa partida</b> e digitam o código.</p>
  ${p2p && souHost ? '<p><b>Você é o anfitrião:</b> a partida fica guardada neste celular. Deixe o jogo aberto enquanto jogam.</p>' : ''}</div>
  <div class="card"><h3>Jogadores (${g.jogadores.length}/4)</h3>
  ${g.jogadores.map((p) => `<p><b style="color:${cid(p.cidade).cor}">■</b> ${esc(p.nome)}, de ${esc(cid(p.cidade).nome)}${p.uid === uid ? ' (você)' : ''}</p>`).join('')}
  ${g.jogadores.length < 4 ? `<details><summary>Adicionar outro jogador neste aparelho</summary>
    <label for="nome2">Nome</label><input id="nome2" maxlength="18">
    <div class="row"><div><label for="gen2">Forma do título</label><select id="gen2"><option value="m">Senhor</option><option value="f">Senhora</option></select></div></div>
    <p><button class="sec" id="bAdd">Adicionar</button></p></details>` : ''}
  </div>
  ${host ? `<button class="gold" id="bComecar">Começar a partida</button>` : `<p class="pulse">Aguardando o anfitrião começar…</p>`}
  <p class="msg" id="erro">${esc(msg)}</p>
  <p><button class="sec" id="bSair">Sair da sala</button></p>`;
}

function stats(f) {
  const it = [['Ouro', f.ouro], ['Grão', f.grao], ['Terras', f.terra], ['Servos', f.servos], ['Mercadores', f.mercadores], ['Nobres', f.nobres], ['Clero', f.clero], ['Soldados', f.soldados]];
  return `<div class="stats">${it.map(([k, v]) => `<div><span>${k}</span><b>${fmt(v)}</b></div>`).join('')}</div>
  <p class="mut" style="font-size:15px">Feiras ${f.feiras} · Moinhos ${f.moinhos} · Paço ${f.paco} · Sé ${f.se} · Idade ${f.idade}</p>`;
}

function placar() {
  return `<div class="players">${g.jogadores.map((p, i) => {
    const pts = R.pontos(p.feudo), pc = Math.min(100, pts / R.LIMIAR[7] * 100);
    return `<button class="pl ${i === ver ? 'on' : ''}" data-ver="${i}"><i style="background:${cid(p.cidade).cor}"></i>
    <span><b>${esc(titulo(p))} ${esc(p.nome)}</b>${g.estado === 'jogo' && i === g.vez ? ' <span class="pulse">⟵ vez</span>' : ''}<small>${esc(cid(p.cidade).nome)} · prestígio ${pts} de ${R.LIMIAR[7]}</small><span class="bar"><em style="width:${pc}%"></em></span></span>
    <span class="mut" style="font-size:14px">${fmt(p.feudo.terra)} jeiras<br>${fmt(p.feudo.ouro)} ouro</span></button>`; }).join('')}</div>`;
}

function telaJogo() {
  if (ver == null || ver >= g.jogadores.length) ver = ehMinhaVez() ? g.vez : (meus()[0] ?? g.vez);
  const pv = g.jogadores[ver];
  const fase = ehMinhaVez() ? painelVez() : g.estado === 'fim' ? painelFim() : painelEspera();
  const fv = ehMinhaVez() && ver === g.vez && d ? d.f : pv.feudo;
  return `<div class="hero">${cidadeSVG({ ...pv, feudo: fv })}<div class="cap"><h2>${esc(nomeP(pv))}</h2><span>Ano ${g.ano} · partida ${esc(g.codigo)}</span></div></div>
  ${aviso ? `<p class="msg">${esc(aviso)}</p>` : ''}
  ${fase}
  <div class="card"><h3>Feudo de ${esc(pv.nome)}</h3>${stats(fv)}
  <div class="ladder">${R.TITULOS.map((t, i) => `<span class="${i === pv.feudo.titulo ? 'on' : ''}">${(pv.genero === 'f' ? R.TITULOS_F : R.TITULOS)[i]}</span>`).join('')}</div></div>
  <h3 style="margin-top:16px">Placar</h3>${placar()}
  <div class="card"><h3>Crônica</h3><div class="log">${(g.log || []).map((l) => `<p><b>${l.ano}</b> ${esc(l.txt)}</p>`).join('') || '<p class="mut">Nada ainda.</p>'}</div></div>
  ${regras()}
  <p class="row"><button class="sec" id="bSair">Sair desta partida</button></p>`;
}

function resumoMeu() {
  return meus().map((i) => g.jogadores[i]).filter((p) => p.ultimo).map((p) =>
    `<div class="card"><h3>Seu ano ${p.ultimo.ano}${meus().length > 1 ? ' · ' + esc(p.nome) : ''}</h3><ul class="ev">${p.ultimo.ev.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`).join('');
}

function painelEspera() {
  const p = g.jogadores[g.vez];
  const host = g.anfitriao === uid;
  return `<div class="card wait"><p class="pulse">Vez de <b>${esc(nomeP(p))}</b></p>
  <p class="mut">Esta tela se atualiza sozinha quando a vez chegar a você.${p2p && souHost ? ' Deixe o jogo aberto: a partida está guardada neste celular.' : ''}</p>
  ${host ? (confirmar === 'pular' ? `<p>Pular a vez fará uma jogada automática por ${esc(p.nome)}.</p><div class="row"><button class="gold" id="bPularOk">Sim, pular</button><button class="sec" id="bNao">Cancelar</button></div>` : `<button class="sec" id="bPular">Pular a vez de ${esc(p.nome)}</button>`) : ''}</div>
  ${resumoMeu()}`;
}
function painelFim() {
  const w = g.jogadores[g.vencedor];
  const rank = g.jogadores.map((p) => ({ p, pts: R.pontos(p.feudo) })).sort((a, b) => b.pts - a.pts);
  return `<div class="card wait"><h2>Fim da partida</h2><p style="font-size:20px">Vitória de <b>${esc(nomeP(w))}</b></p>
  <ol style="text-align:start">${rank.map((x) => `<li>${esc(nomeP(x.p))}: ${x.pts} de prestígio</li>`).join('')}</ol>
  <button class="gold" id="bNova">Nova partida</button></div>${resumoMeu()}`;
}

function painelVez() {
  const p = g.jogadores[g.vez];
  if (!p.pend || p.pend.ano !== g.ano) return `<div class="card wait pulse">Sorteando o clima do ano…</div>`;
  if (!d || d.code !== code || d.ano !== g.ano || d.vez !== g.vez) d = novoRascunho();
  const pend = p.pend, f = d.f, need = R.necessidade(f);
  const multi = meus().length > 1;
  let h = `<div class="card"><div class="phase">${[0, 1, 2, 3, 4].map((i) => `<span class="${i <= d.fase ? 'on' : ''}"></span>`).join('')}</div>`;
  if (multi && d.fase === 0) h += `<p class="ok"><b>Passe o celular para ${esc(p.nome)}.</b></p>`;
  if (d.fase === 0) {
    h += `<h3>Relatório do ano ${g.ano}</h3>
    <p style="font-size:20px"><b>${R.CLIMAS[pend.clima]}</b></p>
    <ul class="ev"><li>Colheita: <b>+${fmt(pend.colheita)}</b> alqueires (${fmt(pend.cultivavel)} jeiras lavradas)</li>
    ${pend.ratos ? `<li class="msg">Ratos comeram ${fmt(pend.ratos)} alqueires do celeiro.</li>` : '<li>Os ratos não deram trabalho.</li>'}
    <li>Grão no celeiro: <b>${fmt(f.grao)}</b>. O povo precisa de ${fmt(need)} este ano.</li>
    <li>Preços: grão ${pend.precoGrao} de ouro por 100 alqueires; terra ${String(pend.precoTerra).replace('.', ',')} por jeira.</li></ul>
    ${p.ultimo ? `<details><summary>O que aconteceu no seu ano anterior</summary><ul class="ev">${p.ultimo.ev.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>` : ''}
    <button class="gold" data-fase="1">Ir ao mercado</button>`;
  } else if (d.fase === 1) {
    const sobra = Math.max(0, f.grao - Math.round(need * 1.2));
    h += `<h3>Mercado</h3><p class="mut">Grão: ${pend.precoGrao} por 100 alqueires · Terra: ${String(pend.precoTerra).replace('.', ',')} por jeira · Você tem ${fmt(f.ouro)} de ouro</p>
    <label for="qg">Grão (alqueires)</label><div class="row"><input id="qg" type="number" inputmode="numeric" min="0" step="100" value="1000"><button data-neg="g+">Comprar</button><button data-neg="g-" class="sec">Vender</button></div>
    ${sobra > 0 ? `<p><button class="sec" data-sobra="${sobra}">Vender o excedente (${fmt(sobra)})</button></p>` : ''}
    <label for="qt">Terra (jeiras)</label><div class="row"><input id="qt" type="number" inputmode="numeric" min="0" step="100" value="500"><button data-neg="t+">Comprar</button><button data-neg="t-" class="sec">Vender</button></div>
    <p class="msg" id="erro">${esc(msg)}</p>
    <div class="row"><button class="sec" id="bDesfaz">Desfazer negócios</button><button class="gold" data-fase="2">Alimentar o povo</button></div>`;
  } else if (d.fase === 2) {
    const v = Math.min(d.liberar, f.grao), pc = need ? Math.round(v / need * 100) : 100;
    const txt = pc < 80 ? 'Muita fome: mortes e fuga de mercadores.' : pc < 100 ? 'Racionamento: alguns morrerão de fome.' : pc < 110 ? 'Todos comem o suficiente.' : 'Fartura: novos servos virão para o feudo.';
    h += `<h3>Alimentar o povo</h3><p>Necessidade: <b>${fmt(need)}</b> · No celeiro: <b>${fmt(f.grao)}</b></p>
    <label for="lib">Liberar ${fmt(v)} alqueires (${pc}%)</label><input id="lib" type="range" min="0" max="${f.grao}" step="50" value="${v}">
    <p class="${pc < 100 ? 'msg' : 'ok'}" id="libTxt">${txt}</p>
    <div class="row">${[80, 100, 120, 150].map((x) => `<button class="sec" data-lib="${Math.round(need * x / 100)}">${x}%</button>`).join('')}</div>
    <div class="row" style="margin-top:10px"><button class="sec" data-fase="1">Voltar</button><button class="gold" data-fase="3">Impostos</button></div>`;
  } else if (d.fase === 3) {
    const rc = R.receitas(f);
    const sl = (id, nome, max, v, ex) => `<label for="${id}">${nome}: ${v}%</label><input id="${id}" type="range" min="0" max="${max}" value="${v}"><p class="mut" style="margin:0;font-size:15px">${ex}</p>`;
    h += `<h3>Impostos e justiça</h3>
    ${sl('alf', 'Alfândega', 50, f.alf, `Rende ${fmt(rc.alf)}. Acima de 30% espanta mercadores.`)}
    ${sl('vendas', 'Imposto sobre vendas', 30, f.vendas, `Rende ${fmt(rc.vendas)}. Acima de 15% espanta mercadores.`)}
    ${sl('renda', 'Imposto de renda', 25, f.renda, `Rende ${fmt(rc.renda)}. Pesado demais faz servos fugirem.`)}
    <label>Justiça: ${R.JUSTICA[f.justica]} (multas ${fmt(rc.just)})</label>
    <div class="seg">${[1, 2, 3, 4].map((j) => `<button class="sec ${f.justica === j ? 'sel' : ''}" data-jus="${j}">${R.JUSTICA[j]}</button>`).join('')}</div>
    <p style="font-size:20px">Total a arrecadar: <b id="total">${fmt(rc.total)}</b> de ouro</p>
    <div class="row"><button class="sec" data-fase="2">Voltar</button><button class="gold" id="bColetar">Coletar impostos</button></div>`;
  } else {
    const rivais = g.jogadores.map((q, j) => ({ q, j })).filter((x) => x.j !== g.vez);
    h += `<h3>Obras e exército</h3><p>Ouro disponível: <b>${fmt(f.ouro)}</b> · Defesa: ${fmt(f.soldados)} soldados (mínimo seguro ${fmt(R.defesaMinima(f))})</p>
    ${Object.entries(R.OBRAS).map(([k, o]) => `<div class="ob"><span><b>${o.nome}</b> · ${fmt(o.custo)} ouro<small>${o.info} · você tem ${k === 'tropas' ? f.soldados + ' soldados' : f[k]}</small></span><button data-ob="${k}" ${f.ouro < o.custo ? 'disabled' : ''}>Comprar</button></div>`).join('')}
    ${rivais.length ? `<h3 style="margin-top:14px">Saquear um rival</h3>
    ${d.saqueFeito ? `<p class="${/Vitória/.test(d.saqueTxt) ? 'ok' : 'msg'}">${esc(d.saqueTxt)}</p>` : `<div class="row"><select id="alvo">${rivais.map((x) => `<option value="${x.j}">${esc(x.q.nome)} (${fmt(d.rivais ? d.rivais[x.j].soldados : x.q.feudo.soldados)} soldados)</option>`).join('')}</select><button class="sec" id="bSaque">Atacar</button></div><p class="mut">Uma vez por ano. Perder custa muitos soldados.</p>`}` : ''}
    <p class="msg" id="erro">${esc(msg)}</p>
    <div class="row"><button class="sec" id="bDesfazOb" ${d.saqueFeito ? 'disabled' : ''}>Desfazer compras</button><button class="gold" id="bFim">Encerrar o ano</button></div>`;
  }
  return h + '</div>';
}

// ---------- render ----------
function render() {
  $('#modo').textContent = ((online || p2p) ? (code ? 'online · ' + code : 'online') : 'neste aparelho') + ' · v3';
  let html;
  if (carregando && !g) html = '<p class="pulse">Abrindo a partida…</p>' + (aviso ? `<p class="msg">${esc(aviso)}</p>` : '');
  else if (!code || !g) html = telaInicio();
  else if (g.estado === 'sala') html = telaSala();
  else html = telaJogo();
  const foco = document.activeElement?.id;
  app.innerHTML = html;
  if (foco && document.getElementById(foco) && /^(lib|alf|vendas|renda)$/.test(foco)) document.getElementById(foco).focus();
  if (g && g.estado === 'jogo') rolarSePreciso();
}

function lerPerfil(sfx = '') {
  const nome = ($('#nome' + sfx)?.value || '').trim();
  const genero = $('#gen' + sfx)?.value || 'm';
  if (!nome) throw new Error('Escreva um nome.');
  if (!sfx) { ls.set('tc-nome', nome); ls.set('tc-gen', genero); }
  return { nome, genero, cidade: $('#cid')?.value || 'valmora' };
}
const erro = (e) => { msg = e.message || String(e); render(); };

app.addEventListener('input', (e) => {
  const t = e.target;
  if (!d) return;
  if (t.id === 'lib') { d.liberar = +t.value; const need = R.necessidade(d.f), pc = need ? Math.round(d.liberar / need * 100) : 100; t.previousElementSibling.textContent = `Liberar ${fmt(d.liberar)} alqueires (${pc}%)`; const p = $('#libTxt'); p.className = pc < 100 ? 'msg' : 'ok'; p.textContent = pc < 80 ? 'Muita fome: mortes e fuga de mercadores.' : pc < 100 ? 'Racionamento: alguns morrerão de fome.' : pc < 110 ? 'Todos comem o suficiente.' : 'Fartura: novos servos virão para o feudo.'; }
  if (['alf', 'vendas', 'renda'].includes(t.id)) {
    d.f[t.id] = +t.value; const rc = R.receitas(d.f);
    t.previousElementSibling.textContent = t.previousElementSibling.textContent.replace(/\d+%$/, t.value + '%');
    const lim = { alf: 'Acima de 30% espanta mercadores.', vendas: 'Acima de 15% espanta mercadores.', renda: 'Pesado demais faz servos fugirem.' };
    t.nextElementSibling.textContent = `Rende ${fmt(rc[t.id])}. ${lim[t.id]}`;
    $('#total').textContent = fmt(rc.total);
  }
});

app.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const id = b.id, ds = b.dataset;
  try {
    if (id === 'bCriar') { const pf = lerPerfil(); msg = ''; await criar(pf.nome, pf.cidade, pf.genero, +$('#anos').value); }
    else if (id === 'bEntrar') { const pf = lerPerfil(); msg = ''; b.disabled = true; await entrar($('#cod').value, pf.nome, pf.cidade, pf.genero); }
    else if (id === 'bVoltar') abrir(ls.get('tc-ultimo'));
    else if (id === 'bAdd') { const pf = lerPerfil('2'); await pedirEntrada(code, { uid, nome: pf.nome, cidade: '', genero: pf.genero, extra: true }); msg = ''; render(); }
    else if (id === 'bComecar') { await mudarSala((ng) => { ng.estado = 'jogo'; ng.ano = ANO0; ng.vez = 0; addLog(ng, `A partida começou com ${ng.jogadores.length} jogador(es).`); }); }
    else if (id === 'bSair') sair();
    else if (id === 'bNova') sair();
    else if (ds.ver != null) { ver = +ds.ver; render(); }
    else if (id === 'bPular') { confirmar = 'pular'; render(); }
    else if (id === 'bNao') { confirmar = null; render(); }
    else if (id === 'bPularOk') { confirmar = null; pularVez(); }
    else if (ds.fase != null) {
      msg = '';
      if (+ds.fase === 3 || +ds.fase === 2) d.liberar = Math.min(d.liberar, d.f.grao);
      if (+ds.fase === 2 && d.fase === 1) d.liberar = Math.min(d.f.grao, R.necessidade(d.f));
      d.fase = +ds.fase; if (d.fase === 1) d.base = d.base || clone(d.f); render(); window.scrollTo({ top: 0 });
    }
    else if (ds.neg) {
      const pend = g.jogadores[g.vez].pend;
      const q = Math.max(0, Math.floor(+$(ds.neg[0] === 'g' ? '#qg' : '#qt').value || 0)) * (ds.neg[1] === '+' ? 1 : -1);
      msg = (ds.neg[0] === 'g' ? R.negociar(d.f, pend, q, 0) : R.negociar(d.f, pend, 0, q)) || ''; render();
    }
    else if (ds.sobra) { msg = R.negociar(d.f, g.jogadores[g.vez].pend, -(+ds.sobra), 0) || ''; render(); }
    else if (id === 'bDesfaz') { const f0 = clone(g.jogadores[g.vez].feudo); d.f = f0; msg = ''; render(); }
    else if (ds.lib) { d.liberar = Math.min(+ds.lib, d.f.grao); render(); }
    else if (ds.jus) { d.f.justica = +ds.jus; render(); }
    else if (id === 'bColetar') { const rc = R.receitas(d.f); d.f.ouro += rc.total; d.coletado = true; d.fase = 4; d.base = clone(d.f); d.rivais = Object.fromEntries(g.jogadores.map((q, j) => [j, clone(q.feudo)])); msg = ''; render(); window.scrollTo({ top: 0 }); }
    else if (ds.ob) { msg = R.construir(d.f, ds.ob, 1) || ''; render(); }
    else if (id === 'bDesfazOb') { d.f = clone(d.base); msg = ''; render(); }
    else if (id === 'bSaque') {
      const j = +$('#alvo').value; const q = g.jogadores[j];
      const res = R.saquear(d.f, d.rivais[j], nomeP(q), rnd);
      if (/precisa/.test(res.txt)) { msg = res.txt; render(); return; }
      d.saqueFeito = true; d.saqueTxt = res.txt; d.alvo = j; render();
    }
    else if (id === 'bFim') {
      b.disabled = true;
      const ng = clone(g);
      if (d.saqueFeito) { ng.jogadores[d.alvo].feudo = d.rivais[d.alvo]; addLog(ng, `${nomeP(ng.jogadores[ng.vez])} atacou ${nomeP(ng.jogadores[d.alvo])}. ${d.saqueTxt}`); }
      const i = ng.vez;
      fecharAno(ng, i, clone(d.f), d.liberar);
      d = null; ver = i; msg = '';
      await salvar(ng); window.scrollTo({ top: 0 });
    }
  } catch (err) { erro(err); }
});

// ---------- início ----------
async function iniciar(data) {
  if (data && data.d) d = data.d;
  render();
  try { db = await window.claude?.use?.('db'); } catch { db = null; }
  let user = null;
  try { user = await window.claude?.use?.('user'); } catch { user = null; }
  try { uid = user ? await user.id() : null; } catch { uid = null; }
  online = !!db;
  p2p = !online && !!window.Peer;
  if (!uid) { uid = ls.get('tc-uid'); if (!uid) { uid = 'u' + Math.random().toString(36).slice(2, 12); ls.set('tc-uid', uid); } }
  const hashC = (location.hash || '').slice(1).toUpperCase();
  const alvo = (data && data.code) || (/^[A-Z]{4}$/.test(hashC) && hashC === ls.get('tc-ultimo') ? hashC : null) || ls.get('tc-ultimo');
  if (alvo) abrir(alvo); else render();
}
window.claude?.hot?.snapshot?.(() => ({ code, d }));
if (window.claude?.hot?.ready) window.claude.hot.ready(iniciar); else iniciar(window.claude?.hot?.data ?? {});
}
