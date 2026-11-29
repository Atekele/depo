// Yeni Ankara Motor (DepoYAM) - Çevrimdışı (Offline-First) Hafıza ve Senkronizasyon Modülü
import { ref, onValue, get, push } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const CACHE_PREFIX = "yam_db_";
const AUTH_CACHE_KEY = "yam_auth_user";
const LAST_SYNC_KEY = "yam_last_sync_ts";
const PENDING_FAST_SALES_KEY = "yam_pending_fast_sales";

// 1. Service Worker (PWA) Kaydı & Android Tek Tuşla Uygulama Kurulumu
let deferredInstallPrompt = null;

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
}

window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const installBtn = document.getElementById("yamInstallAppBtn");
    if (installBtn) installBtn.style.display = "inline-flex";
});

// 2. Yerel Hafızadan (localStorage) Okuma / Yazma Yardımcıları
export function getCachedTable(tableName) {
    try {
        const raw = localStorage.getItem(CACHE_PREFIX + tableName);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

export function setCachedTable(tableName, dataObj) {
    try {
        localStorage.setItem(CACHE_PREFIX + tableName, JSON.stringify(dataObj || {}));
        localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
        updateSyncBarUI();
    } catch (e) {
        console.warn("Yerel hafıza yazma uyarısı:", e);
    }
}

export function createMockSnapshot(dataObj) {
    const safeObj = dataObj && typeof dataObj === "object" ? dataObj : {};
    const keys = Object.keys(safeObj);
    return {
        exists: () => keys.length > 0,
        val: () => safeObj,
        forEach: (cb) => {
            keys.forEach((k) => {
                if (safeObj[k] !== null && safeObj[k] !== undefined) {
                    cb({
                        key: k,
                        val: () => JSON.parse(JSON.stringify(safeObj[k]))
                    });
                }
            });
        }
    };
}

// 3. Çevrimdışı Destekli Oturum Kontrolü (İnternet yokken uygulamadan atmayı önler)
export function watchAuthOfflineSafe(auth, onAuthenticated, onUnauthenticated) {
    let handled = false;

    // Eğer çevrimdışıysa ve daha önce giriş yapılmışsa anında önbellekten oturumu aç
    if (!navigator.onLine) {
        const cachedUserRaw = localStorage.getItem(AUTH_CACHE_KEY);
        if (cachedUserRaw) {
            try {
                const cachedUser = JSON.parse(cachedUserRaw);
                handled = true;
                onAuthenticated(cachedUser);
            } catch (e) {}
        }
    }

    onAuthStateChanged(auth, (user) => {
        if (user) {
            try {
                localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify({
                    uid: user.uid,
                    email: user.email
                }));
            } catch (e) {}
            if (!handled) {
                handled = true;
                onAuthenticated(user);
            }
        } else {
            const cachedUserRaw = localStorage.getItem(AUTH_CACHE_KEY);
            if (!navigator.onLine && cachedUserRaw) {
                if (!handled) {
                    handled = true;
                    onAuthenticated(JSON.parse(cachedUserRaw));
                }
            } else {
                if (onUnauthenticated) onUnauthenticated();
                else window.location.href = "login.html";
            }
        }
    });
}

export function clearCachedAuth() {
    try {
        localStorage.removeItem(AUTH_CACHE_KEY);
    } catch (e) {}
}

// 4. Önce Telefon Hafızasından Anında Gösteren, İnternet Varsa Canlı Güncelleyen onValue Sarmalayıcısı
export function onValueWithCache(db, tableName, callback) {
    // A) Telefon hafızasında kayıtlı veri varsa 0.01 saniyede ekrana bas (İnternetsiz kullanım)
    const cachedData = getCachedTable(tableName);
    if (cachedData) {
        try {
            callback(createMockSnapshot(cachedData));
        } catch (err) {
            console.error("Önbellek okuma hatası:", err);
        }
    }

    // B) Firebase canlı bağlantısını dinle (İnternet varsa veriyi çeker ve telefon hafızasını günceller)
    onValue(ref(db, tableName), (liveSnap) => {
        const val = liveSnap.exists() ? liveSnap.val() : {};
        setCachedTable(tableName, val);
        callback(liveSnap);
    }, (err) => {
        // İnternet veya yetki hatasında hafızadaki veriyle devam et
        console.warn(`Firebase (${tableName}) çevrimdışı modda çalışıyor.`);
    });
}

// 5. Hızlı Satış (Kasa) Çevrimdışı Kayıt ve Bekleyen Satış Kuyruğu
export function getPendingFastSales() {
    try {
        const raw = localStorage.getItem(PENDING_FAST_SALES_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function setPendingFastSales(list) {
    try {
        localStorage.setItem(PENDING_FAST_SALES_KEY, JSON.stringify(list || []));
        updateSyncBarUI();
    } catch (e) {}
}

export async function saveFastSaleOfflineSafe(db, saleRecord) {
    // Yerel Ciro Raporunda anında görünmesi için yerel önbelleğe de ekle
    const localKey = "offline_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const cachedFastSales = getCachedTable("hizli_satislar") || {};

    if (navigator.onLine) {
        try {
            // 4.5 saniye içinde Firebase yanıt vermezse çevrimdışı kuyruğa al
            const pushPromise = push(ref(db, "hizli_satislar"), saleRecord);
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error("TIMEOUT")), 4500)
            );
            await Promise.race([pushPromise, timeoutPromise]);
            return { synced: true };
        } catch (e) {
            // Bağlantı koptuysa yerel kuyruğa kaydet
        }
    }

    // Çevrimdışıysa yerel hafızaya ve bekleyenler kuyruğuna kaydet
    cachedFastSales[localKey] = { ...saleRecord, isOfflinePending: true };
    setCachedTable("hizli_satislar", cachedFastSales);

    const pending = getPendingFastSales();
    pending.push({ localKey, saleRecord });
    setPendingFastSales(pending);

    return { synced: false };
}

export async function flushPendingFastSales(db) {
    if (!navigator.onLine) return 0;
    const pending = getPendingFastSales();
    if (pending.length === 0) return 0;

    let sentCount = 0;
    const remaining = [];
    for (const item of pending) {
        try {
            await push(ref(db, "hizli_satislar"), item.saleRecord);
            sentCount++;
        } catch (e) {
            remaining.push(item);
        }
    }
    setPendingFastSales(remaining);
    return sentCount;
}

// 6. Tüm Veritabanını Tek Tuşla Telefon Hafızasına İndirme ("🔄 Güncelle" Butonu İşlevi)
export async function syncAllTablesNow(db, showAlert = false) {
    const syncBtn = document.getElementById("yamSyncNowBtn");
    if (syncBtn) {
        syncBtn.disabled = true;
        syncBtn.innerHTML = `<i class="fas fa-sync-alt fa-spin"></i> Güncelleniyor...`;
    }

    if (!navigator.onLine) {
        if (syncBtn) {
            syncBtn.disabled = false;
            syncBtn.innerHTML = `<i class="fas fa-sync-alt"></i> Güncelle`;
        }
        if (showAlert) {
            alert("Şu anda internet bağlantısı yok.\nUygulama telefon hafızasındaki son kayıtlı verilerle çalışmaya devam ediyor.");
        }
        updateSyncBarUI();
        return false;
    }

    try {
        // Önce bekleyen çevrimdışı hızlı satışlar varsa onları gönder
        const sentSales = await flushPendingFastSales(db);

        // Tüm tabloları çekip telefon hafızasına kaydet
        const tables = ["products", "customers", "deleted_products", "hizli_satislar"];
        await Promise.all(
            tables.map(async (tName) => {
                try {
                    const snap = await get(ref(db, tName));
                    setCachedTable(tName, snap.exists() ? snap.val() : {});
                } catch (e) {}
            })
        );

        localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
        updateSyncBarUI();

        if (showAlert) {
            const extraMsg = sentSales > 0 ? `\n(${sentSales} adet çevrimdışı satış sunucuya gönderildi)` : "";
            alert(`Veriler başarıyla güncellendi ve telefon hafızasına kaydedildi!${extraMsg}`);
        }
        return true;
    } catch (err) {
        if (showAlert) alert("Güncelleme sırasında bağlantı hatası: " + err.message);
        return false;
    } finally {
        if (syncBtn) {
            syncBtn.disabled = false;
            syncBtn.innerHTML = `<i class="fas fa-sync-alt"></i> Güncelle`;
        }
    }
}

// 7. Üst Çevrimdışı Durum & "🔄 Güncelle" Barı Arayüzü
function formatLastSyncTime() {
    const ts = parseInt(localStorage.getItem(LAST_SYNC_KEY) || "0");
    if (!ts) return "Henüz yedeklenmedi";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function updateSyncBarUI() {
    const dotEl = document.getElementById("yamSyncStatusDot");
    const textEl = document.getElementById("yamSyncStatusText");
    const timeEl = document.getElementById("yamSyncTimeText");
    if (!dotEl || !textEl || !timeEl) return;

    const isOnline = navigator.onLine;
    const pendingCount = getPendingFastSales().length;

    if (isOnline) {
        dotEl.style.background = "#22c55e";
        textEl.innerText = pendingCount > 0 ? `Çevrimiçi (${pendingCount} Bekleyen)` : "Çevrimiçi";
    } else {
        dotEl.style.background = "#f59e0b";
        textEl.innerText = pendingCount > 0
            ? `Çevrimdışı Hafıza (${pendingCount} Kayıt Bekliyor)`
            : "Çevrimdışı Mod (Hafıza)";
    }
    timeEl.innerText = `Son Güncelleme: ${formatLastSyncTime()}`;
}

export function mountOfflineBanner(db) {
    if (document.getElementById("yamOfflineSyncBar")) return;

    const style = document.createElement("style");
    style.textContent = `
        .yam-sync-bar {
            background: #1e293b;
            color: #f8fafc;
            padding: 7px 14px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 11px;
            gap: 8px;
            border-bottom: 1px solid #334155;
        }
        .yam-sync-left {
            display: flex;
            align-items: center;
            gap: 7px;
            flex-wrap: wrap;
        }
        .yam-sync-dot {
            width: 9px;
            height: 9px;
            border-radius: 50%;
            background: #22c55e;
            display: inline-block;
            flex-shrink: 0;
        }
        .yam-sync-status { font-weight: 800; color: #fff; }
        .yam-sync-time { color: #94a3b8; font-size: 10px; }
        .yam-sync-btn {
            background: #3b82f6;
            color: white;
            border: none;
            padding: 5px 11px;
            border-radius: 6px;
            font-size: 11px;
            font-weight: 800;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 5px;
            flex-shrink: 0;
            white-space: nowrap;
        }
        .yam-sync-btn:active { transform: scale(0.96); }
    `;
    document.head.appendChild(style);

    const bar = document.createElement("div");
    bar.id = "yamOfflineSyncBar";
    bar.className = "yam-sync-bar";
    bar.innerHTML = `
        <div class="yam-sync-left">
            <span class="yam-sync-dot" id="yamSyncStatusDot"></span>
            <span class="yam-sync-status" id="yamSyncStatusText">Kontrol ediliyor...</span>
            <span class="yam-sync-time" id="yamSyncTimeText"></span>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
            <button type="button" class="yam-sync-btn" id="yamInstallAppBtn" style="display:none; background:#16a34a;">
                <i class="fas fa-download"></i> Uygulamayı Kur
            </button>
            <button type="button" class="yam-sync-btn" id="yamSyncNowBtn">
                <i class="fas fa-sync-alt"></i> Güncelle
            </button>
        </div>
    `;

    const navbar = document.querySelector(".navbar") || document.querySelector(".header");
    if (navbar && navbar.parentNode) {
        navbar.parentNode.insertBefore(bar, navbar.nextSibling);
    } else {
        document.body.insertBefore(bar, document.body.firstChild);
    }

    document.getElementById("yamSyncNowBtn").onclick = () => {
        syncAllTablesNow(db, true);
    };

    const installBtnEl = document.getElementById("yamInstallAppBtn");
    if (installBtnEl) {
        if (deferredInstallPrompt) installBtnEl.style.display = "inline-flex";
        installBtnEl.onclick = async () => {
            if (!deferredInstallPrompt) return;
            deferredInstallPrompt.prompt();
            const { outcome } = await deferredInstallPrompt.userChoice;
            if (outcome === "accepted") {
                installBtnEl.style.display = "none";
            }
            deferredInstallPrompt = null;
        };
    }

    window.addEventListener("online", () => {
        updateSyncBarUI();
        syncAllTablesNow(db, false);
    });
    window.addEventListener("offline", () => {
        updateSyncBarUI();
    });

    updateSyncBarUI();

    // Sayfa açıldığında internet varsa arka planda sessizce bekleyen satışları gönder ve önbelleği tazele
    if (navigator.onLine) {
        flushPendingFastSales(db);
    }
}
