// i18n.js — RU/EN словарь и применение к DOM. Без внешних зависимостей.
(function () {
  "use strict";

  var DICT = {
    ru: {
      "title": "Конструктор персонажей",
      "topbar.title": "Конструктор персонажей",
      "topbar.back": "Назад",
      "topbar.sound.on": "Выключить звук",
      "topbar.sound.off": "Включить звук",
      "topbar.adfree": "Отключить рекламу",
      "hub.new": "Новый персонаж",
      "hub.artists": "Художники",
      "hub.saved": "Сохранённые",
      "hub.open": "Открыть",
      "hub.delete": "Удалить",
      "creator.save": "Сохранить",
      "creator.download": "Скачать",
      "creator.random": "Случайно",
      "creator.reset": "Сброс",
      "modal.close": "Закрыть",
      "slot.title": "Нет свободных слотов",
      "slot.status": "Сохранено {used} из {total}",
      "slot.watch_ad": "Смотреть рекламу",
      "slot.watch_ad_sub": "Получить +1 слот",
      "slot.buy": "купить",
      "slot.slots_n": "+{n} слотов",
      "slot.adfree": "Отключить рекламу",
      "slot.adfree_sub": "навсегда",
      "slot.adfree_done": "уже отключена",
      "slot.none": "Свободных слотов нет. Удалите сохранённого персонажа, чтобы освободить место.",
      "toast.loading_ad": "Смотрите рекламу…",
      "toast.maker_unlocked": "Мейкер открыт",
      "toast.ad_unavailable": "Реклама временно недоступна",
      "toast.ad_not_watched": "Реклама не досмотрена — награда не выдана",
      "toast.deleted": "Удалено",
      "toast.load_error": "Не удалось загрузить конфиг мейкера",
      "toast.saved": "Сохранено",
      "toast.slots_added": "+{n} слотов",
      "toast.slot_added": "+1 слот",
      "toast.purchase_cancelled": "Покупка отменена",
      "toast.adfree_already": "Реклама уже отключена",
      "toast.adfree_done": "Реклама отключена",
      "confirm.exit_title": "Вы точно хотите выйти?",
      "confirm.save": "Сохранить",
      "confirm.download": "Скачать",
      "confirm.exit": "Выйти",
      "confirm.sure": "Вы уверены?",
      "confirm.random_msg": "Случайный персонаж заменит текущий.",
      "confirm.random": "Случайно",
      "confirm.cancel": "Отмена",
      "confirm.reset_msg": "Сбросить персонажа до дефолта?",
      "confirm.reset": "Сбросить"
    },
    en: {
      "title": "Character Creator",
      "topbar.title": "Character Creator",
      "topbar.back": "Back",
      "topbar.sound.on": "Mute sound",
      "topbar.sound.off": "Unmute sound",
      "topbar.adfree": "Disable ads",
      "hub.new": "New character",
      "hub.artists": "Artists",
      "hub.saved": "Saved",
      "hub.open": "Open",
      "hub.delete": "Delete",
      "creator.save": "Save",
      "creator.download": "Download",
      "creator.random": "Random",
      "creator.reset": "Reset",
      "modal.close": "Close",
      "slot.title": "No free slots",
      "slot.status": "Saved {used} of {total}",
      "slot.watch_ad": "Watch ad",
      "slot.watch_ad_sub": "Get +1 slot",
      "slot.buy": "buy",
      "slot.slots_n": "+{n} slots",
      "slot.adfree": "Disable ads",
      "slot.adfree_sub": "forever",
      "slot.adfree_done": "already disabled",
      "slot.none": "No free slots. Delete a saved character to free up space.",
      "toast.loading_ad": "Watching ad…",
      "toast.maker_unlocked": "Maker unlocked",
      "toast.ad_unavailable": "Ad is temporarily unavailable",
      "toast.ad_not_watched": "Ad not watched — no reward",
      "toast.deleted": "Deleted",
      "toast.load_error": "Failed to load maker config",
      "toast.saved": "Saved",
      "toast.slots_added": "+{n} slots",
      "toast.slot_added": "+1 slot",
      "toast.purchase_cancelled": "Purchase cancelled",
      "toast.adfree_already": "Ads are already disabled",
      "toast.adfree_done": "Ads disabled",
      "confirm.exit_title": "Are you sure you want to exit?",
      "confirm.save": "Save",
      "confirm.download": "Download",
      "confirm.exit": "Exit",
      "confirm.sure": "Are you sure?",
      "confirm.random_msg": "A random character will replace the current one.",
      "confirm.random": "Random",
      "confirm.cancel": "Cancel",
      "confirm.reset_msg": "Reset the character to default?",
      "confirm.reset": "Reset"
    }
  };

  var lang = "ru"; // по умолчанию всегда русский (требование площадки)

  function norm(code) {
    code = String(code || "").toLowerCase().slice(0, 2);
    return code === "ru" ? "ru" : "en";
  }

  function t(key, params) {
    var dict = DICT[lang] || DICT.en;
    var str = dict[key];
    if (str == null) str = (DICT.en[key] != null ? DICT.en[key] : key);
    if (params) {
      for (var k in params) str = str.replace("{" + k + "}", String(params[k]));
    }
    return str;
  }

  function apply(root) {
    root = root || document;
    var nodes = root.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = t(nodes[i].getAttribute("data-i18n"));
    nodes = root.querySelectorAll("[data-i18n-attr]");
    for (i = 0; i < nodes.length; i++) {
      var spec = nodes[i].getAttribute("data-i18n-attr").split(";");
      for (var j = 0; j < spec.length; j++) {
        var pair = spec[j].split(":");
        if (pair.length === 2) nodes[i].setAttribute(pair[0].trim(), t(pair[1].trim()));
      }
    }
    document.documentElement.lang = lang;
    document.title = t("title");
  }

  function setLang(code) {
    lang = norm(code);
    apply();
    return lang;
  }

  window.I18n = { t: t, setLang: setLang, apply: apply, getLang: function () { return lang; } };
})();
