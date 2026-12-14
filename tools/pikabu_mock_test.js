// pikabu_mock_test.js — smoke-тест моста с фейковым PkbSDK: восстановление покупок,
// порядок purchase→начислить→flush→consume, награда только при reward:true, кулдаун fullscreen.
global.window = global;
global.location = { hostname: "example.com", protocol: "https:" };
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
};

const calls = [];
let purchases = [
  { productId: "slots_10", purchaseId: "p1", isConsumable: true },
  { productId: "no_ads", purchaseId: "p2", isConsumable: false },
];
const storageData = {
  progress: { unlockedSlots: 3, unlockedMakers: [], adFree: false, soundEnabled: true, restoredPurchases: [] },
  characters: [],
};

const mockSdk = {
  on(ev) { calls.push("on:" + ev); },
  gameStarted() { calls.push("gameStarted"); },
  ads: {
    preloader: { isSupported: false, canShow: async () => false, show: async () => ({ rendered: false }) },
    fullscreen: { isSupported: true, canShow: async () => true, show: async () => { calls.push("fullscreen"); return { rendered: true }; } },
    rewarded: { isSupported: true, canShow: async () => true, show: async () => { calls.push("rewarded"); return { rendered: true, reward: true }; } },
  },
  store: {
    getProducts: async () => [
      { id: "slots_3", name: "+3 слота", price: 7900, currencyCode: "RUB", formattedPrice: "79 ₽" },
    ],
    purchase: async ({ productId }) => {
      calls.push("purchase:" + productId);
      if (productId === "slots_3") return { success: true, purchase: { purchaseId: "p_new", productId, isConsumable: true } };
      return { success: false, reason: "USER_CANCELLED" };
    },
    getPurchases: async () => purchases,
    consumePurchase: async (id) => {
      calls.push("consume:" + id);
      purchases = purchases.filter((p) => p.purchaseId !== id);
      return { success: true };
    },
  },
  storage: {
    get(k) { return storageData[k]; },
    set(k, v) { calls.push("set:" + k); storageData[k] = v; },
    getAll() { return storageData; },
    flush: async () => { calls.push("flush"); return { success: true }; },
  },
};
global.PkbSDK = { init: async () => mockSdk };

require("../js/characters.js");
require("../js/progress.js");
require("../js/pikabu.js");

const assert = (c, m) => { if (!c) { console.error("FAIL:", m); console.error("calls:", calls.join(" | ")); process.exit(1); } };

(async () => {
  GPBridge.init();
  await GPBridge.ready;
  assert(GPBridge.online === true, "online");
  assert(calls.includes("on:storageSaveError"), "подписка на storageSaveError");

  // восстановление: slots_10 начислен один раз и потреблён, no_ads — постоянный
  assert(Progress.slots() === 13, "restore +10 слотов (3+10), было " + Progress.slots());
  assert(calls.includes("consume:p1"), "consume восстановленной покупки");
  assert(GPBridge.hasPermanent("no_ads"), "no_ads восстановлен");
  assert(Progress.isAdFree(), "adFree включён");

  // повторный restore не начисляет дважды (ключ идемпотентности — purchaseId)
  const before = Progress.slots();
  purchases = [{ productId: "slots_10", purchaseId: "p1", isConsumable: true }];
  await GPBridge._restorePurchases();
  assert(Progress.isPurchaseProcessed("p1"), "ключ идемпотентности по purchaseId");
  assert(Progress.slots() === before, "слоты не задваиваются, было " + before);

  // покупка слотов: строго purchase → set(progress) → flush → consume
  calls.length = 0;
  const res = await GPBridge.buySlots("slots_3", 3);
  assert(res.ok, "buySlots ok");
  assert(Progress.slots() === before + 3, "слоты начислены");
  const seq = calls.join(",");
  const iBuy = seq.indexOf("purchase:slots_3");
  const iSet = seq.indexOf("set:progress");
  const iFlush = seq.indexOf("flush");
  const iConsume = seq.indexOf("consume:p_new");
  assert(iBuy > -1 && iSet > iBuy && iFlush > iSet && iConsume > iFlush, "порядок purchase→set→flush→consume: " + seq);

  // отмена покупки — тихо, без начислений
  const cancel = await GPBridge.buyProduct("no_ads");
  assert(cancel.ok === false && cancel.reason === "USER_CANCELLED", "USER_CANCELLED обработан");

  // награда только при reward:true (мок возвращает true)
  let rewarded = 0, failed = 0;
  await GPBridge.showRewarded(() => rewarded++, () => failed++);
  assert(rewarded === 1 && failed === 0, "reward выдан при reward:true");

  // fullscreen: кулдаун 120с — второй вызов не показывает (снимаем no_ads, чтобы fullscreen вообще был доступен)
  Progress.setAdFree(false);
  GPBridge._owned = {};
  calls.length = 0;
  GPBridge.showInterstitial();
  await new Promise((r) => setTimeout(r, 20));
  GPBridge.showInterstitial();
  await new Promise((r) => setTimeout(r, 20));
  assert(calls.filter((c) => c === "fullscreen").length === 1, "fullscreen не чаще раза в 120с");

  // gameStarted ровно один раз
  GPBridge.gameReady();
  GPBridge.gameReady();
  assert(calls.filter((c) => c === "gameStarted").length === 1, "gameStarted один раз");

  console.log("pikabu mock OK");
  process.exit(0);
})().catch((e) => { console.error("FAIL:", e); process.exit(1); });
