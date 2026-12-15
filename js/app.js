// app.js — CreatorEngine: hub, композит, гейтинг, реклама, покупки, загрузка, переходы, подтверждения.
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const stage = $("#stage");
  const ctx = stage.getContext("2d");
  // Базовый размер сцены UI (600x600). stage.width/height меняется только на
  // время экспорта PNG (render(3)); превью всегда рисуются в базовом размере.
  const STAGE_BASE = { w: stage.width, h: stage.height };

  const SLOT_PACKS = [
    { tag: "slots_3", n: 3 },
    { tag: "slots_10", n: 10 },
    { tag: "slots_25", n: 25 },
  ];

  let current = {
    makerId: null, characterId: null, config: null,
    zmap: {}, byPart: new Map(), state: {}, activePart: null, renderToken: 0,
  };
  let catalogCache = null;
  let makerStartedAt = 0; //ponytail: один таймер на сессию, без per-maker истории

  // ===================== THUMB CACHE =====================
  // base64-превью живут отдельным ключом cc_thumbnails_v1, а не в записи
  // персонажа: запись в cc_characters_v1 остаётся лёгкой (в облако уходит только
  // appearance — лимит 200 КБ), список рендерится из кэша без canvas.
  const ThumbCache = (() => {
    const KEY = "cc_thumbnails_v1";
    const MAX = 60; // ~30 слотов + запас; старые вытесняются по порядку записи
    // Пустое/битое превью (белый квадрат от старого бага) — не показываем:
    // dataURL реального персонажа на порядок больше, чем прозрачная заглушка.
    // Такое значение отклоняется при чтении → карточка перерисуется лениво
    // и перезапишет испорченную запись (самолечение без миграции ключа).
    const MIN_CHARS = 2500;
    let map = null;
    function valid(u) { return u && u.length >= MIN_CHARS ? u : null; }
    function load() {
      if (!map) { try { map = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { map = {}; } }
      return map;
    }
    function persist() {
      const m = load();
      const ids = Object.keys(m); // порядок вставки → вытесняем самые старые
      for (const id of ids.slice(0, Math.max(0, ids.length - MAX))) delete m[id];
      try { localStorage.setItem(KEY, JSON.stringify(m)); }
      catch (e) { console.warn("[thumbs] localStorage write failed:", e); }
    }
    return {
      get(id) { return id ? valid(load()[id]) : null; },
      valid,
      set(id, url) { if (id && url) { load()[id] = url; persist(); } },
    };
  })();

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // ===================== TOAST =====================
  let toastTimer = null;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false; t.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove("is-show"); t.hidden = true; }, 1600);
  }
  function T(key, params) { return window.I18n ? I18n.t(key, params) : key; }
  function sfx(name) { if (window.AudioFX) AudioFX.play(name); }

  // ===================== LOADER (кот) =====================
  function buildCatLoader() {
    const L = $("#loader");
    if (L.childElementCount) return;
    const cat = document.createElement("div");
    cat.className = "cat";
    const N = 30, start = -20, end = 18.6667, step = (end - start) / (N - 1);
    for (let i = 0; i < N; i++) {
      const s = document.createElement("div");
      s.className = "cat__segment";
      s.style.transform = `translate(-50%,-50%) rotate(${start + i * step}deg)`;
      s.style.setProperty("--d", (i * 0.02) + "s");
      cat.appendChild(s);
    }
    L.appendChild(cat);
  }
  const showLoader = () => { $("#loader").hidden = false; };
  const hideLoader = () => { $("#loader").hidden = true; };

  // ===================== TILES TRANSITION =====================
  function buildTiles() {
    const tr = $("#transition");
    const size = 52;
    const box = $("#frame");
    const cols = Math.max(1, Math.ceil(box.offsetWidth / size));
    const rows = Math.max(1, Math.ceil(box.offsetHeight / size));
    tr.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    tr.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    tr.innerHTML = "";
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const t = document.createElement("div");
        t.className = "tile";
        t.style.setProperty("--td", ((c + r) * 0.02) + "s");
        tr.appendChild(t);
      }
    tr._wait = (cols + rows) * 0.02 * 1000 + 400;
  }
  async function coverTiles() {
    buildTiles();
    const tr = $("#transition");
    tr.hidden = false;
    tr.classList.remove("is-cover");
    void tr.offsetWidth;
    tr.classList.add("is-cover");
    await wait(tr._wait);
  }
  async function revealTiles() {
    const tr = $("#transition");
    tr.classList.remove("is-cover");
    await wait(tr._wait);
    tr.hidden = true;
  }

  // ===================== CONFIRM MODAL =====================
  function openConfirm({ title, msg, actions }) {
    $("#confirm-title").textContent = title || "";
    $("#confirm-msg").textContent = msg || "";
    const box = $("#confirm-actions");
    box.innerHTML = "";
    for (const a of actions) {
      const b = document.createElement("button");
      b.className = "btn " + (a.kind || "btn--ghost");
      if (a.icon) b.innerHTML = IconSvg(a.icon) + (a.label ? `<span>${a.label}</span>` : "");
      else b.textContent = a.label || "";
      b.addEventListener("click", () => { closeConfirm(); if (a.onClick) a.onClick(); });
      box.appendChild(b);
    }
    $("#confirm-modal").hidden = false;
  }
  const closeConfirm = () => { $("#confirm-modal").hidden = true; };

  // ===================== HUB =====================
  function isMakerAvailable(id) {
    return Progress.isMakerUnlocked(id) || !GPBridge.canRewarded();
  }

  function renderHub() {
    const grid = $("#maker-grid");
    grid.innerHTML = "";
    const canAd = GPBridge.canRewarded();
    for (const id of MakerLib.list()) {
      const unlocked = isMakerAvailable(id);
      const card = document.createElement("div");
      card.className = "maker-card maker-card--loading" + (unlocked ? "" : " is-locked");
      card.dataset.id = id;

      const prev = document.createElement("div");
      prev.className = "maker-card__preview";
      // путь один для всех превью: loadImage даёт decode()+повтор при сбое,
      // вместо голого new Image() без повтора и проверки декодирования
      MakerLib.loadImage(MakerLib.previewUrl(id), false).then(
        (im) => { prev.style.backgroundImage = `url("${im.src}")`; card.classList.remove("maker-card--loading"); },
        () => card.classList.remove("maker-card--loading") // оставляем серую заглушку, не белый квадрат
      );
      card.appendChild(prev);

      if (!unlocked) {
        const lock = document.createElement("div");
        lock.className = "card-lock";
        lock.innerHTML = '<span class="card-lock__badge">' + IconSvg("ad") + '</span><span class="card-lock__label">' + T("hub.open") + '</span>';
        card.appendChild(lock);
      }
      card.addEventListener("click", () => {
        if (isMakerAvailable(id)) { sfx("open"); enterCreator(id); }
        else requestUnlock(id);
      });
      grid.appendChild(card);
    }
    renderSaved();
  }

  function requestUnlock(id) {
    if (!GPBridge.canRewarded()) { Progress.unlockMaker(id); renderHub(); enterCreator(id); return; }
    toast(T("toast.loading_ad"));
    GPBridge.showRewarded(() => {
      GPBridge.trackGoal("REWARD_OK");
      Progress.unlockMaker(id);
      sfx("reward");
      toast(T("toast.maker_unlocked"));
      renderHub();
      enterCreator(id);
    }, (reason) => toast(T(reason === "not_watched" ? "toast.ad_not_watched" : "toast.ad_unavailable")));
  }

  // Ленивый рендер превью: карточка без превью в кэше получает заглушку
  // (класс .maker-card--loading переиспользует полоски из css/style.css —
  // правок стилей не нужно) и рендерится canvas'ом только когда попадает
  // в видимую область.
  let thumbObserver = null;
  function ensureThumbObserver() {
    if (thumbObserver) return thumbObserver;
    thumbObserver = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const card = e.target;
        thumbObserver.unobserve(card); // одноразово: пересборка карточки = новый observe
        const ch = card._char;
        if (!ch) continue;
        const prev = card.querySelector(".saved-card__preview");
        renderThumb(ch)
          .then((url) => {
            if (!card.isConnected) return; // карточку удалили, пока рисовали
            if (url && prev) prev.style.backgroundImage = `url("${url}")`;
          })
          .catch(() => {}) // нет конфига/спрайтов — остаётся заглушка
          .then(() => card.classList.remove("maker-card--loading"));
      }
    }, { rootMargin: "120px" }); // грузим чуть раньше появления
    return thumbObserver;
  }

  // Отрисовка превью персонажа из WebP-слоёв, когда кэша нет (например,
  // персонаж пришёл из облака без thumbnail). Результат греет ThumbCache.
  // Сбой загрузки слоя — throw: наблюдатель получит отказ и НЕ закэширует
  // пустое превью (иначе белый квадрат жил бы в кэше вечно).
  async function renderThumb(ch) {
    const cfg = await MakerLib.loadConfig(ch.makerId); // кэшируется внутри MakerLib
    const layers = collectLayers(cfg, ch.appearance || {}, ch.makerId);
    if (!layers.length) throw new Error("нет слоёв для превью");
    const images = await Promise.all(layers.map((l) => MakerLib.loadImage(l.url, true)));
    const c = document.createElement("canvas");
    c.width = STAGE_BASE.w; c.height = STAGE_BASE.h; // превью всегда 600x600, даже во время экспорта
    const g = c.getContext("2d");
    for (let i = 0; i < layers.length; i++) if (images[i]) drawSprite(g, images[i], layers[i].box, c.width, c.height, 1);
    const url = c.toDataURL("image/webp", 0.85);
    ThumbCache.set(ch.id, url);
    return url;
  }

  function renderSaved() {
    const section = $("#saved-section");
    const grid = $("#saved-grid");
    const chars = CharacterStore.list().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!chars.length) { section.hidden = true; grid.innerHTML = ""; return; }
    section.hidden = false;
    $("#saved-count").textContent = "(" + chars.length + ")";
    grid.innerHTML = "";
    if (thumbObserver) thumbObserver.disconnect(); // карточки старой пересборки уходят в null
    const obs = ensureThumbObserver();
    for (const ch of chars) {
      const card = document.createElement("div");
      card.className = "saved-card";
      const prev = document.createElement("div");
      prev.className = "saved-card__preview";
      // сначала кэш cc_thumbnails_v1, fallback — легаси-поле записи;
      // valid() отбрасывает пустые/битые значения (см. ThumbCache)
      const thumb = ThumbCache.get(ch.id) || ThumbCache.valid(ch.thumbnail);
      if (thumb) prev.style.backgroundImage = `url("${thumb}")`;
      else { card.classList.add("maker-card--loading"); card._char = ch; obs.observe(card); } // заглушка до ленивого рендера
      card.appendChild(prev);
      const del = document.createElement("button");
      del.className = "saved-card__del";
      del.setAttribute("aria-label", T("hub.delete"));
      del.innerHTML = IconSvg("close");
      del.addEventListener("click", (e) => { e.stopPropagation(); CharacterStore.remove(ch.id); renderSaved(); toast(T("toast.deleted")); });
      card.appendChild(del);
      card.addEventListener("click", () => enterCreator(ch.makerId, ch.id));
      grid.appendChild(card);
    }
  }

  function showHub() {
    $("#view-hub").hidden = false;
    $("#view-creator").hidden = true;
    $("#btn-back").hidden = true;
    $(".topbar__title").textContent = T("topbar.title");
    current.makerId = null;
    renderSaved();
  }
  function showCreator() {
    $("#view-hub").hidden = true;
    $("#view-creator").hidden = false;
    $("#btn-back").hidden = false;
  }

  // ===================== CREATOR =====================
  async function enterCreator(makerId, characterId) {
    await coverTiles();
    showLoader();
    showCreator();
    try {
      await buildCreator(makerId, characterId);
    } catch (e) {
      toast(T("toast.load_error"));
      hideLoader(); showHub(); revealTiles(); return;
    }
    makerStartedAt = Date.now();
    GPBridge.trackView("/maker/" + encodeURIComponent(makerId));
    GPBridge.trackGoal("MAKER_OPEN");
    await preloadThumbs();
    hideLoader();
    await revealTiles();
    GPBridge.gameplayStart();
  }

  async function buildCreator(makerId, characterId) {
    $(".topbar__title").textContent = T("topbar.title");
    const cfg = await MakerLib.loadConfig(makerId);
    const zmap = zmapOf(cfg); // был цикл по renderOrder_layers
    const byPart = new Map();
    for (const p of cfg.parts) byPart.set(String(p.pId), p);
    const saved = characterId ? CharacterStore.get(characterId) : null;
    const valid = saved && saved.makerId === makerId;
    current = { makerId, characterId: valid ? saved.id : null, config: cfg, zmap, byPart, state: {}, activePart: null, renderToken: 0 };
    initState(cfg);
    if (valid) applyAppearance(cfg, saved.appearance);
    renderPartTabs(cfg);
    selectPart(String(cfg.parts[0].pId));
    // первый кадр: до 3 попыток (транзиентные сбои сети), затем честный отказ
    let r = "error";
    for (let i = 0; i < 3 && r !== true; i++) r = await render();
    if (r !== true) throw new Error("initial render failed");
  }

  async function preloadThumbs() {
    if (!current.config) return;
    const urls = [];
    for (const part of current.config.parts) { const u = partTabThumb(part); if (u) urls.push(u); }
    const active = current.byPart.get(String(current.activePart));
    if (active) for (const item of active.items || []) { const l = item.thumb ? thumbLocal(item.thumb) : null; if (l) urls.push(MakerLib.partThumbUrl(current.makerId, l)); }
    await Promise.all(urls.map((u) => MakerLib.loadImage(u, false).catch(() => {})));
  }

  async function preloadPreviews() {
    const ps = MakerLib.list().map((id) => MakerLib.loadImage(MakerLib.previewUrl(id), false).catch(() => {}));
    await Promise.race([Promise.all(ps), wait(4000)]);
  }

  function initState(cfg) {
    for (const part of cfg.parts) {
      const d = part.default || {};
      const firstItem = (part.items && part.items[0]) || null;
      const firstColor = (part.colors && part.colors[0]) || null;
      current.state[String(part.pId)] = {
        itmId: d.itmId != null ? d.itmId : (firstItem ? firstItem.itmId : null),
        cId: d.cId != null ? d.cId : (firstColor ? firstColor.cId : null),
      };
    }
  }
  function applyAppearance(cfg, appearance) {
    if (!appearance) return;
    for (const part of cfg.parts) {
      const a = appearance[String(part.pId)];
      if (a) current.state[String(part.pId)] = { itmId: a.itmId, cId: a.cId };
    }
  }

  function thumbLocal(fullUrl) { return fullUrl ? "thumbs/" + fullUrl.split("/").pop() : null; }
  function partTabThumb(part) {
    const def = current.state[String(part.pId)];
    const item = (part.items || []).find((i) => i.itmId === (def && def.itmId)) || (part.items || [])[0];
    const local = item && item.thumb ? thumbLocal(item.thumb) : null;
    return local ? MakerLib.partThumbUrl(current.makerId, local) : null;
  }

  function renderPartTabs(cfg) {
    const nav = $("#part-tabs");
    nav.innerHTML = "";
    for (const part of cfg.parts) {
      const tab = document.createElement("button");
      tab.className = "part-tab";
      tab.dataset.pid = String(part.pId);
      const url = partTabThumb(part);
      if (url) tab.style.backgroundImage = `url("${url}")`;
      tab.addEventListener("click", () => selectPart(String(part.pId)));
      nav.appendChild(tab);
    }
  }
  function markActiveTab() {
    for (const t of document.querySelectorAll(".part-tab")) t.classList.toggle("is-active", t.dataset.pid === String(current.activePart));
  }
  function selectPart(pid) { current.activePart = pid; markActiveTab(); renderItemGrid(); renderColorRow(); }

  function renderItemGrid() {
    const part = current.byPart.get(String(current.activePart));
    const grid = $("#item-grid");
    grid.innerHTML = "";
    if (!part) return;
    const sel = current.state[String(current.activePart)];
    const canRemove = part.transform && part.transform.isRmv;
    const noneActive = sel.itmId == null || sel.itmId === 0;
    if (canRemove) {
      const none = document.createElement("button");
      none.className = "item-thumb item-thumb--none" + (noneActive ? " is-active" : "");
      none.textContent = "∅";
      none.addEventListener("click", () => { sel.itmId = null; renderItemGrid(); render(); });
      grid.appendChild(none);
    }
    for (const item of part.items || []) {
      const b = document.createElement("button");
      b.className = "item-thumb" + (item.itmId === sel.itmId ? " is-active" : "");
      const local = item.thumb ? thumbLocal(item.thumb) : null;
      if (local) b.style.backgroundImage = `url("${MakerLib.partThumbUrl(current.makerId, local)}")`;
      b.addEventListener("click", () => { sel.itmId = item.itmId; renderItemGrid(); render(); });
      grid.appendChild(b);
    }
  }

  function renderColorRow() {
    const part = current.byPart.get(String(current.activePart));
    const row = $("#color-row");
    row.innerHTML = "";
    const colors = (part && part.colors) || [];
    if (colors.length <= 1) { row.hidden = true; return; }
    row.hidden = false;
    const sel = current.state[String(current.activePart)];
    for (const c of colors) {
      const s = document.createElement("button");
      s.className = "color-swatch" + (c.cId === sel.cId ? " is-active" : "");
      s.style.background = c.cd || "#ccc";
      s.addEventListener("click", () => { sel.cId = c.cId; renderColorRow(); render(); });
      row.appendChild(s);
    }
  }

  // ---------- композит ----------
  function zmapOf(cfg) {
    const z = {};
    for (const l of cfg.renderOrder_layers || []) z[l.layerId] = l.z;
    return z;
  }
  // collectLayers(cfg, state, makerId) — параметры вместо замыкания на current,
  // чтобы переиспользовать для ленивого превью в списке, где current не заполнен.
  function collectLayers(cfg, state, makerId) {
    const zmap = zmapOf(cfg);
    const out = [];
    for (const part of cfg.parts) {
      const sel = state[String(part.pId)];
      if (!sel || sel.itmId == null) continue;
      const item = (part.items || []).find((i) => i.itmId === sel.itmId);
      if (!item || !item.layers) continue;
      for (const [lid, layer] of Object.entries(item.layers)) {
        const colors = layer.colors || {};
        const variant = colors[String(sel.cId)] || Object.values(colors)[0];
        if (!variant) continue;
        out.push({ z: zmap[lid] != null ? zmap[lid] : 9999, url: MakerLib.spriteUrl(makerId, variant.local), box: variant.box || null });
      }
    }
    out.sort((a, b) => a.z - b.z);
    return out;
  }

  // Cropped WebP sprites carry a box in 600x600 stage coordinates.
  // ЗАМЕНЕНО: box[i] * scale — координаты сцены 600x600, на канвасе 600*scale
  // (по формуле box[i] * w/600 это то же самое, но scale задаётся явно).
  function drawSprite(g, img, box, w, h, scale = 1) {
    if (!box) return g.drawImage(img, 0, 0, w, h);
    g.drawImage(img, box[0] * scale, box[1] * scale, box[2] * scale, box[3] * scale);
  }

  async function render(scale = 1) {
    // true — кадр отрисован; false — устарел (перехвачен более новым render);
    // "error" — слой не загрузился: канвас НЕ трогаем (остаётся предыдущий кадр),
    // вызывающий не должен сохранять такой кадр как превью.
    const token = ++current.renderToken;
    const layers = collectLayers(current.config, current.state, current.makerId);
    if (!layers.length) return "error"; // нечего рисовать — пустоту не сохраняем
    let images;
    try {
      // без catch: сбой любого слоя = отказ кадра, а не молча пропущенный слой
      images = await Promise.all(layers.map((l) => MakerLib.loadImage(l.url, true)));
    } catch (e) {
      console.warn("[render] слой не загрузился, канвас не очищен:", e);
      return token === current.renderToken ? "error" : false;
    }
    if (token !== current.renderToken) return false;
    const w = Math.round(STAGE_BASE.w * scale), h = Math.round(STAGE_BASE.h * scale);
    if (stage.width !== w || stage.height !== h) { stage.width = w; stage.height = h; }
    // Смена width/height сбрасывает состояние контекста, поэтому фильтрация
    // выставляется после ресайза и перед циклом отрисовки — при каждом вызове
    // render(). Без этого scale>1 растягивал спрайты со сглаживанием 'low' (мыло).
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < layers.length; i++) if (images[i]) drawSprite(ctx, images[i], layers[i].box, w, h, scale);
    return true;
  }

  // ---------- сохранение (гейт слотов) ----------
  async function saveCharacter() {
    if (current.characterId == null && !Progress.hasFreeSlot()) { openSlotModal(); return; }
    await doSave();
  }
  async function doSave() {
    // fullscreen-реклама — только между сессиями, показываем при выходе
    // toDataURL() строго после фактической отрисовки: render() мог вернуться без
    // рисунка (перехвачен более новым вызовом — смена цвета во время сохранения).
    // "error" = слой не загрузился — не сохраняем пустое/частичное превью.
    let res = false;
    while (res === false) res = await render();
    if (res !== true) { toast(T("toast.load_error")); return; }
    const thumb = stage.toDataURL("image/webp", 0.85);
    // thumbnail в запись не пишем ("" → null у новой записи) — единственный
    // источник base64 теперь ThumbCache; в облако и так не уходило (GPBridge режет
    // до appearance), дубликат в cc_characters_v1 больше не растёт.
    const saved = CharacterStore.save(current.makerId, current.state, "", "", current.characterId);
    ThumbCache.set(saved.id, thumb);
    current.characterId = saved.id;
    sfx("save");
    toast(T("toast.saved"));
    GPBridge.trackGoal("CHAR_SAVE");
  }

  // ---------- модалка слотов ----------
  function openSlotModal() {
    GPBridge.trackGoal("SLOT_MODAL");
    $("#slot-status").textContent = T("slot.status", { used: Progress.usedSlots(), total: Progress.slots() });
    syncSlotOptions();
    renderProductList();
    refreshAdFreeUI();
    $("#slot-modal").hidden = false;
  }
  const closeSlotModal = () => { $("#slot-modal").hidden = true; };
  async function renderProductList() {
    const list = $("#product-list");
    list.innerHTML = "";
    if (!GPBridge.canPayments()) { list.hidden = true; return; }
    list.hidden = false;
    if (catalogCache === null) {
      catalogCache = await GPBridge.getCatalog();
      if (!catalogCache.length) catalogCache = null; // не кэшируем пустой ответ навсегда
    }
    const cat = catalogCache || [];
    for (const pack of SLOT_PACKS) {
      const prod = cat.find((p) => p.tag === pack.tag);
      let price = T("slot.buy");
      if (prod && prod.priceFormatted) price = prod.priceFormatted;
      else if (prod && prod.price != null) price = String(prod.price) + " " + (prod.currencySymbol || "");
      const row = document.createElement("button");
      row.className = "opt opt--product";
      row.innerHTML = '<span class="opt__icon">' + IconSvg("plus") + '</span><span class="opt__text"><b>' + T("slot.slots_n", { n: pack.n }) + '</b><small>' + price + '</small></span><span class="opt__coin">' + IconSvg("coin") + "</span>";
      row.addEventListener("click", () => buySlots(pack));
      list.appendChild(row);
    }
  }
  async function buySlots(pack) {
    const res = await GPBridge.buySlots(pack.tag, pack.n);
    if (res.ok) { GPBridge.trackGoal("SLOT_BUY_OK"); sfx("reward"); toast(T("toast.slots_added", { n: pack.n })); closeSlotModal(); await doSave(); }
    else if (!res.cancelled) toast(T("toast.purchase_cancelled")); // USER_CANCELLED — тихо
  }

  // ---------- ин-ап «отключить рекламу» ----------
  async function buyAdFree() {
    if (Progress.isAdFree()) { toast(T("toast.adfree_already")); return; }
    const res = await GPBridge.buyAdFree();
    if (res.ok) { GPBridge.trackGoal("NO_ADS_BUY"); toast(T("toast.adfree_done")); refreshAdFreeUI(); renderHub(); }
    else if (!res.cancelled) toast(T("toast.purchase_cancelled"));
  }
  function syncSlotOptions() {
    const ad = $("#slot-ad");
    const list = $("#product-list");
    const adfree = $("#slot-adfree");
    const showAds = GPBridge.hasAds();
    const canRewarded = GPBridge.canRewarded();
    const canPay = GPBridge.canPayments();
    if (ad) ad.hidden = !canRewarded;
    if (list) list.hidden = !canPay;
    if (adfree) adfree.hidden = !(canPay && showAds);
    const none = (ad && ad.hidden) && (list && list.hidden) && (adfree && adfree.hidden);
    const status = $("#slot-status");
    if (status && none) status.textContent = T("slot.none");
  }

  function refreshAdFreeUI() {
    const on = Progress.isAdFree();
    const showAds = GPBridge.hasAds();
    const canPay = GPBridge.canPayments();
    const b = $("#btn-adfree");
    if (b) b.hidden = on || !showAds || !canPay;
    const s = $("#slot-adfree");
    if (s) {
      s.hidden = !(canPay && showAds);
      s.disabled = on;
      s.classList.toggle("is-done", on);
      const sub = s.querySelector("small");
      if (sub) sub.textContent = on ? T("slot.adfree_done") : T("slot.adfree_sub");
    }
  }

  // ---------- действия ----------
  // Атомарная рандомизация: собираем НОВЫЙ стейт целиком (не мутируя текущий),
  // рисуем и проверяем результат. При сбое рендера — откат на прежнее состояние
  // и прежний кадр, персонаж не остаётся в частично изменённом виде.
  async function randomize() {
    const cfg = current.config;
    const next = {};
    for (const part of cfg.parts) {
      // допустимые комбинации: только предметы с реальными слоями
      // (item без layers в конфигах 2459446/29989 ничего не рисует)
      let items = (part.items || []).filter((it) => it && it.itmId != null && it.layers && Object.keys(it.layers).length);
      if (!items.length) items = part.items || []; // все «пустые» — берём как есть, конфиг так устроен
      const colors = part.colors || [];
      const canRemove = part.transform && part.transform.isRmv;
      // removable-часть может быть убрана; у части без предметов нет выбора
      if ((!items.length && !canRemove) || (canRemove && Math.random() < 0.15)) {
        next[String(part.pId)] = { itmId: null, cId: null };
        continue;
      }
      const item = items[Math.floor(Math.random() * items.length)];
      // cId: из списка цветов части; если список пуст — null, collectLayers
      // возьмёт первый цвет слоя (fallback в конфиге)
      const cId = colors.length ? colors[Math.floor(Math.random() * colors.length)].cId : null;
      next[String(part.pId)] = { itmId: item.itmId, cId };
    }
    const prev = current.state;
    current.state = next;
    renderPartTabs(cfg);
    selectPart(String(current.activePart));
    // до 2 попыток на случай транзиентного сбоя сети; затем — честный откат
    let res = "error";
    for (let i = 0; i < 2 && res !== true; i++) res = await render();
    if (res !== true) {
      // откат: прежнее состояние + прежний кадр, тост об ошибке (не молчим)
      current.state = prev;
      renderPartTabs(cfg);
      selectPart(String(current.activePart));
      await render();
      toast(T("toast.load_error"));
    }
  }
  function reset() {
    initState(current.config);
    renderPartTabs(current.config);
    selectPart(String(current.activePart));
    render();
  }
  let exporting = false; // защита от повторных нажатий во время экспорта
  async function downloadPng() {
    if (exporting) return false; // второе нажатие, пока идёт экспорт — игнорируем
    exporting = true;
    try {
      // Экспорт ×2 → PNG 1200x1200 (спрайты авторятся 1:1 с сценой 600,
      // ×3 растягивал lossy-VP8 до видимых блоков).
      const EXPORT_SCALE = 2;
      // render() крутим до фактической отрисовки (кадр мог перехватить более
      // новый render от клика по свотчу) — иначе снимется не тот кадр.
      let res = false;
      while (res === false) res = await render(EXPORT_SCALE);
      // слой не загрузился — не экспортируем пустоту, канвас не трогали
      if (res !== true) { toast(T("toast.load_error")); return false; }

      // toBlob оборачиваем в промис: ждём колбэк; синхронный бросок
      // (SecurityError и т.п.) и пустой Blob превращаем в отказ, а не в молчание
      const blob = await new Promise((resolve) => {
        try { stage.toBlob(resolve, "image/png"); }
        catch (e) { console.warn("[png] toBlob:", e); resolve(null); }
      });

      // снимок сделан — сразу возвращаем канвас в размер UI, не дожидаясь
      // скачивания: восстановление не зависит от успеха загрузки файла
      render(1);

      if (!blob) { toast(T("toast.load_error")); return false; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "character.png";
      a.style.display = "none";
      document.body.appendChild(a); // часть браузеров не скачивает <a> вне DOM
      a.click();
      a.remove();
      // НЕ отзываем сразу: мгновенный revokeObjectURL обрывает загрузку
      // в Firefox/Safari — откладываем, браузер успевает забрать Blob.
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      GPBridge.trackGoal("PNG_DOWNLOAD");
      return true;
    } finally {
      exporting = false;
    }
  }

  function trackMakerExit() {
    if (!makerStartedAt || !current.makerId) return;
    GPBridge.trackTime(current.makerId, (Date.now() - makerStartedAt) / 1000);
    makerStartedAt = 0;
  }

  async function exitToHub() {
    trackMakerExit();
    GPBridge.gameplayStop();
    GPBridge.showInterstitial(); // граница сессии — fullscreen только здесь
    await coverTiles();
    showHub();
    await revealTiles();
  }
  window.addEventListener("pagehide", trackMakerExit);

  // ===================== wire up =====================
  $("#btn-back").addEventListener("click", () => {
    openConfirm({
      title: T("confirm.exit_title"),
      actions: [
        { label: T("confirm.save"), kind: "btn--primary", icon: "save", onClick: () => doSave().then(exitToHub) },
        { label: T("confirm.download"), icon: "download", onClick: async () => { await downloadPng(); exitToHub(); } }, // сначала дождаться скачивания, затем выход
        { label: T("confirm.exit"), onClick: exitToHub },
      ],
    });
  });
  $("#btn-save-char").addEventListener("click", saveCharacter);
  $("#btn-png").addEventListener("click", downloadPng);
  $("#btn-random").addEventListener("click", () => {
    openConfirm({
      title: T("confirm.sure"), msg: T("confirm.random_msg"),
      actions: [
        { label: T("confirm.save"), kind: "btn--primary", icon: "save", onClick: () => doSave() },
        { label: T("confirm.download"), icon: "download", onClick: () => downloadPng() },
        { label: T("confirm.random"), icon: "random", onClick: randomize },
        { label: T("confirm.cancel") },
      ],
    });
  });
  $("#btn-reset").addEventListener("click", () => {
    openConfirm({
      title: T("confirm.sure"), msg: T("confirm.reset_msg"),
      actions: [
        { label: T("confirm.save"), kind: "btn--primary", icon: "save", onClick: () => doSave() },
        { label: T("confirm.download"), icon: "download", onClick: () => downloadPng() },
        { label: T("confirm.reset"), icon: "reset", onClick: reset },
        { label: T("confirm.cancel") },
      ],
    });
  });
  $("#slot-ad").addEventListener("click", () => {
    GPBridge.showRewarded(() => { GPBridge.trackGoal("REWARD_OK"); Progress.addSlots(1); sfx("reward"); toast(T("toast.slot_added")); closeSlotModal(); doSave(); }, (reason) => toast(T(reason === "not_watched" ? "toast.ad_not_watched" : "toast.ad_unavailable")));
  });
  $("#btn-adfree").addEventListener("click", buyAdFree);
  $("#slot-adfree").addEventListener("click", buyAdFree);
  const soundBtn = $("#btn-sound");
  if (soundBtn) soundBtn.addEventListener("click", () => { if (window.AudioFX) AudioFX.toggle(); });
  for (const el of document.querySelectorAll("#slot-modal [data-close]")) el.addEventListener("click", closeSlotModal);
  for (const el of document.querySelectorAll("#confirm-modal [data-confirm-close]")) el.addEventListener("click", closeConfirm);

  // ===================== boot =====================
  (async function boot() {
    buildCatLoader();
    showLoader();
    if (window.AudioFX) AudioFX.init();
    await GPBridge.ready; // SDK + облако + preloader
    // язык: интерфейс всегда русский (требование площадки)
    if (window.I18n) {
      const lang = (GPBridge.online && GPBridge.getLanguage) ? GPBridge.getLanguage() : "ru";
      I18n.setLang(lang);
      GPBridge.onLanguageChange((l) => {
        I18n.setLang(typeof l === "string" ? l : (l && l.lang) || GPBridge.getLanguage());
        renderHub();
        refreshAdFreeUI();
        if (window.AudioFX) AudioFX.sync();
        if (current.makerId) $(".topbar__title").textContent = T("topbar.title");
      });
    }
    renderHub();
    refreshAdFreeUI();
    await preloadPreviews();
    showHub();
    hideLoader();
    GPBridge.trackView("/hub");
    GPBridge.gameReady();
  })();
})();
