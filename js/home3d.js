/* Bushby Smart Homes home page: steers the 3D house in the stage frame (model/index.html) from the scroll position.
   The house is the real Bushby model, shown with no address, place name or device makes. */
(function () {
  'use strict';
  var stage = document.getElementById('stage');
  var frame = document.getElementById('model');
  if (!stage || !frame) return;
  var steps = [].slice.call(document.querySelectorAll('.step'));
  var cards = steps.map(function (s) { return s.querySelector('.card'); });
  var topBar = document.querySelector('header.top'), cyCur = null;
  var toast = document.getElementById('toast');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.documentElement;
  var fail = function () { root.classList.add('no3d'); root.classList.remove('has3d'); };
  var gl = null;
  try { var cv = document.createElement('canvas'); gl = cv.getContext('webgl') || cv.getContext('experimental-webgl'); } catch (e) { }
  if (!gl) return fail();
  /* 8 Dec 2026 (Matt: 'imagine someone with a bad laptop'): a lighter tour. Computers that can't draw the live house smoothly get
     a picture of the house for each part of the tour instead, cross-fading as you scroll, with the same alerts and chapter list.
     It starts straight away on low-memory devices, and switches over if the live house draws at under 25 pictures a second. */
  var lite = false, stills = [], stillAt = -1, liteT0 = 0;
  var liteFirst = /[?&]lite=1/.test(location.search) || (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.connection && navigator.connection.saveData);
  function goLite() {
    if (lite) return; lite = true; liteT0 = performance.now(); root.classList.add('lite3d'); stage.classList.add('live');
    var phone = window.innerWidth < 900 && window.innerHeight > window.innerWidth, base = frame.getAttribute('data-src').replace(/model\/.*$/, 'img/');
    var box = document.createElement('div'); box.className = 'stills'; box.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 8; i++) { var d = document.createElement('div'); d.className = 'still'; d.__url = base + (i ? 'tour-' + i : 'poster') + (phone ? '-m' : '-d') + '.jpg'; box.appendChild(d); stills.push(d); }
    stage.insertBefore(box, toast);
    var ph = document.querySelector('.s-play .card h2'); if (ph) ph.textContent = 'Your home, the same way';
    var pt = document.querySelector('.s-play .card p'); if (pt) pt.textContent = 'Your own model shows your real rooms, and you can switch things on and off in it from your phone or the wall tablet.';
    setTimeout(function () { try { frame.src = 'about:blank'; } catch (e) { } frame.style.display = 'none'; }, 900);
  }
  function showStill(k) {
    if (k === stillAt) return; stillAt = k;
    [k - 1, k, k + 1].forEach(function (j) { var d = stills[j]; if (d && !d.__set) { d.__set = true; d.style.backgroundImage = 'url(' + d.__url + ')'; } });
    stills.forEach(function (d, j) { d.classList.toggle('on', j === k); });
  }
  function liteTick(now) {
    var S = scrollS(), k = Math.round(S), W = stage.clientWidth;
    showStill(k);
    var best = '', bv = 0.55;
    [['leak', wOf(S, 3)], ['door', wOf(S, 4)], ['guest', wOf(S, 6)], ['lights', wOf(S, 5)], ['heat', wOf(S, 2)]].forEach(function (a) { if (a[1] > bv) { bv = a[1]; best = a[0]; } });
    setToast(now - liteT0 > 600 ? best : '');
    railSet(k);
    if (W < 900) {
      var tb = toast.classList.contains('on') ? toast.getBoundingClientRect().bottom + 8 : 0;
      for (var q = 0; q < cards.length; q++) { var rc = cards[q].getBoundingClientRect(), o = clamp((rc.top - tb) / 24, 0, 1); if (cards[q].__o !== o) { cards[q].__o = o; cards[q].style.opacity = o; } }
    }
  }
  var lastNow = 0, lastS = 0, gaps = [];
  if (!liteFirst) frame.src = frame.getAttribute('data-src');

  // one pose per step: target x,y,z · azimuth° (0 = from the front) · elevation° · distance m · floor (0 ground, 2 both)
  // 8 Dec 2026 (review 12): 6 chapters instead of 8. Heating and away share a card; lights and the lived-in look share one at dusk
  var POSE = [
    [0, 1.6, -1.5, 38, 30, 31, 2],     // 0 hero: whole house
    [0, 0, -0.5, -32, 50, 25, 0],      // 1 the model: ground floor opens up
    [-0.6, 0, 1.2, -22, 54, 17, 0],    // 2 heating (away mode is in the same card, and in Try it)
    [2.4, 0.3, -2.6, -18, 62, 9.5, 0], // 3 leak, kitchen sink
    [-0.1, 1.9, 4.8, 14, 17, 14, 2],   // 4 front door: walls up, the door swings open
    [-0.4, 0, 0.4, 26, 52, 23, 0],     // 5 lights at dusk, lived-in look
    [0, 0, 2.2, -52, 40, 19, 0],       // 6 hosts
    [0, 0, 0, 30, 46, 25, 0]           // 7 try it
  ];
  /* 9 Dec 2026 (Matt: 'it moves too much'): one calm camera path instead of a new pose per chapter.
     The house keeps the opening angle and the camera slowly zooms in as you scroll. At dusk it pans to the left for the night
     view, then back to the right to the same opening angle for the daytime chapters. */
  var AZ0 = 38, ZOOM_END = 5;
  function camAt(S) {
    var z = clamp(S / ZOOM_END, 0, 1);
    var tgt = [0, lerp(1.6, 0.5, z), lerp(-1.5, -0.3, z)];
    var dist = lerp(31, 21, z);
    var el = lerp(30, 40, clamp(S / 7, 0, 1));
    var az = AZ0;
    /* 9 Dec 2026 (Matt: 'not a 360 spin'): pans left as it gets dark, then back right to the same angle for day */
    if (S > 4.25) az -= 90 * ease(clamp((S - 4.25) / 0.6, 0, 1));           // left for night (there by 4.85)
    if (S > 5.15) az += 90 * ease(clamp((S - 5.15) / 0.65, 0, 1));          // back right for day (there by 5.8)
    return [tgt[0], tgt[1], tgt[2], az, el, dist];
  }
  var cur = null, azDrag = 0, centres = [];
  function measure() {
    if (topBar) root.style.setProperty('--hh', topBar.offsetHeight + 'px');  // the first card sits above the fold, below the header
    centres = steps.map(function (s) { var r = s.getBoundingClientRect(); return r.top + window.pageYOffset + r.height / 2; });
  }
  // chapter rail (8 Dec 2026): shows where you are in the tour and jumps to a part
  var rail = document.querySelector('.rail'), railBtns = rail ? [].slice.call(rail.querySelectorAll('button')) : [];
  railBtns.forEach(function (b) { b.addEventListener('click', function () { var s = steps[+b.getAttribute('data-go')]; if (s) s.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); }); });
  var railAt = -2;
  function railSet(k) {
    if (!rail || k === railAt) return; railAt = k;
    rail.classList.toggle('on', k >= 1);
    railBtns.forEach(function (b) { var on = k >= +b.getAttribute('data-go') && k <= +b.getAttribute('data-to'); if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  }
  function scrollS() {
    var y = window.pageYOffset + window.innerHeight / 2, n = centres.length;
    if (!n || y <= centres[0]) return 0;
    for (var i = 0; i < n - 1; i++) if (y < centres[i + 1]) return i + (y - centres[i]) / (centres[i + 1] - centres[i]);
    return n - 1;
  }
  var ease = function (t) { return t * t * (3 - 2 * t); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  function wOf(s, i) { return ease(clamp(1.35 - Math.abs(s - i) * 1.7, 0, 1)); }

  var manual = { heat: 0, away: 0, leak: 0, up: 0, night: 0, lights: 0 }, mv = { heat: 0, away: 0, leak: 0, night: 0, lights: 0 };
  var toggles = [].slice.call(document.querySelectorAll('[data-toggle]'));
  toggles.forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-toggle'); manual[k] = manual[k] ? 0 : 1;
      if (k === 'heat' && manual.heat) manual.away = 0; if (k === 'away' && manual.away) manual.heat = 0;
      toggles.forEach(function (o) { o.setAttribute('aria-pressed', manual[o.getAttribute('data-toggle')] ? 'true' : 'false'); });
    });
  });

  // drag sideways to turn the house (up and down still scrolls the page)
  var dragging = false, lastX = 0;
  /* 8 Dec 2026 (shake fix): a touch only turns the house once it is clearly sideways, so scrolling past it on a phone never jiggles it */
  var sx = 0, sy = 0, armed = false;
  stage.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') return; armed = true; dragging = true;  /* phones: the house only moves with the scroll */ sx = lastX = e.clientX; sy = e.clientY; if (dragging) stage.classList.add('grab'); });
  window.addEventListener('pointermove', function (e) { if (dragging && e.pointerType === 'mouse' && !(e.buttons & 1)) { dragging = false; armed = false; }  /* 8 Dec 2026: the house only turns while the mouse button is held, never from a hover */
    if (armed && !dragging) { var dx = Math.abs(e.clientX - sx), dy = Math.abs(e.clientY - sy); if (dy > 10) armed = false; else if (dx > 12 && dx > dy * 2) { dragging = true; lastX = e.clientX; } } if (dragging) { azDrag += (e.clientX - lastX) * 0.35; lastX = e.clientX; } });
  var up = function () { armed = false; dragging = false; stage.classList.remove('grab'); };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); window.addEventListener('blur', up);

  var TOAST = {
    heat: ['Heating', 'Living room and kitchen warm. Other rooms resting.'],
    away: ['Away mode on', 'Every room at 14°C, or your chosen level. The home is watching itself.'],
    leak: ['Leak detected', 'Under the kitchen sink · just now'],
    leakUp: ['Leak detected', 'Under the bathroom basin · just now'],
    door: ['Front door opened', 'While you are away · just now'],
    lights: ['Lights on', 'Hall, living room and kitchen · dimmed to 60%'],
    lightsUp: ['Lights on', 'Landing and bedrooms too · dimmed to 60%'],
    night: ['Evening lights', 'On at dusk, off at bedtime.'],
    guest: ['Guests have arrived', 'Front door · heating up for their stay']
  };
  var toastKey = '';
  function setToast(k) {
    if (k === toastKey) return; toastKey = k;
    if (!k) { toast.classList.remove('on'); return; }
    toast.className = 'toast on t-' + k;
    toast.querySelector('b').textContent = TOAST[k][0]; toast.querySelector('span').textContent = TOAST[k][1];
  }

  var ALL = ['secure', 'water', 'climate', 'hub', 'outdoor'];
  var t0 = null, visible = true, ready = false, shown = false, state = { p: [0, 0, 0], t: [0, 0, 0], cats: ALL };
  var bridge = false, bridgeReady = false, pingAt = 0, avoidNow = [], waiting = false, sentAt = 0;
  window.addEventListener('message', function (e) { if (e.source !== frame.contentWindow || !e.data) return; if (e.data.bushby === 'ready') bridgeReady = true; else if (e.data.bushby === 'drawn') waiting = false; });
  var failTimer = setTimeout(function () { if (!ready) fail(); }, 20000);
  function frameTick(now) {
    requestAnimationFrame(frameTick);
    if (liteFirst && !lite) { measure(); goLite(); }
    if (lite) { liteTick(now); return; }
    var win = frame.contentWindow, drive = null;
    /* 9 Dec 2026: where the model sits in a separate frame (the claude.ai preview), steer it by message instead */
    try { drive = win && win.__drive; } catch (e) { bridge = true; }
    if (bridge) {
      if (!bridgeReady) { if (now - pingAt > 500) { pingAt = now; try { win.postMessage({ bushby: 'ping' }, '*'); } catch (e) { } } return; }
      drive = function (s) { if (waiting && now - sentAt < 500) return; waiting = true; sentAt = now; try { win.postMessage({ bushby: 'drive', state: s, avoid: avoidNow }, '*'); } catch (e) { } };   // one at a time: the next goes once the model has drawn this one
    }
    if (!drive) return;
    if (!ready) { ready = true; clearTimeout(failTimer); root.classList.add('has3d'); t0 = now; measure(); }
    if (!visible) { lastNow = 0; return; }
    var time = (now - t0) / 1000, intro = 1;   // no opening swing: the live model fades in over the still picture of the same view
    if (!shown && time > 0.25) { shown = true; stage.classList.add('live'); }

    var S = scrollS();
    // watch how fast the live house draws while it is moving; under about 25 pictures a second, switch to the picture tour
    if (lastNow && shown && !document.hidden && (Math.abs(S - lastS) > 1e-4 || dragging)) { gaps.push(now - lastNow); if (gaps.length >= 24) { var g = gaps.slice().sort(function (a, b) { return a - b; })[12]; gaps = []; if (g > 40) { goLite(); return; } } }
    lastNow = now; lastS = S;
    var i0 = Math.floor(S), i1 = Math.min(i0 + 1, POSE.length - 1), f = ease(S - i0);
    var play = wOf(S, 7) > 0.5 ? 1 : 0;
    for (var key in mv) mv[key] += (manual[key] * play - mv[key]) * 0.08;
    var guest = wOf(S, 6);
    var heat = Math.max(wOf(S, 2), mv.heat, 0.8 * guest);
    var away = mv.away;
    var leak = Math.max(wOf(S, 3), mv.leak);
    var door = wOf(S, 4);
    var lights = Math.max(wOf(S, 5), mv.lights);
    var night = Math.max(0.9 * wOf(S, 5), mv.night);

    var path = camAt(S); if (!cur) cur = path.slice();
    for (var c = 0; c < 6; c++) { var want = path[c]; cur[c] += (want - cur[c]) * (reduce ? 1 : 0.12);   /* 9 Dec 2026: one calm path (camAt), followed gently */ if (Math.abs(want - cur[c]) < 1e-4) cur[c] = want; }
    azDrag *= dragging ? 1 : 0.985; if (!dragging && Math.abs(azDrag) < 0.01) azDrag = 0;
    var W = stage.clientWidth, H = stage.clientHeight, portrait = W < H;
    var az = (cur[3] + azDrag + (1 - intro) * -70) * Math.PI / 180;   // no idle sway: the house stands still unless you scroll or drag (19 Nov 2026)
    var el = (cur[4] + (1 - intro) * 28) * Math.PI / 180;
    var dist = cur[5] * (portrait ? 1.3 : clamp(1.75 / (W / H), 1, 1.5)) * (1 + (1 - intro) * 0.9);
    state.t = [cur[0], cur[1], cur[2]];
    state.p = [cur[0] + dist * Math.cos(el) * Math.sin(az), cur[1] + dist * Math.sin(el), cur[2] + dist * Math.cos(el) * Math.cos(az)];
    var fl = POSE[Math.round(S)][6]; if (play && manual.up) fl = 1;
    state.floor = fl; state.heat = heat; state.away = away; state.leak = leak; state.night = night; state.lights = lights; state.door = door; state.wallsUp = door > 0.35 ? 1 : 0;
    state.cats = leak > 0.5 ? ['water'] : door > 0.5 ? ['secure'] : lights > 0.5 ? ['lights'] : (heat > 0.5 || away > 0.5) && guest < 0.5 ? ['climate'] : night > 0.5 ? ['outdoor'] : guest > 0.5 ? ['secure', 'climate'] : ALL;
    // narrow screens (phone, fold, tablet): the house sits in the middle of the free space between the notification and the card
    if (W < 900) {
      var hb = topBar ? topBar.getBoundingClientRect().bottom : 0, tr = toast.getBoundingClientRect(), freeTop = Math.max(hb, hb + 8 + tr.height + 8);
      var cc = cards[Math.max(0, Math.min(cards.length - 1, Math.round(S)))], ch = cc ? cc.offsetHeight : 0, rest = H - (W < 560 ? 14 : 22) - ch;
      var want = clamp(((freeTop + rest) / 2) / H, 0.25, 0.6); cyCur = cyCur === null ? want : cyCur + (want - cyCur) * 0.08;
      state.cy = cyCur;
    } else state.cy = 0;
    // 8 Dec 2026: room names keep out from under the alert card and the chapter panel
    try { var fr = frame.getBoundingClientRect(), av = []; [toast.classList.contains('on') ? toast : null, rail && rail.classList.contains('on') && W >= 900 ? rail : null].forEach(function (el) { if (!el) return; var r = el.getBoundingClientRect(); av.push([r.left - fr.left - 6, r.top - fr.top - 6, r.right - fr.left + 6, r.bottom - fr.top + 6]); }); avoidNow = av; if (!bridge) win.__avoid = av; } catch (e) { }
    try { drive(state); } catch (e) { }
    stage.classList.toggle('dark', night > 0.5);

    var best = '', bv = 0.55;
    [['leak', leak], ['door', door], ['guest', guest], ['away', away], ['lights', lights], ['night', night], ['heat', heat * (guest > 0.5 ? 0 : 1)]].forEach(function (a) { if (a[1] > bv) { bv = a[1]; best = a[0]; } });
    if (best === 'lights' && fl !== 0) best = 'lightsUp';
    if (best === 'leak' && fl === 1) best = 'leakUp';
    setToast(time > 2.4 ? best : '');
    railSet(Math.round(S));
    // phone: a card fades as it slides up under the notification, so the two never sit on top of each other
    if (W < 900) {
      var tb = toast.classList.contains('on') ? toast.getBoundingClientRect().bottom + 8 : 0;
      for (var q = 0; q < cards.length; q++) { var rc = cards[q].getBoundingClientRect(), o = clamp((rc.top - tb) / 24, 0, 1); if (cards[q].__o !== o) { cards[q].__o = o; cards[q].style.opacity = o; } }
    }
  }

  window.addEventListener('resize', measure);
  window.addEventListener('load', measure);
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }, { rootMargin: '100px' }).observe(stage);
  measure(); setTimeout(measure, 400);
  requestAnimationFrame(frameTick);
})();
