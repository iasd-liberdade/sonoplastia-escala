// Regras dos avisos: quem recebe, quando e com qual texto. Sem acesso ao banco, para dar para testar.
const FUSO = 'America/Santarem';
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const EQ = { som: 'Sonoplastia', reg: 'Regência' };
const norm = n => String(n || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const curto = n => String(n || '').trim().split(/\s+/)[0];
const junta = v => (v.length < 2 ? v.join('') : v.slice(0, -1).join(', ') + ' e ' + v[v.length - 1]);
const semana = d => new Date(d + 'T12:00:00Z').getUTCDay();
const mais = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dm = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const diaTxt = d => `${DIAS[semana(d)].toLowerCase()}, ${dm(d)}`;
const minutos = h => (/^([01]\d|2[0-3]):[0-5]\d$/.test(h || '') ? +h.slice(0, 2) * 60 + +h.slice(3) : null);
const hora = h => (h.endsWith(':00') ? `${+h.slice(0, 2)}h` : `${+h.slice(0, 2)}h${h.slice(3)}`);

function aquiAgora(agora) { // data e minutos do dia no horário da igreja
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
function indice(pessoas) { // o nome na escala pode ser o de hoje ou um antigo
  const m = new Map(), L = Object.entries(pessoas || {}).filter(([, p]) => p && p.nome);
  for (const [id, p] of L) for (const n of Object.values(p.antes || {})) if (!m.has(norm(n))) m.set(norm(n), id);
  for (const [id, p] of L) m.set(norm(p.nome), id);
  return m;
}
const CULTO = { 0: 'dom', 3: 'qua' }; // horários em config/cultos, escritos pelo master no app
const VESPERA = 18 * 60, FOLGA_V = 120, ANTES = 4 * 60, FOLGA_A = 90; // folga: se o relógio atrasar, ainda avisa

function temJanela(agora, cultos) { // evita baixar a escala quando não há nada para avisar
  const { data, min } = aquiAgora(agora), h = CULTO[semana(data)] ? minutos(cultos?.[CULTO[semana(data)]]) : null;
  return (min >= VESPERA && min < VESPERA + FOLGA_V) || (h !== null && min >= h - ANTES && min < h - ANTES + FOLGA_A);
}
function lembretes(agora, escalas, pessoas, cultos) {
  const { data, min } = aquiAgora(agora), id = indice(pessoas), out = [];
  const junto = (dia, tipo) => {
    const h = cultos?.[CULTO[semana(dia)]], quando = `${DIAS[semana(dia)]}, ${dm(dia)}${minutos(h) === null ? '' : `, às ${hora(h)}`}`;
    for (const eq of ['som', 'reg']) {
      const L = Object.values(escalas[eq] || {}).filter(e => e && e.data === dia && e.sonoplasta), nomes = [...new Set(L.map(e => id.get(norm(e.sonoplasta))).filter(Boolean))];
      for (const p of nomes) {
        const outros = nomes.filter(x => x !== p).map(x => curto(pessoas[x].nome)), ev = L.find(e => id.get(norm(e.sonoplasta)) === p).evento;
        out.push({ chave: `${eq}_${p}_${tipo}`, dia, pessoa: p, titulo: `${tipo === 'vespera' ? 'Amanhã' : 'Hoje'} você está na ${EQ[eq]}`,
          corpo: `${tipo === 'vespera' ? quando : `O culto é às ${hora(h)}`}${ev && norm(ev) !== 'culto' ? ` (${ev})` : ''}.${outros.length ? ` Com ${junta(outros)}.` : ''}`, link: `./?dia=${dia}&eq=${eq}`, tag: `dia-${dia}-${eq}` });
      }
    }
  };
  if (min >= VESPERA && min < VESPERA + FOLGA_V) junto(mais(data, 1), 'vespera');
  if (CULTO[semana(data)]) { // só domingo e quarta: 4 horas antes
    const h = minutos(cultos?.[CULTO[semana(data)]]); if (h !== null && min >= h - ANTES && min < h - ANTES + FOLGA_A) junto(data, 'antes');
  }
  return out;
}
const corta = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const nome = (pessoas, i) => pessoas?.[i]?.nome || 'Alguém';
const link = id => `./?troca=${encodeURIComponent(id)}`;
function avisoPedido(id, t, pessoas) {
  const m = Object.values(t.msgs || {}).map(x => x && x.x).filter(Boolean)[0];
  return { pessoa: t.para, titulo: `${nome(pessoas, t.de)} pediu uma troca com você`, corpo: `${EQ[t.eq]}: você fica em ${diaTxt(t.data)}${t.data2 ? `, e sai de ${diaTxt(t.data2)}` : ''}.${m ? `\n“${corta(m, 120)}”` : ''}`, link: link(id), tag: `troca-${id}` };
}
function avisoResposta(id, t, pessoas) {
  if (!['aceita', 'recusada'].includes(t.st)) return null; const sim = t.st === 'aceita';
  return { pessoa: t.de, titulo: `${nome(pessoas, t.para)} ${sim ? 'aceitou' : 'recusou'} a troca`, corpo: sim ? `${EQ[t.eq]}: ${curto(nome(pessoas, t.para))} fica em ${diaTxt(t.data)}${t.data2 ? `, e você fica em ${diaTxt(t.data2)}` : ''}.` : `${EQ[t.eq]}: você continua em ${diaTxt(t.data)}.`, link: link(id), tag: `troca-${id}` };
}
function avisoMensagem(id, t, m, pessoas) {
  if (!m || !m.x || m.t === t.em) return null; // a mensagem que vai junto do pedido já aparece no aviso do pedido
  const eDe = m.u === 'de'; return { pessoa: eDe ? t.para : t.de, titulo: nome(pessoas, eDe ? t.de : t.para), corpo: corta(m.x, 160), link: link(id), tag: `conversa-${id}` };
}
// só envia para os serviços de aviso dos navegadores, nunca para outro endereço
const SERVICOS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
const enderecoBom = e => { try { const u = new URL(e); return u.protocol === 'https:' && !u.port && SERVICOS.some(r => r.test(u.hostname)); } catch { return false; } };
module.exports = { aquiAgora, temJanela, indice, lembretes, avisoPedido, avisoResposta, avisoMensagem, enderecoBom, mais };
