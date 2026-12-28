// Faz o app abrir sem internet. A página vem sempre da rede quando dá, então atualizações chegam sozinhas.
const CACHE = 'sonoplastia-v1';
const BASE = ['./', 'manifest.webmanifest', 'favicon.svg', 'icone-192.png'];
const FIXOS = ['https://cdn.jsdelivr.net', 'https://www.gstatic.com']; // endereços com versão no nome: não mudam

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('sonoplastia-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

const guardar = async (chave, r) => { if (r && (r.ok || r.type === 'opaque')) { const c = await caches.open(CACHE); await c.put(chave, r.clone()); } return r; };

async function pagina(req) {
  const rede = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => guardar('./', r));
  const espera = new Promise(ok => setTimeout(ok, 4000)); // internet muito lenta: abre a versão guardada
  try { const r = await Promise.race([rede, espera]); if (r && r.ok) return r; } catch {}
  return (await caches.match('./')) || rede;
}

self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url); if (req.method !== 'GET') return;
  if (req.mode === 'navigate') return e.respondWith(pagina(req));
  if (FIXOS.includes(u.origin)) return e.respondWith(caches.match(req).then(g => g || fetch(req).then(r => guardar(req, r))));
  if (u.origin === location.origin) e.respondWith(fetch(req).then(r => guardar(req, r)).catch(async () => (await caches.match(req)) || Response.error()));
  // Firebase e Google seguem direto para a rede
});
