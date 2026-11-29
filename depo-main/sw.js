const CACHE_NAME = 'depoyam-offline-v4';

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
            await Promise.all(
                CORE_ASSETS.map(async (url) => {
                    try {
                        const req = new Request(url, { mode: url.startsWith('http') ? 'cors' : 'same-origin' });
                        const res = await fetch(req);
                        if (res && res.ok) {
                            await cache.put(req, res);
                        }
                    } catch (e) {}
                })
            );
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

// Hızlı zaman aşımlı ağ isteği (İnternet kesik veya çok yavaşsa 2.5 sn sonra önbelleğe düşer)
function fetchWithTimeout(request, timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('NETWORK_TIMEOUT')), timeoutMs);
        fetch(request).then(
            (res) => {
                clearTimeout(timer);
                resolve(res);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    // Firebase canlı veritabanı ve auth API çağrılarına müdahale etme
    if (
        req.url.includes('firebaseio.com') ||
        req.url.includes('googleapis.com') ||
        req.url.includes('securetoken')
    ) {
        return;
    }

    const isCdnAsset =
        req.url.includes('gstatic.com') ||
        req.url.includes('cdnjs.cloudflare.com') ||
        req.url.includes('unpkg.com');

    // 1. CDN Kütüphaneleri (Firebase JS, FontAwesome, XLSX, ZXing): Önce Önbellek (Cache-First)
    if (isCdnAsset) {
        event.respondWith(
            caches.match(req, { ignoreSearch: true }).then((cachedRes) => {
                if (cachedRes) return cachedRes;
                return fetch(req).then((netRes) => {
                    if (netRes && (netRes.status === 200 || netRes.type === 'opaque')) {
                        const clone = netRes.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                    }
                    return netRes;
                });
            })
        );
        return;
    }

    // 2. HTML Sayfaları ve Yerel Dosyalar: 2.5 sn Zaman Aşımlı Network-First -> Cache Fallback
    event.respondWith(
        fetchWithTimeout(req, 2500)
            .then((netRes) => {
                if (netRes && netRes.status === 200) {
                    const clone = netRes.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                }
                return netRes;
            })
            .catch(async () => {
                const cache = await caches.open(CACHE_NAME);
                const exactMatch = await cache.match(req, { ignoreSearch: true });
                if (exactMatch) return exactMatch;

                // Dosya adına göre eşleştirme (Örn: /depo/HizliSatis.html -> ./HizliSatis.html)
                const urlObj = new URL(req.url);
                const fileName = urlObj.pathname.split('/').pop() || 'index.html';
                const byFileName = await cache.match('./' + fileName, { ignoreSearch: true });
                if (byFileName) return byFileName;

                if (req.mode === 'navigate') {
                    return cache.match('./index.html');
                }
            })
    );
});
