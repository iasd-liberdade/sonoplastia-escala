// Avisos do app Escala. O celular da pessoa se inscreve em push/{pessoa}/{aparelho}; estas funções enviam.
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { onValueCreated, onValueUpdated } = require('firebase-functions/v2/database');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const webpush = require('web-push');
const L = require('./logica');

initializeApp({ databaseURL: 'https://sonoplastia-escala-default-rtdb.firebaseio.com' });
setGlobalOptions({ region: 'us-central1', maxInstances: 3, memory: '256MiB', timeoutSeconds: 60 });
const INST = 'sonoplastia-escala-default-rtdb', SITE = 'https://iasd-liberdade.github.io/sonoplastia-escala/';
const pessoasLeves = async () => { const p = (await getDatabase().ref('pessoas').get()).val() || {}; for (const k in p) delete p[k].foto; return p; };
const ler = async c => (await getDatabase().ref(c).get()).val();

let chaves = null; // criadas sozinhas na primeira vez; a parte secreta fica em segredos/, que o app não consegue ler
async function prepara() {
  if (chaves) return chaves;
  const r = await getDatabase().ref('segredos/vapid').transaction(v => v || webpush.generateVAPIDKeys());
  chaves = r.snapshot.val(); webpush.setVapidDetails(SITE, chaves.publicKey, chaves.privateKey);
  if ((await ler('config/vapid')) !== chaves.publicKey) await getDatabase().ref('config/vapid').set(chaves.publicKey);
  return chaves;
}
async function envia(a) {
  if (!a || !a.pessoa) return 0; await prepara();
  const ap = Object.entries((await ler(`push/${a.pessoa}`)) || {}), corpo = JSON.stringify({ titulo: a.titulo, corpo: a.corpo, link: a.link, tag: a.tag });
  const foi = await Promise.all(ap.map(async ([k, s]) => {
    if (!s || !L.enderecoBom(s.e)) return 0;
    try { await webpush.sendNotification({ endpoint: s.e, keys: { p256dh: s.p, auth: s.a } }, corpo, { TTL: 6 * 3600, urgency: 'high', timeout: 15000 }); return 1; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await getDatabase().ref(`push/${a.pessoa}/${k}`).remove(); // a pessoa desligou ou apagou o app
      else logger.warn('aviso não enviado', { status: e.statusCode, motivo: String(e.body || e.message).slice(0, 200) }); return 0; }
  }));
  return foi.reduce((x, y) => x + y, 0);
}

exports.boasVindas = onValueCreated({ ref: '/push/{pessoa}/{aparelho}', instance: INST }, async ev => {
  const s = ev.data.val(); if (!s || !L.enderecoBom(s.e)) return; await prepara();
  try { await webpush.sendNotification({ endpoint: s.e, keys: { p256dh: s.p, auth: s.a } }, JSON.stringify({ titulo: 'Avisos ligados', corpo: 'Você vai receber aqui os seus dias de escala e as trocas.', link: './', tag: 'boas-vindas' }), { TTL: 3600, urgency: 'high' }); }
  catch (e) { logger.warn('boas-vindas não enviadas', { status: e.statusCode }); }
});
exports.pedidoDeTroca = onValueCreated({ ref: '/trocas/{id}', instance: INST }, async ev => {
  const t = ev.data.val(); if (t && t.st === 'aberta') await envia(L.avisoPedido(ev.params.id, t, await pessoasLeves()));
});
exports.respostaDaTroca = onValueUpdated({ ref: '/trocas/{id}/st', instance: INST }, async ev => {
  const id = ev.params.id, st = ev.data.after.val(); if (!['aceita', 'recusada'].includes(st)) return; const t = await ler(`trocas/${id}`); if (t) await envia(L.avisoResposta(id, { ...t, st }, await pessoasLeves()));
});
exports.mensagemDaTroca = onValueCreated({ ref: '/trocas/{id}/msgs/{m}', instance: INST }, async ev => {
  const id = ev.params.id, t = await ler(`trocas/${id}`); if (t) await envia(L.avisoMensagem(id, t, ev.data.val(), await pessoasLeves()));
});
exports.relogio = onSchedule({ schedule: '*/5 * * * *', timeZone: 'America/Santarem', retryCount: 1 }, async () => {
  await prepara(); const agora = new Date(), db = getDatabase(), hoje = L.aquiAgora(agora).data, cultos = await ler('config/cultos'); if (!L.temJanela(agora, cultos)) return;
  const dias = [hoje, L.mais(hoje, 1)], perto = async c => (await db.ref(c).orderByChild('data').startAt(dias[0]).endAt(dias[1]).get()).val();
  const [som, reg, pessoas] = await Promise.all([perto('escala'), perto('regencia/escala'), pessoasLeves()]);
  let n = 0; for (const a of L.lembretes(agora, { som, reg }, pessoas, cultos)) {
    const r = await db.ref(`avisados/${a.dia}/${a.chave}`).transaction(v => (v ? undefined : Date.now())); // cada aviso sai uma vez só
    if (r.committed) n += await envia(a);
  }
  if (n) logger.info(`${n} lembretes enviados`);
  const velhos = await db.ref('avisados').orderByKey().endAt(L.mais(hoje, -7)).get(); if (velhos.exists()) await db.ref('avisados').update(Object.fromEntries(Object.keys(velhos.val()).map(k => [k, null])));
});
