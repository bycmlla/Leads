/* Service worker mínimo: torna o app instalável (PWA) e guarda o "shell" para abrir mais rápido.
   Requisições à API nunca são servidas do cache — dados sempre vêm do servidor. */
const CACHE = 'dione-shell-v3';
/* Pasta onde o app está publicado: "/" ou "/<repositório>/" no GitHub Pages. */
const BASE = new URL('./', self.location.href).pathname;
const SHELL = ['', 'index.html', 'icone.svg', 'manifest.webmanifest'].map((a) => BASE + a);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API e serviços externos: sempre rede
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(BASE + 'index.html')));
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
