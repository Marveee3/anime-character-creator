// pikabu.js — мост SDK Пикабу Игры: реклама, покупки, облачные сохранения.
// Интерфейс совместим с бывшим GPBridge, чтобы app.js/progress.js/audio.js не менять.
// Офлайн (нет PkbSDK / init не ответил за 8с) мягко деградирует: реклама и покупки скрыты;
// имитация рекламы и покупок — только на localhost.
(function () {
  "use strict";

  const CONSUMABLES = { slots_3: 3, slots_10: 10, slots_25: 25 };
  const INTERSTITIAL_COOLDOWN_MS = 120000; // fullscreen: не чаще раза в 120 секунд
  const INIT_TIMEOUT_MS = 8000;
  const FLUSH_DEBOUNCE_MS = 3000;   // не чаще раза в несколько секунд
  const FLUSH_RETRY_MS = 15000;     // повтор после RATE_LIMIT / NETWORK_ERROR / QUOTA
  const FLUSH_MAX = 100;            // лимит площадки: 100 flush за 5 минут
  const FLUSH_WINDOW_MS = 300000;
  const STORAGE_BUDGET = 190 * 1024; // лимит площадки 200 КБ, оставляем запас
  const CLOUD_CHAR_CAP = 30;         // ponytail: режем хвост списка, не пишем бейз64-превью

  function isLocal() {
    const h = location.hostname;
    return h === "localhost" || h === "127.0.0.1";
  }
  function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function isMobile() { return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent); }

  // тост на случай ошибок, которые живут вне app.js (конфликт сохранений)
  let toastTimer = null;
  function toast(msg, ms) {
    try {
      const t = document.getElementById("toast");
      if (!t) return;
      t.textContent = msg;
      t.hidden = false;
      t.classList.add("is-show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { t.classList.remove("is-show"); t.hidden = true; }, ms || 3000);
    } catch (e) { /* нет DOM — молчим */ }
  }

  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });

  const Bridge = {
    sdk: null,
    online: false,
    ready: ready,
    _started: false,
    _gameStarted: false,
    _watchdog: null,
    _lastInterstitial: 0,
    _adShowing: false,
    _flushTimer: null,
    _flushTimes: [],
    _saveDisabled: false, // REVISION_CONFLICT: до перезагрузки сохранения не работают
    _owned: {},           // постоянные товары, подтверждённые при восстановлении

    init() {
      if (this._started) return this.ready;
      this._started = true;
      clearTimeout(this._watchdog);
      if (!window.PkbSDK || typeof window.PkbSDK.init !== "function") {
        resolveReady(); // SDK не загрузился / не внутри страницы Пикабу — офлайн
        return this.ready;
      }
      (async () => {
        try {
          const sdk = await Promise.race([
            window.PkbSDK.init(),
            wait(INIT_TIMEOUT_MS).then(() => { throw new Error("PkbSDK.init timeout"); }),
          ]);
          if (!sdk) throw new Error("PkbSDK.init: пустой sdk");
          this.sdk = sdk;
          this.online = true;
          await this._bootstrap();
        } catch (e) {
          console.warn("[pikabu] офлайн-режим:", e);
          this.sdk = null;
          this.online = false;
        } finally {
          resolveReady();
        }
      })();
      return this.ready;
    },

    async _bootstrap() {
      const sdk = this.sdk;
      try { sdk.on("storageSaveError", (reason) => this._onFlushError(reason)); } catch (e) {}
      await this._loadCloud();
      await this._restorePurchases();
      if (this.hasPermanent("no_ads")) this.setAdFree(true);
      await this._showPreloader(); // только мобильные, только до gameStarted()
    },

    // ---- availability ----
    hasAds() {
      if (isLocal()) return true;
      if (!this.online) return false;
      const ads = this.sdk.ads || {};
      return !!(ads.rewarded && ads.rewarded.isSupported) ||
             !!(ads.fullscreen && ads.fullscreen.isSupported) ||
             !!(ads.preloader && ads.preloader.isSupported);
    },
    canRewarded() {
      if (isLocal()) return true;
      return !!(this.online && this.sdk.ads.rewarded && this.sdk.ads.rewarded.isSupported);
    },
    canFullscreen() {
      if (this.isAdFree()) return false;
      return !!(this.online && this.sdk.ads.fullscreen && this.sdk.ads.fullscreen.isSupported);
    },
    canPayments() {
      if (isLocal()) return true;
      return this.online && !!(this.sdk && this.sdk.store);
    },

    // ---- language: у SDK нет documented getter-я, интерфейс всегда русский ----
    getLanguage() { return "ru"; },
    onLanguageChange() { /* события смены языка в SDK нет */ },

    // ---- advertising ----
    async _showPreloader() {
      if (!this.online || this.isAdFree() || !isMobile()) return;
      const ad = this.sdk.ads.preloader;
      if (!ad || !ad.isSupported) return;
      this._adShowing = true;
      if (window.AudioFX) AudioFX.setAdMuted(true); // музыка на загрузке — на паузу
      try {
        if (await ad.canShow()) await ad.show();
      } catch (e) {
        console.warn("[pikabu] preloader:", e);
      } finally {
        this._adShowing = false;
        if (window.AudioFX) AudioFX.setAdMuted(false);
      }
    },

    showInterstitial() {
      if (this.isAdFree() || !this.canFullscreen()) return;
      const now = Date.now();
      if (now - this._lastInterstitial < INTERSTITIAL_COOLDOWN_MS) return;
      const ad = this.sdk.ads.fullscreen;
      this._adShowing = true;
      if (window.AudioFX) AudioFX.setAdMuted(true);
      (async () => {
        try {
          const can = await ad.canShow(); // вызываем прямо перед показом
          if (!can) return;
          this._lastInterstitial = Date.now();
          await ad.show();
        } catch (e) {
          console.warn("[pikabu] fullscreen:", e);
        } finally {
          this._adShowing = false;
          if (window.AudioFX) AudioFX.setAdMuted(false);
        }
      })();
    },

    // награда ТОЛЬКО если show() вернул reward: true
    async showRewarded(onReward, onFail) {
      if (this.isAdFree()) { if (onReward) onReward(); return; }
      if (!this.online) {
        if (isLocal()) { setTimeout(() => { if (onReward) onReward(); }, 250); return; }
        if (onFail) onFail("not_supported");
        return;
      }
      const ad = this.sdk.ads.rewarded;
      if (!ad || !ad.isSupported) { if (onFail) onFail("not_supported"); return; }
      let can = false;
      try { can = await ad.canShow(); } catch (e) { /* недоступно */ }
      if (!can) { if (onFail) onFail("not_supported"); return; }
      this._adShowing = true;
      if (window.AudioFX) AudioFX.setAdMuted(true);
      try {
        const res = await ad.show();
        if (res && res.reward) {
          if (onReward) onReward();
        } else if (onFail) {
          onFail(res && res.rendered === false ? "not_rendered" : "not_watched");
        }
      } catch (e) {
        console.warn("[pikabu] rewarded:", e);
        if (onFail) onFail("not_rendered");
      } finally {
        this._adShowing = false;
        if (window.AudioFX) AudioFX.setAdMuted(false);
      }
    },

    // ---- payments ----
    hasPermanent(tag) { return tag === "no_ads" && !!this._owned.no_ads; },

    async getCatalog() {
      if (!this.canPayments() || !this.online) return [];
      try {
        const products = await this.sdk.store.getProducts();
        return (products || []).map((p) => ({
          tag: p.id, id: p.id,
          price: p.price, currencySymbol: "₽",
          priceFormatted: p.formattedPrice,
        }));
      } catch (e) {
        console.warn("[pikabu] catalog:", e);
        return [];
      }
    },

    async buyProduct(tag) {
      if (!this.online) {
        if (!isLocal()) return { ok: false, tag, error: new Error("payments unavailable") };
        await wait(300);
        return { ok: true, tag, offline: true };
      }
      // форма оплаты (и возможное окно авторизации) — звук на паузу
      if (window.AudioFX) AudioFX.setAdMuted(true);
      try {
        const r = await this.sdk.store.purchase({ productId: tag });
        if (r && r.success) return { ok: true, tag, purchase: r.purchase };
        const reason = (r && r.reason) || "UNKNOWN";
        if (reason === "USER_CANCELLED") return { ok: false, tag, reason, cancelled: true };
        if (reason === "NON_CONSUMABLE_ALREADY_OWNED") return { ok: true, tag, already: true };
        console.warn("[pikabu] purchase failed:", reason);
        return { ok: false, tag, reason };
      } catch (e) {
        console.warn("[pikabu] purchase:", e);
        return { ok: false, tag, error: e, reason: "UNKNOWN" };
      } finally {
        if (window.AudioFX) AudioFX.setAdMuted(false);
      }
    },

    // порядок: purchase → начислить → flush → consumePurchase
    async buySlots(tag, n) {
      if (!Object.prototype.hasOwnProperty.call(CONSUMABLES, tag)) return { ok: false, tag };
      const res = await this.buyProduct(tag);
      if (!res.ok) return res;
      if (window.Progress) Progress.addSlots(n);
      if (this.online && res.purchase) {
        // фиксируем до consume, чтобы не начислить дважды при сбое consume
        if (window.Progress) Progress.markPurchaseProcessed(String(res.purchase.purchaseId));
        await this.syncNow(); // принудительное сохранение
        try { await this.sdk.store.consumePurchase(res.purchase.purchaseId); }
        catch (e) { console.warn("[pikabu] consume:", e); }
      }
      return res;
    },

    async buyAdFree() {
      const res = await this.buyProduct("no_ads");
      if (!res.ok) return res;
      if (this.online) this._owned.no_ads = true;
      this.setAdFree(true);
      if (this.online) await this.syncNow();
      return res;
    },

    setAdFree(v) {
      if (window.Progress) Progress.setAdFree(!!v);
    },
    isAdFree() { return !!(window.Progress && Progress.isAdFree()); },

    // ---- restore unprocessed purchases (ключ идемпотентности — purchaseId) ----
    async _restorePurchases() {
      if (!this.online) return;
      let purchases = [];
      try { purchases = await this.sdk.store.getPurchases(); } catch (e) { console.warn("[pikabu] getPurchases:", e); return; }
      let changed = false;
      for (const p of purchases || []) {
        if (!p || !p.productId) continue;
        if (!p.isConsumable) {
          if (p.productId === "no_ads") { this._owned.no_ads = true; changed = true; }
          continue;
        }
        const n = CONSUMABLES[p.productId];
        if (!n) continue;
        const key = String(p.purchaseId);
        if (window.Progress && !Progress.isPurchaseProcessed(key)) {
          Progress.addSlots(n);
          Progress.markPurchaseProcessed(key);
          changed = true;
        }
        // consume при сбое повторим при следующем запуске (покупка останется в списке)
        try { await this.sdk.store.consumePurchase(p.purchaseId); }
        catch (e) { console.warn("[pikabu] restore consume:", e); }
      }
      if (changed) await this.syncNow();
    },

    // ---- cloud saves: progress / characters (key-value, значения — объекты, не строки) ----
    async _loadCloud() {
      if (!this.online) return;
      try {
        const p = this.sdk.storage.get("progress");
        if (p && typeof p === "object") Progress.applyCloud(p, true);
      } catch (e) { console.warn("[pikabu] cloud progress:", e); }
      try {
        const arr = this.sdk.storage.get("characters");
        if (Array.isArray(arr) && window.CharacterStore) {
          for (const c of arr) if (c && c.id && c.makerId && c.appearance) CharacterStore.upsert(c);
        }
      } catch (e) { console.warn("[pikabu] cloud characters:", e); }
    },

    saveProgress(p) {
      if (!this.online || this._saveDisabled) return;
      try {
        this.sdk.storage.set("progress", p);
        this._scheduleFlush();
      } catch (e) { console.warn("[pikabu] save progress:", e); }
    },

    saveCharacters(list) {
      if (!this.online || this._saveDisabled) return;
      try {
        let compact = (list || []).slice(0, CLOUD_CHAR_CAP).map((c) => ({
          id: c.id, makerId: c.makerId, name: c.name || "",
          appearance: c.appearance || {}, createdAt: c.createdAt, updatedAt: c.updatedAt,
        }));
        this.sdk.storage.set("characters", compact);
        // лимит 200 КБ на всё хранилище — обрезаем хвост списка
        while (compact.length && this._storageBytes() > STORAGE_BUDGET) {
          compact = compact.slice(0, -1);
          this.sdk.storage.set("characters", compact);
        }
        this._scheduleFlush();
      } catch (e) { console.warn("[pikabu] save characters:", e); }
    },

    _storageBytes() {
      try {
        return new TextEncoder().encode(JSON.stringify(this.sdk.storage.getAll())).byteLength;
      } catch (e) { return 0; }
    },
    _trimCloud() {
      try {
        const st = this.sdk.storage;
        const chars = st.get("characters");
        if (Array.isArray(chars) && chars.length) st.set("characters", chars.slice(0, Math.floor(chars.length / 2)));
        if (this._storageBytes() > STORAGE_BUDGET) st.set("characters", []);
      } catch (e) { console.warn("[pikabu] trim:", e); }
    },

    _scheduleFlush(delay) {
      if (this._flushTimer) return; // дебаунс: пиггигбек на уже поставленный таймер
      this._flushTimer = setTimeout(() => { this._flushTimer = null; this.syncNow(); }, delay || FLUSH_DEBOUNCE_MS);
    },
    _canFlushRate() {
      const now = Date.now();
      this._flushTimes = this._flushTimes.filter((t) => now - t < FLUSH_WINDOW_MS);
      return this._flushTimes.length < FLUSH_MAX;
    },
    async syncNow() {
      if (!this.online || this._saveDisabled) return;
      if (this._flushTimer) { clearTimeout(this._flushTimer); this._flushTimer = null; }
      if (!this._canFlushRate()) { this._scheduleFlush(FLUSH_RETRY_MS); return; }
      this._flushTimes.push(Date.now());
      try {
        const r = await this.sdk.storage.flush();
        if (r && r.success) return;
        this._onFlushError(r && r.reason);
      } catch (e) { console.warn("[pikabu] flush:", e); }
    },
    _onFlushError(reason) {
      if (this._saveDisabled) return;
      if (reason === "REVISION_CONFLICT") {
        this._saveDisabled = true;
        toast("Прогресс изменён в другом окне. Перезагрузите страницу, чтобы снова включить сохранения.", 5000);
        return;
      }
      if (reason === "QUOTA_EXCEEDED") { this._trimCloud(); this._scheduleFlush(FLUSH_RETRY_MS); return; }
      if (reason === "RATE_LIMIT" || reason === "NETWORK_ERROR") { this._scheduleFlush(FLUSH_RETRY_MS); return; }
      console.warn("[pikabu] storageSaveError:", reason);
    },

    // ---- analytics: в SDK документированной аналитики нет — заглушки ----
    trackView() {},
    trackGoal() {},
    trackTime() {},

    // ---- lifecycle ----
    gameReady() {
      if (this._gameStarted || !this.online) return;
      this._gameStarted = true;
      try { this.sdk.gameStarted(); } catch (e) { console.warn("[pikabu] gameStarted:", e); }
    },
    gameplayStart() {}, // у SDK нет событий gameplay-сессии
    gameplayStop() {},
  };

  window.GPBridge = Bridge;
  // onload скрипта SDK может сработать до загрузки игры — initSDK() ставит флаг;
  // если скрипт не пришёл вообще, watchdog уводит в офлайн.
  Bridge._watchdog = setTimeout(() => Bridge.init(), INIT_TIMEOUT_MS + 500);
  if (window.__pkbSdkLoaded) Bridge.init();
})();
