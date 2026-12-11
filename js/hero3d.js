/* Bushby Smart Homes inner pages (8 Dec 2026): the page's top picture is the live 3D house, held on one view.
   Same model and driver as the home page (model/index.html, window.__drive). Drag sideways to turn it.
   data-view on the box picks the view: energy, security or hosts. Without 3D the still picture stays. */
(function () {
  'use strict';
  var box = document.querySelector('.hero3d');
  if (!box) return;
  var frame = box.querySelector('iframe'), toast = box.querySelector('.h3t');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var gl = null;
  try { var cv = document.createElement('canvas'); gl = cv.getContext('webgl') || cv.getContext('experimental-webgl'); } catch (e) { }
  if (!gl || !frame) return;
  // target x,y,z · azimuth° · elevation° · distance m · floor · what is on
  var VIEW = {
    energy:   { pose: [1.6, 0, 0.2, -22, 54, 21, 0], pcy: 0.5, pd: 0.72, only: ['living', 'kitchen', 'hall'], heat: 1, cats: ['climate'], toast: ['Heating', 'Living room and kitchen warm. Other rooms resting.'], tc: 't-heat' },
    security: { pose: [-0.1, 2.3, 3.6, 14, 24, 17, 2], only: [], roof: 1, door: 1, wallsUp: 1, cats: ['secure'], toast: ['Front door opened', 'While you are away · just now'], tc: 't-door' },
    overview: { pose: [0, 0, 1.6, -30, 55, 15, 0], only: ['living', 'kitchen', 'hall', 'study'], cats: ['climate'] },
    upstairs: { pose: [0, 2.6, 2.3, -28, 58, 12, 1], only: ['bed1', 'bed2', 'bath', 'landing'], cats: ['climate', 'water'] },
    front:    { pose: [-0.4, 0, 3.4, -14, 42, 15, 0], roof: 1, cats: [] },
    hosts:    { pose: [0, 0, 2.2, -52, 40, 23, 0], pd: 0.75, only: ['living', 'kitchen', 'entrance'], heat: 0.8, cats: ['secure', 'climate'], toast: ['Guests have arrived', 'Front door · heating up for their stay'], tc: 't-guest' }
  };
  var v = VIEW[box.getAttribute('data-view')] || VIEW.energy;
  if (!v.toast) v.toast = null;
  // 8 Dec 2026: the still picture shows first; the 5 MB house loads once the page itself has loaded and the box is on screen
  var started = false;
  function start() { if (started) return; started = true; frame.src = frame.getAttribute('data-src'); }
  function startWhenSeen() {
    if (!('IntersectionObserver' in window)) return start();
    var io = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { io.disconnect(); start(); } }, { rootMargin: '200px' });
    io.observe(box);
  }
  if (document.readyState === 'complete') startWhenSeen(); else window.addEventListener('load', startWhenSeen);
  var cur = v.pose.slice(0, 6), azDrag = 0, dragging = false, lastX = 0, ready = false, t0 = 0, visible = true;
  var state = { only: v.only || null, cats: v.cats, floor: v.pose[6], heat: v.heat || 0, away: 0, leak: 0, night: 0, lights: 0, door: 0, wallsUp: v.wallsUp || 0, roof: 0, cy: 0 };
  /* 8 Dec 2026 (shake fix): a touch only turns the house once it is clearly sideways, so scrolling past it on a phone never jiggles it */
  var sx = 0, sy = 0, armed = false;
  /* 8 Dec 2026 (Matt: 'should be still'): on phones and tablets the house never moves; with a mouse you can turn it and it stays where you leave it */
  box.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') return; armed = true; dragging = true; sx = lastX = e.clientX; sy = e.clientY; if (dragging) box.classList.add('grab'); });
  window.addEventListener('pointermove', function (e) { if (dragging && e.pointerType === 'mouse' && !(e.buttons & 1)) { dragging = false; armed = false; }  /* 8 Dec 2026: the house only turns while the mouse button is held, never from a hover */
    if (armed && !dragging) { var dx = Math.abs(e.clientX - sx), dy = Math.abs(e.clientY - sy); if (dy > 10) armed = false; else if (dx > 12 && dx > dy * 2) { dragging = true; lastX = e.clientX; } } if (dragging) { azDrag += (e.clientX - lastX) * 0.35; lastX = e.clientX; } });
  var up = function () { armed = false; dragging = false; box.classList.remove('grab'); };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); window.addEventListener('blur', up);
  var failTimer = setTimeout(function () { if (!ready) box.classList.add('no3d'); }, 20000);
  function tick(now) {
    requestAnimationFrame(tick);
    var drive = null;
    try { drive = frame.contentWindow && frame.contentWindow.__drive; } catch (e) { clearTimeout(failTimer); return; }
    if (!drive) return;
    if (!ready) { ready = true; clearTimeout(failTimer); t0 = now; }
    if (!visible) return;
    var time = (now - t0) / 1000;
    if (time > 0.25) box.classList.add('live');
    // the door swings open a moment after the house appears, so the alert has a cause
    // 8 Dec 2026 (Matt): the outside view gets its roof, which settles on as the house appears
    if (v.roof) state.roof = reduce ? 1 : Math.max(0, Math.min(1, time / 0.9));
    if (v.door) state.door = reduce ? 1 : Math.max(0, Math.min(1, (time - 1.2) / 1.2));
    if (toast && v.toast && time > (v.door ? 2.2 : 1.4)) toast.classList.add('on');
    // 8 Dec 2026 (review 7): tell the model where the alert card sits, so room labels move out from under it
    if (toast && toast.classList.contains('on')) { var fr = frame.getBoundingClientRect(), tr = toast.getBoundingClientRect(); try { frame.contentWindow.__avoid = [[tr.left - fr.left - 4, tr.top - fr.top - 4, tr.right - fr.left + 4, tr.bottom - fr.top + 4]]; } catch (e) { } }
    var W = box.clientWidth, H = box.clientHeight;
    var az = (cur[3] + azDrag) * Math.PI / 180, el = cur[4] * Math.PI / 180;
    var dist = cur[5] * (W < H ? 1.3 : Math.max(1, Math.min(1.5, 1.75 / (W / H)))) * (W < 560 ? (v.pd || 0.8) : 1);  /* shake fix: closer on phones, so the house is big enough to see */  // small phone boxes: step back a little so the house fits
    state.cy = W < 900 ? (v.pcy || 0.6) : 0.56;  // keep the house below the alert card
    state.t = [cur[0], cur[1], cur[2]];
    state.p = [cur[0] + dist * Math.cos(el) * Math.sin(az), cur[1] + dist * Math.sin(el), cur[2] + dist * Math.cos(el) * Math.cos(az)];
    try { drive(state); } catch (e) { }
  }
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }, { rootMargin: '100px' }).observe(box);
  requestAnimationFrame(tick);
})();
