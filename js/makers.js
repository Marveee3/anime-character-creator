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

  const imgCache = new Map();
  const cfgCache = new Map();

  // единый путь к ассету: remote → .webp по тому же ключу, local → .png
  function assetUrl(makerId, local) {
    if (ASSET.mode === "remote") {
      return `${ASSET.remoteBase}/${makerId}/${String(local).replace(/\.png$/i, ".webp")}`;
    }
    return `${ASSET.localBase}/${makerId}/${local}`;
  }

  function loadImage(url, anonymous) {
    const key = (anonymous ? "cors:" : "plain:") + url;
    if (imgCache.has(key)) return imgCache.get(key);
    // decode() вместо resolve в onload: файл загружен, но ещё не декодирован —
    // drawImage()/toDataURL() отдавал белый квадрат. Reject уходит в .catch()
    // рендера → слой пропускается, а не рисуется пустым.
    const p = new Promise((resolve, reject) => {
      const im = new Image();
      // для canvas нужен anonymous, для превью в <img> он мешает: CDN кэширует ответ без CORS
      if (anonymous) im.crossOrigin = "anonymous";
      im.onload = () => resolve(im); // fallback, если decode() не поддерживается
      im.onerror = () => reject(new Error("img load failed: " + url));
      im.src = url;
      if (typeof im.decode === "function") {
        im.decode().then(
          () => resolve(im),
          // decode() отклоняет и битые файлы: если onload уже успел — картинка валидна
          () => (im.complete && im.naturalWidth ? resolve(im) : reject(new Error("img decode failed: " + url)))
        );
      }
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
