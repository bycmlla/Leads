/* Service worker mínimo: torna o app instalável (PWA) e guarda o "shell" para abrir mais rápido.
   Requisições à API nunca são servidas do cache — dados sempre vêm do servidor. */
const PREFIXO = 'dione-shell-';
const CACHE = PREFIXO + 'v4';
/* Pasta onde o app está publicado: "/" ou "/<repositório>/" no GitHub Pages. */
const BASE = new URL('./', self.location.href).pathname;
const SHELL = ['', 'index.html', 'icone.svg', 'manifest.webmanifest'].map((a) => BASE + a);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // Só os caches deste painel: no GitHub Pages, outros sites da mesma conta dividem o endereço.
      const antigos = (await caches.keys()).filter((k) => k.startsWith(PREFIXO) && k !== CACHE);
      await Promise.all(antigos.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Troca de versão (não é a primeira visita): recarrega as abas que ficaram abertas na versão anterior.
      // Sem "await": a recarga só começa depois que esta ativação termina.
      if (antigos.length) for (const aba of await self.clients.matchAll({ type: 'window' })) aba.navigate(aba.url).catch(() => undefined);
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API e serviços externos: sempre rede
  if (req.mode === 'navigate') {
    // Sempre confere com o servidor: aba restaurada pelo navegador pediria a página guardada, de uma versão antiga.
    e.respondWith(fetch(new Request(req, { cache: 'no-cache' })).catch(() => caches.match(BASE + 'index.html')));
    return;
  }
  if (url.pathname.startsWith(BASE + 'assets/')) {
    e.respondWith(
      caches.match(req).then(
        (r) =>
          r ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copia = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copia));
            }
            return res;
          }),
      ),
    );
  }
});
