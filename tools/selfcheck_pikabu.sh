#!/bin/bash
# Один прогон для pikabu-сборки: синтаксис + отсутствие GamePush-артефактов + smoke-тест моста.
set -e
cd "$(dirname "$0")/.."
for f in js/*.js; do node --check "$f"; done

# GamePush полностью удалён, sticky-баннера нет
! grep -R -E 'gamepush|GamePush|GP_CONFIG|onGPInit|publicToken|projectId' index.html js css
! grep -R -E 'has-sticky|banner-h|hookSdk' index.html js css

# подключение SDK Пикабу Игры
grep -q 'https://games.pikabu.ru/sdk/sdk.js' index.html
grep -q 'onload="initSDK()"' index.html
grep -q 'js/pikabu.js' index.html
grep -q '<title>Конструктор персонажей</title>' index.html
grep -q '<html lang="ru">' index.html

# ключевые константы моста
grep -q 'INTERSTITIAL_COOLDOWN_MS = 120000' js/pikabu.js
grep -q 'gameStarted()' js/pikabu.js
grep -q 'storageSaveError' js/pikabu.js
grep -q 'FLUSH_MAX = 100' js/pikabu.js
grep -q 'var lang = "ru"' js/i18n.js

# игра не ломается без SDK (офлайн-режим, реклама и покупки скрыты)
node -e '
global.window = global;
global.location = { hostname: "example.com", protocol: "https:" };
require("./js/pikabu.js");
(async () => {
  const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } };
  GPBridge.init();
  await GPBridge.ready;
  assert(GPBridge.online === false, "offline without PkbSDK");
  assert(GPBridge.getLanguage() === "ru", "language ru");
  assert(GPBridge.hasAds() === false, "ads hidden offline");
  assert(GPBridge.canRewarded() === false, "rewarded hidden offline");
  assert(GPBridge.canPayments() === false, "payments hidden offline");
  let reason = null;
  GPBridge.showRewarded(() => { process.exit(1); }, (r) => { reason = r; });
  await new Promise((r) => setTimeout(r, 20));
  assert(reason === "not_supported", "rewarded fail reason");
  GPBridge.trackView("/hub"); GPBridge.trackGoal("X"); GPBridge.trackTime("1", 1);
  GPBridge.gameReady(); GPBridge.gameplayStart(); GPBridge.gameplayStop();
  GPBridge.showInterstitial(); // не должен бросить без SDK
  console.log("pikabu smoke OK");
  process.exit(0);
})();
'
node tools/pikabu_mock_test.js
echo "selfcheck_pikabu OK"
