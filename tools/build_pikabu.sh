#!/bin/bash
# Сборка для Пикабу Игры: index.html в корне архива, спрайты остаются на S3.
# Выход в dist/, НЕ build/ — build/ это клон репозитория GitHub Pages (anime-character-creator).
set -e
cd "$(dirname "$0")/.."
rm -rf dist pikabu.zip
mkdir -p dist
cp index.html dist/
cp -r css js data assets dist/
(cd dist && zip -q -r ../pikabu.zip .)
echo "Готово: pikabu.zip ($(du -h pikabu.zip | cut -f1))"
ls -lh pikabu.zip | awk '{print "Размер:", $5}'
