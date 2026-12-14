// progress.js — слоты сохранения и разблокировка мейкеров. localStorage + облако Пикабу Игры.
(function () {
  "use strict";

  const KEY = "cc_progress_v1";
  const DEFAULT_SLOTS = 1;
  const FREE_MAKERS = ["12678", "1382748", "1464051", "1469878", "475029"]; // первые 5 в сетке

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; }
  }
  function write(p) {
    try { localStorage.setItem(KEY, JSON.stringify(p)); }
    catch (e) { console.warn("[progress] localStorage write failed:", e); }
    if (window.GPBridge && GPBridge.saveProgress) GPBridge.saveProgress(p);
  }
  function ensure() {
    let p = read();
    if (!p) p = { unlockedSlots: DEFAULT_SLOTS, unlockedMakers: [], adFree: false, soundEnabled: true, restoredPurchases: [] };
    if (typeof p.unlockedSlots !== "number" || p.unlockedSlots < 1) p.unlockedSlots = DEFAULT_SLOTS;
    if (!Array.isArray(p.unlockedMakers)) p.unlockedMakers = [];
    if (typeof p.adFree !== "boolean") p.adFree = false;
    if (typeof p.soundEnabled !== "boolean") p.soundEnabled = true;
    if (!Array.isArray(p.restoredPurchases)) p.restoredPurchases = [];
    // бесплатные мейкеры всегда разблокированы
    for (const id of FREE_MAKERS) if (!p.unlockedMakers.includes(id)) p.unlockedMakers.push(id);
    return p;
  }

  window.Progress = {
    FREE_MAKERS,
    get: ensure,
    isAdFree() {
      return ensure().adFree === true ||
        !!(window.GPBridge && GPBridge.hasPermanent && GPBridge.hasPermanent("no_ads"));
    },
    setAdFree(v) { const p = ensure(); p.adFree = !!v; write(p); return p; },
    isSoundEnabled() { return ensure().soundEnabled !== false; },
    setSoundEnabled(v) { const p = ensure(); p.soundEnabled = !!v; write(p); return p; },
    isMakerFree(id) { return FREE_MAKERS.includes(id); },
    isMakerUnlocked(id) { return ensure().unlockedMakers.includes(id); },
    unlockMaker(id) {
      const p = ensure();
      if (!p.unlockedMakers.includes(id)) {
        p.unlockedMakers.push(id);
        write(p);
        // разблокировка не должна теряться при быстром выходе (дебаунс 500мс)
        if (window.GPBridge && GPBridge.syncNow) GPBridge.syncNow();
      }
      return p;
    },
    slots() { return ensure().unlockedSlots; },
    usedSlots() { return window.CharacterStore ? CharacterStore.list().length : 0; },
    hasFreeSlot() { return this.usedSlots() < this.slots(); },
    addSlots(n) { const p = ensure(); p.unlockedSlots += n; write(p); return p; },
    isPurchaseProcessed(key) { return ensure().restoredPurchases.includes(key); },
    markPurchaseProcessed(key) {
      const p = ensure();
      if (!p.restoredPurchases.includes(key)) { p.restoredPurchases.push(key); write(p); }
      return p;
    },
    // применить облачный прогресс (берём максимум, не откатываем).
    // silent=true — не пишем обратно в облако при загрузке (иначе лишний sync).
    applyCloud(data, silent) {
      if (!data) return;
      const p = ensure();
      if (typeof data.unlockedSlots === "number") p.unlockedSlots = Math.max(p.unlockedSlots, data.unlockedSlots);
      if (Array.isArray(data.unlockedMakers)) for (const id of data.unlockedMakers) if (!p.unlockedMakers.includes(id)) p.unlockedMakers.push(id);
      if (data.adFree === true) p.adFree = true;
      if (typeof data.soundEnabled === "boolean") p.soundEnabled = data.soundEnabled;
      if (Array.isArray(data.restoredPurchases)) for (const id of data.restoredPurchases) if (!p.restoredPurchases.includes(id)) p.restoredPurchases.push(id);
      if (!silent) write(p);
      else {
        try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
      }
    },
  };
})();
