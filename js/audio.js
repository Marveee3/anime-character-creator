// audio.js — фоновая музыка (файлы) + UI-звуки (WebAudio синтез). Один переключатель.
(function () {
  "use strict";

  var TRACKS = [
    "assets/audio/bgm.opus",
    "assets/audio/bgm.ogg",
    "assets/audio/bgm.mp3"
  ];
  var MUSIC_VOLUME = 0.35;
  var FADE_MS = 400;
  var UI_SOUNDS_ENABLED = true; // кодовый флаг для UI-звуков (переключатель пользователя один)

  var userMuted = false;      // выбор пользователя (хранится в прогрессе)
  var platformMuted = false;  // SDK/платформа запретила звук
  var adMuted = false;        // реклама/пауза сейчас активна
  var focusMuted = false;     // окно игры не в фокусе (переключились на другое окно)
  var unlocked = false;
  var audioCtx = null;
  var masterGain = null;
  var music = null;
  var trackIndex = 0;
  var fadeRaf = null;
  var fadeToken = 0;

  function hasAudio() { return typeof Audio !== "undefined"; }

  function pickTrack() {
    // выбираем первый существующий/поддерживаемый из списка по кругу
    // список может содержать и mp3 и ogg одного трека; пробуем по порядку
    return TRACKS.length ? TRACKS[trackIndex % TRACKS.length] : null;
  }

  function makeMusic() {
    if (!hasAudio() || !TRACKS.length) return null;
    var a = new Audio();
    a.preload = "auto";
    a.loop = TRACKS.length === 1; // плейлист зацикливаем вручную
    a.volume = 0;
    a.addEventListener("ended", function () {
      if (TRACKS.length <= 1) return;
      trackIndex = (trackIndex + 1) % TRACKS.length;
      playCurrentTrack(true);
    });
    a.addEventListener("error", function () {
      // файла нет/не загрузился — молчим, без ошибок в UI
      // пробуем следующий трек в списке (если есть)
      if (TRACKS.length > 1) {
        var start = trackIndex;
        trackIndex = (trackIndex + 1) % TRACKS.length;
        if (trackIndex !== start) playCurrentTrack(true);
      }
    });
    return a;
  }

  function playCurrentTrack(fromStart) {
    if (!music) return;
    var src = pickTrack();
    if (!src) return;
    if (music.getAttribute("src") !== src) music.setAttribute("src", src);
    if (fromStart) {
      try { music.currentTime = 0; } catch (e) {}
    }
    var p = music.play();
    if (p && typeof p.catch === "function") p.catch(function () { /* autoplay/file missing — молчим */ });
  }

  function stopMusicPlayback() {
    if (!music) return;
    try { music.pause(); } catch (e) {}
  }

  function shouldPlay() {
    return unlocked && !userMuted && !platformMuted && !adMuted && !focusMuted;
  }

  function clearFade() {
    if (fadeRaf) cancelAnimationFrame(fadeRaf);
    fadeRaf = null;
    fadeToken++;
  }

  function fadeTo(target, ms, done) {
    if (!music) { if (done) done(); return; }
    clearFade();
    var token = fadeToken;
    var start = music.volume;
    var t0 = performance.now();
    var dur = Math.max(0, ms || 0);
    if (dur === 0) { music.volume = target; if (done) done(); return; }
    function step(t) {
      if (token !== fadeToken) return;
      var k = Math.min(1, (t - t0) / dur);
      music.volume = start + (target - start) * k;
      if (k < 1) { fadeRaf = requestAnimationFrame(step); }
      else { fadeRaf = null; if (done) done(); }
    }
    fadeRaf = requestAnimationFrame(step);
  }

  function syncMusic() {
    if (!music) return;
    if (shouldPlay()) {
      if (music.paused) playCurrentTrack(false);
      fadeTo(MUSIC_VOLUME, FADE_MS);
    } else {
      // пауза/выключение — плавно вниз, затем пауза (позиция сохраняется)
      fadeTo(0, FADE_MS, function () {
        if (!shouldPlay()) stopMusicPlayback();
      });
    }
  }

  function ensureCtx() {
    if (audioCtx) return audioCtx;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.5;
    masterGain.connect(audioCtx.destination);
    return audioCtx;
  }

  function resumeCtx() {
    if (audioCtx && audioCtx.state === "suspended") {
      try { audioCtx.resume().catch(function () {}); } catch (e) {}
    }
  }

  function beep(opts) {
    if (!UI_SOUNDS_ENABLED || !shouldPlay()) return;
    var ctx = ensureCtx();
    if (!ctx) return;
    resumeCtx();
    var now = ctx.currentTime;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = opts.type || "sine";
    o.frequency.setValueAtTime(opts.freq || 440, now);
    if (opts.freq2) o.frequency.exponentialRampToValueAtTime(opts.freq2, now + (opts.dur || 0.08));
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(opts.gain || 0.06, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (opts.dur || 0.08));
    o.connect(g); g.connect(masterGain);
    o.start(now);
    o.stop(now + (opts.dur || 0.08) + 0.02);
  }

  function playSfx(name) {
    if (!UI_SOUNDS_ENABLED) return;
    if (name === "click") beep({ freq: 520, freq2: 320, dur: 0.06, gain: 0.05, type: "triangle" });
    else if (name === "save") { beep({ freq: 440, freq2: 880, dur: 0.1, gain: 0.05, type: "sine" }); }
    else if (name === "open") { beep({ freq: 330, freq2: 660, dur: 0.09, gain: 0.045, type: "sine" }); }
    else if (name === "reward") { beep({ freq: 660, freq2: 1320, dur: 0.14, gain: 0.055, type: "triangle" }); }
  }

  function updateButton() {
    var btn = document.getElementById("btn-sound");
    if (!btn) return;
    var on = !userMuted && !platformMuted;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    var label = (window.I18n ? I18n.t(on ? "topbar.sound.on" : "topbar.sound.off") : (on ? "Mute" : "Unmute"));
    btn.setAttribute("aria-label", label);
    btn.title = label;
    var use = btn.querySelector("use");
    if (use) use.setAttribute("href", on ? "#ic-volume" : "#ic-volume-mute");
  }

  function applyUserMuted(v) {
    userMuted = !!v;
    if (window.Progress && Progress.setSoundEnabled) Progress.setSoundEnabled(!userMuted);
    updateButton();
    syncMusic();
  }

  function toggleUser() {
    // если платформа заблокировала звук — не включаем
    if (platformMuted && userMuted) { updateButton(); return; }
    applyUserMuted(!userMuted);
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    ensureCtx();
    resumeCtx();
    if (!music) music = makeMusic();
    syncMusic();
  }

  function bindUnlock() {
    var handler = function () {
      unlock();
      document.removeEventListener("pointerdown", handler, true);
      document.removeEventListener("keydown", handler, true);
      document.removeEventListener("touchend", handler, true);
    };
    document.addEventListener("pointerdown", handler, true);
    document.addEventListener("keydown", handler, true);
    document.addEventListener("touchend", handler, true);
  }

  function init() {
    // применяем сохранённое предпочтение пользователя до первого звука
    if (window.Progress && Progress.isSoundEnabled) userMuted = !Progress.isSoundEnabled();
    else userMuted = false;
    updateButton();
    bindUnlock();
    // доп. страховка: видимость вкладки
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { adMuted = true; syncMusic(); }
      else { // не снимаем adMuted, если это реальная пауза рекламы/SDK — GPBridge управляет
        if (!(window.GPBridge && GPBridge._adShowing)) { adMuted = false; syncMusic(); }
      }
    });
    // окно потеряло фокус (видимая вкладка, но игрок переключился на другое окно) —
    // visibilitychange этого не ловит. Пауза с фейдом, позиция трека сохраняется,
    // по возврату фокуса музыка продолжается с того же места.
    window.addEventListener("blur", function () { focusMuted = true; syncMusic(); });
    window.addEventListener("focus", function () {
      focusMuted = false;
      if (!(window.GPBridge && GPBridge._adShowing)) syncMusic();
    });
  }

  window.AudioFX = {
    init: init,
    toggle: toggleUser,
    play: playSfx,
    sync: function () { updateButton(); syncMusic(); },
    setAdMuted: function (v) { adMuted = !!v; syncMusic(); },
    isUserMuted: function () { return userMuted; },
  };
})();
