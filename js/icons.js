// icons.js — хелпер для SVG-иконок из спрайта (<symbol> в index.html). Без эмодзи.
(function () {
  "use strict";
  // Возвращает SVG-разметку по имени иконки. cls — доп. класс для размера/цвета.
  function iconSvg(name, cls) {
    return '<svg class="icon ' + (cls || '') + '" aria-hidden="true" focusable="false"><use href="#ic-' + name + '"></use></svg>';
  }
  window.IconSvg = iconSvg;
})();
