#!/usr/bin/env python3
"""Проверка целостности рендера/превью (первопричина «белого квадрата»).

Запуск: сначала python3 tools/serve.py (порт 8123), затем:
    python3 tools/render_integrity_test.py

Что проверяет:
  C — нормальный рендер и сохранение персонажа (превью непустое);
  A — при сбое загрузки спрайтов канвас НЕ очищается, сохранение
      отклоняется (тост), в кэш превью ничего не пишется;
  A2 — после восстановления сети рендер снова работает (imgCache не отравлен);
  B — ленивый renderThumb при сбое не кэширует пустое превью;
  B2 — после восстановления превью дорисовывается и кэшируется.
Требует playwright + запущенный tools/serve.py.
"""
import json
from playwright.sync_api import sync_playwright

SPRITE = "chars2.s3.cloud.ru"
OUT = {}

def stage_alpha(page):
    return page.evaluate("""() => {
        const g = stage.getContext('2d');
        const d = g.getImageData(0,0,600,600).data;
        let n=0; for (let i=3;i<d.length;i+=4) if (d[i]) n++;
        return n;
    }""")

def stage_sum(page):
    # «отпечаток» кадра: изменился ли он после рендера
    return page.evaluate("""() => {
        const d = stage.getContext('2d').getImageData(0,0,600,600).data;
        let s=0; for (let i=0;i<d.length;i+=997) s=(s+d[i])>>>0; return s;
    }""")

def thumbs(page):
    return page.evaluate("() => localStorage.getItem('cc_thumbnails_v1') || ''")

def char_ids(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('cc_characters_v1')||'[]').map(c=>c.id)")

with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    page = b.new_page()
    errs = []
    page.on("console", lambda m: errs.append(m.text)
            if m.type == "error" and "Failed to load resource" not in m.text else None)

    page.goto("http://localhost:8123/", wait_until="networkidle")
    page.wait_for_selector(".maker-card", timeout=15000)

    # --- C: нормальный рендер + сохранение 475029 (индекс 4) ---
    page.locator(".maker-card").nth(4).click()
    page.wait_for_selector("#part-tabs .part-tab", timeout=15000)
    page.wait_for_timeout(4500)
    # ищем вкладку с палитрой (нужно >=2 свотчей для смены цвета)
    tabs = page.locator("#part-tabs .part-tab")
    sw_tab = -1
    for i in range(tabs.count()):
        tabs.nth(i).click()
        page.wait_for_timeout(300)
        if page.locator(".color-swatch").count() >= 2:
            sw_tab = i
            break
    assert sw_tab >= 0, "нет вкладки с палитрой"
    OUT["C_вкладка_с_палитрой"] = sw_tab
    page.wait_for_timeout(2000)
    OUT["C_рендер_непрозрачных_px"] = stage_alpha(page)
    page.click("#btn-save-char")
    page.wait_for_timeout(1500)
    ids = char_ids(page)
    OUT["C_персонаж_сохранён"] = len(ids) == 1
    OUT["C_кэш_превью_непустой"] = len(thumbs(page)) > 2500

    # --- A: блок спрайтов -> канвас не очищается, сохранение не пишет пустое превью ---
    page.route(f"**/{SPRITE}/475029/**", lambda r: r.abort())
    page.locator(".color-swatch").nth(1).click()
    page.wait_for_timeout(2500)  # 2 попытки loadImage + запас
    OUT["A_канвас_цел_при_сбое_спрайтов_px"] = stage_alpha(page)
    thumbs_before = thumbs(page)
    ids_before = ids
    page.click("#btn-save-char")
    page.wait_for_timeout(1400)  # 2 попытки загрузки + тост живёт 1.6с
    toast_shown = page.evaluate("() => { const t=document.getElementById('toast'); return !t.hidden && t.textContent.length>0; }")
    page.wait_for_timeout(1600)
    OUT["A_сохранение_при_сбое_отклонено"] = char_ids(page) == ids_before
    OUT["A_кэш_превью_не_изменён"] = thumbs(page) == thumbs_before
    OUT["A_показан_тост_ошибки"] = toast_shown

    # --- A2: рекавери — снимаем блок, меняем цвет, кадр обязан обновиться ---
    page.unroute(f"**/{SPRITE}/475029/**")
    sum_before = stage_sum(page)
    page.locator(".color-swatch").nth(2).click()
    page.wait_for_timeout(3000)
    sum_after = stage_sum(page)
    OUT["A2_рекавери_кадр_обновился"] = sum_before != sum_after and stage_alpha(page) > 10000

    # --- B: ленивый renderThumb при сбое не кэширует пустое превью ---
    page.evaluate("() => localStorage.removeItem('cc_thumbnails_v1')")
    page.route(f"**/{SPRITE}/**", lambda r: r.abort())
    page.click("#btn-back")
    page.wait_for_timeout(400)
    btns = page.locator("#confirm-actions button")
    btns.nth(btns.count() - 1).click()  # «Выйти» без сохранения
    page.wait_for_selector("#view-hub:not([hidden])", timeout=10000)
    page.wait_for_timeout(3000)  # observer пытается рисовать при сбое
    cache_now = thumbs(page)
    cid = ids[0]
    OUT["B_при_сбое_записи_для_персонажа_нет"] = cid not in cache_now

    # --- B2: снимаем блок -> превью дорисовывается и кэшируется ---
    page.unroute(f"**/{SPRITE}/**")
    page.unroute(f"**/{SPRITE}/475029/**")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("#saved-grid .saved-card", timeout=15000)
    page.wait_for_timeout(5000)
    OUT["B2_после_рекавери_превью_закэшировано"] = cid in thumbs(page) and len(thumbs(page)) > 2500

    OUT["консольные_ошибки"] = errs[:6]
    print(json.dumps(OUT, ensure_ascii=False, indent=1))
    b.close()
