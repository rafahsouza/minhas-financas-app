// Busca na rede primeiro (para receber atualizações) e usa a cópia salva quando não há conexão.
const PREFIXO = 'minhas-financas-';
const CACHE = `${PREFIXO}v13`;
const ARQUIVOS = [
  './', 'css/estilo.css', 'fonts/geist.woff2', 'js/app.js', 'js/nucleo.js', 'js/sincronia.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const nome of await caches.keys()) {
      if (nome.startsWith(PREFIXO) && nome !== CACHE) await caches.delete(nome);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const chave = request.mode === 'navigate' ? './' : request;
    try {
      const resposta = await fetch(request.url, { cache: 'no-cache' });
      if (resposta.ok && request.mode !== 'navigate') await cache.put(chave, resposta.clone());
      return resposta;
    } catch (erro) {
      const salva = await cache.match(chave, { ignoreSearch: true });
      if (salva) return salva;
      throw erro;
    }
  })());
});
