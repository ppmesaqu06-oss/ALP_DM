/* RECINV ALPINA DON MAIZ - Service Worker
   Estrategia: cache-first. En la primera carga guarda la app completa;
   desde ahí abre sin internet, sin señal y sin datos.
   Además recibe los archivos enviados con «Compartir» (Android instalada).
   Al cambiar index.html hay que subir la versión de CACHE. */

const VERSION = 'v6.1';
// Varias apps comparten el origen (un repositorio por ruta): cada nombre de caché
// lleva la ruta de este scope, así una no borra ni lee la de otra.
const RUTA = new URL(self.registration.scope).pathname;
const PREFIJO = 'recinv-alpina-donmaiz:' + RUTA + ':';
const CACHE = PREFIJO + VERSION;
const COMPARTIDOS = 'donmaiz-compartidos:' + RUTA;
// Nombre que usaban las versiones anteriores, sin ruta.
const ANTERIOR = /^recinv-alpina-donmaiz-v[\d.]+$/;

const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

const PRINCIPAL = './index.html';

self.addEventListener('install', event => {
  // cache:'reload' evita guardar lo que el navegador tenga en su caché HTTP.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Cada archivo por separado: si uno falla, los demás igual quedan guardados.
    await Promise.all(ASSETS.map(async u => {
      try { await cache.add(new Request(u, { cache: 'reload' })); }
      catch (e) { console.warn('Se reintentará guardar ' + u, e); }
    }));
    // Sin la página principal NO se instala: sigue la versión que ya tenía el celular.
    if (!(await cache.match(PRINCIPAL))) {
      await caches.delete(CACHE);
      throw new Error('No se pudo guardar la app (señal inestable). Se reintentará.');
    }
    await self.skipWaiting();
  })());
});

// Una caché sin ruta en el nombre solo es nuestra si todo su contenido es de este scope.
async function esAnteriorPropia(nombre) {
  if (!ANTERIOR.test(nombre)) return false;
  const guardados = await (await caches.open(nombre)).keys();
  return guardados.length > 0 && guardados.every(r => r.url.startsWith(self.registration.scope));
}

async function limpiar() {
  for (const k of await caches.keys()) {
    if ((k.startsWith(PREFIJO) && k !== CACHE) || await esAnteriorPropia(k)) await caches.delete(k);
  }
}

self.addEventListener('activate', event => {
  event.waitUntil(limpiar().then(() => self.clients.claim()));
});

async function recibirCompartido(req) {
  let destino = './index.html?compartido=error';
  try {
    const archivos = (await req.formData()).getAll('archivo');
    const archivo = archivos.find(a => a && a.name);
    if (archivo) {
      const cache = await caches.open(COMPARTIDOS);
      await cache.put('./compartido', new Response(archivo, {
        headers: { 'X-Nombre': encodeURIComponent(archivo.name) }
      }));
      destino = './index.html?compartido=1';
    }
  } catch (e) {
    console.error('No se pudo recibir el archivo compartido:', e);
  }
  return Response.redirect(new URL(destino, self.registration.scope).href, 303);
}

self.addEventListener('fetch', event => {
  const req = event.request;

  if (!req.url.startsWith('http')) return;

  if (req.method === 'POST' && req.url === new URL('./compartir', self.registration.scope).href) {
    event.respondWith(recibirCompartido(req));
    return;
  }
  if (req.method !== 'GET') return;

  // «Actualizar app» pregunta directamente a la red.
  if (req.cache === 'no-store') return;

  // El servidor de separación está en otro dominio y nunca se cachea.
  if (!req.url.startsWith(self.registration.scope)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const red = fetch(req)
      .then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          cache.put(req, res.clone()).catch(e => console.warn('No se pudo guardar la copia', e));
        }
        return res;
      })
      .catch(() => null);

    if (hit) {
      event.waitUntil(red);   // actualiza la copia guardada en segundo plano
      return hit;
    }
    const res = await red;
    if (res) return res;
    // Sin red: si piden una página, servimos la app guardada.
    if (req.mode === 'navigate') {
      const principal = await cache.match(PRINCIPAL);
      if (principal) return principal;
    }
    return new Response('', { status: 504, statusText: 'Sin conexión' });
  })());
});
