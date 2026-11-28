const CACHE_NAME = 'depoyam-offline-v2';

const CORE_ASSETS = [
    './',
    './index.html',
    './login.html',
    './HizliSatis.html',
    './CiroRaporu.html',
    './StokRaporu.html',
    './ProductUpdate.html',
    './StokTakip.html',
    './NewProduct.html',
    './Islem.html',
    './Cari.html',
    './Islemler.html',
    './excel.html',
    './offline-sync.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css',
    'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js',
    'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js',
    'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js',
    'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    'https://unpkg.com/@zxing/library@latest'
];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            for (const url of CORE_ASSETS) {
                try {
                    await cache.add(url);
                } catch (e) {
                    // Tekil CDN dosyası yüklenemezse diğerlerini engelleme
                }
            }
        })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys.map((k) => {
                    if (k !== CACHE_NAME) return caches.delete(k);
                })
            )
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    // Firebase Realtime Database API/WebSocket isteklerine karışma
    if (req.url.includes('firebaseio.com') || req.url.includes('googleapis.com/identitytoolkit')) {
        return;
    }

    // Network-First, İnternet Yoksa Cache-Fallback
    event.respondWith(
        fetch(req)
            .then((networkRes) => {
                if (networkRes && (networkRes.status === 200 || networkRes.type === 'opaque')) {
                    const resClone = networkRes.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
                }
                return networkRes;
            })
            .catch(() => {
                return caches.match(req, { ignoreSearch: true }).then((cachedRes) => {
                    if (cachedRes) return cachedRes;
                    if (req.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                });
            })
    );
});
