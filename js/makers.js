// makers.js — реестр мейкеров, загрузка конфигов/спрайтов (локально или со S3).
(function () {
  "use strict";

  // Порядок = порядок в сетке. Первые 5 бесплатны (см. progress.js).
  const MAKERS = ["12678", "1382748", "1464051", "1469878", "475029", "2459446", "249262", "2524559", "2622997", "2795963", "2925548", "29281", "29989", "3595", "2279033", "625876"];

  // Откуда тянуть спрайты/превью. remote — публичный S3 (WebP), local — assets/ (PNG, для отладки).
  const ASSET = {
    mode: "remote",
    localBase: "assets",
    remoteBase: "https://chars2.s3.cloud.ru",
  };
  const DATA_BASE = "data"; // конфиги-манифесты локально (мелкие, в ZIP)

  // Путь ассета может содержать «?», «#», пробелы (папка «1308510_點 (?» у
  // мейкера 1382748): без кодирования «?» браузер считает началом query-строки,
  // S3 получает обрезанный ключ и отдаёт 404 → рендер падал целиком.
  function encodePath(p) {
    return String(p).split("/").map(encodeURIComponent).join("/");
  }

  const imgCache = new Map();
  const cfgCache = new Map();

  // единый путь к ассету: remote → .webp по тому же ключу, local → .png
  function assetUrl(makerId, local) {
    const rel = encodePath(String(local).replace(/\.png$/i, ".webp"));
    if (ASSET.mode === "remote") {
      return `${ASSET.remoteBase}/${encodeURIComponent(makerId)}/${rel}`;
    }
    return `${ASSET.localBase}/${encodePath(makerId)}/${rel}`;
  }

  function loadImage(url, anonymous) {
    const key = (anonymous ? "cors:" : "plain:") + url;
    if (imgCache.has(key)) return imgCache.get(key);
    // decode() вместо resolve в onload: файл загружен, но ещё не декодирован —
    // drawImage()/toDataURL() отдавал белый квадрат. Плюс: одна повторная
    // попытка при временном сбое сети, а при окончательной ошибке промис
    // удаляется из кэша — иначе отклонённый промис навсегда отравлял бы
    // все следующие рендеры (слой молча пропускался → пустое превью).
    const p = new Promise((resolve, reject) => {
      const im = new Image();
      // для canvas нужен anonymous, для превью в <img> он мешает: CDN кэширует ответ без CORS
      if (anonymous) im.crossOrigin = "anonymous";
      let attempt = 0, settled = false;
      const ok = (img) => { if (!settled) { settled = true; resolve(img); } };
      const fail = (why) => {
        if (settled) return;
        if (++attempt < 2) { setTimeout(tryLoad, 400); return; } // один повтор
        settled = true;
        imgCache.delete(key); // следующий вызов начнёт загрузку заново
        reject(new Error(`img ${why}: ${url}`));
      };
      function tryLoad() {
        im.onload = () => {
          if (!im.naturalWidth || !im.naturalHeight) return fail("пустой размер");
          if (typeof im.decode !== "function") return ok(im); // fallback без decode()
          im.decode().then(
            () => ok(im),
            // decode() отклоняет и битые файлы: если onload уже успел — картинка валидна
            () => (im.complete && im.naturalWidth ? ok(im) : fail("decode"))
          );
        };
        im.onerror = () => fail("network");
        im.src = url; // повторная установка src перезапускает загрузку
      }
      tryLoad();
    });
    imgCache.set(key, p);
    return p;
  }

  async function loadConfig(makerId) {
    if (cfgCache.has(makerId)) return cfgCache.get(makerId);
    const res = await fetch(`${DATA_BASE}/${makerId}/config.json`);
    if (!res.ok) throw new Error(`config ${makerId}: HTTP ${res.status}`);
    const cfg = await res.json();
    cfgCache.set(makerId, cfg);
    return cfg;
  }

  window.MakerLib = {
    list: () => MAKERS.slice(),
    meta: (id) => ({ id }), // названия убраны
    loadConfig,
    loadImage,
    spriteUrl: assetUrl,
    previewUrl: (id) => assetUrl(id, "preview.png"),
    partThumbUrl: (id, rel) => assetUrl(id, rel),
    assetBase: ASSET,
  };
})();
