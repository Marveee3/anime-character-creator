// characters.js — хранилище персонажей (localStorage + облако Пикабу Игры).
(function () {
  "use strict";

  const KEY = "cc_characters_v1";
  const LS = window.localStorage;

  function readAll() {
    try { return JSON.parse(LS.getItem(KEY)) || []; }
    catch (e) { return []; }
  }

  function writeAll(list) {
    try { LS.setItem(KEY, JSON.stringify(list)); }
    catch (e) { console.warn("[characters] localStorage write failed:", e); }
    // превью в облако не попадает — GPBridge сам режет payload до appearance
    if (window.GPBridge && window.GPBridge.saveCharacters) {
      window.GPBridge.saveCharacters(list);
    }
  }

  window.CharacterStore = {
    list: readAll,
    get(id) { return readAll().find((c) => c.id === id) || null; },
    upsert(character) {
      const list = readAll();
      const i = list.findIndex((c) => c.id === character.id);
      if (i >= 0) list[i] = character; else list.push(character);
      writeAll(list);
      return character;
    },
    remove(id) {
      writeAll(readAll().filter((c) => c.id !== id));
    },
    // сохранить/обновить персонажа. id задан -> обновить (продолжение редактирования).
    save(makerId, appearance, thumbnail, name, id) {
      const charId = id || ("chr_" + Date.now().toString(36));
      const now = Date.now();
      const existing = id ? window.CharacterStore.get(id) : null;
      const character = {
        id: charId,
        makerId,
        name: name || (existing && existing.name) || "",
        appearance: JSON.parse(JSON.stringify(appearance)),
        thumbnail: thumbnail || (existing && existing.thumbnail) || null,
        createdAt: (existing && existing.createdAt) || now,
        updatedAt: now,
      };
      return window.CharacterStore.upsert(character);
    },
  };
})();
