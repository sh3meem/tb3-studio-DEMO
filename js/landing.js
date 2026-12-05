'use strict';
/* =====================================================================
   landing.js  -  the TB3 Studio home page (index.html)

     1  The menu on small screens
     2  Copy buttons for the commands
     3  "Open your robot's Studio" form
     4  The moving pictures play only while they are on screen
     5  TurtleBot3 parts light up when you point at them
     6  Connect: show the steps for simulation or for a real robot
   ===================================================================== */

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  let toastTimer = 0;
  function toast(msg, ms = 2400) {
    const el = $('#toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  /* 1. Menu on small screens */
  const nav = $('.lnav'), toggle = $('#navToggle');
  function setMenu(open) {
    nav.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close the menu' : 'Open the menu');
    toggle.innerHTML = `<svg class="ico"><use href="#i-${open ? 'close' : 'menu'}"/></svg>`;
  }
  toggle.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  $$('#navLinks a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

  /* 2. Copy buttons */
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).catch(() => legacyCopy(t));
    legacyCopy(t); return Promise.resolve();
  }
  function legacyCopy(t) {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } ta.remove();
  }
  $$('[data-copy]').forEach(b => b.addEventListener('click', () => {
    copyText($('#' + b.dataset.copy).textContent.trim());
    toast('Copied. Paste it in a terminal.');
  }));

  /* 3. "Open your robot's Studio": the robot hands out Studio at http://ROBOT-IP:8080
        (ros2 launch tb3_studio studio.launch.py), so typing its IP is enough.
        A full ws:// address still opens the Studio in this folder, connected to that rosbridge. */
  const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i, ROBOT_URL = /^wss?:\/\/[^\s/?#]+(\/[^\s]*)?$/i;
  const input = $('#quickUrl'), note = $('#quickNote'), HINT = note.textContent;
  $('#quickForm').addEventListener('submit', e => {
    e.preventDefault();
    const u = input.value.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (ROBOT_URL.test(u)) { location.href = 'studio.html?robot=' + encodeURIComponent(u); return; }
    if (!u || !HOST.test(u)) {
      input.setAttribute('aria-invalid', 'true');
      note.dataset.tone = 'crit';
      note.textContent = 'Type the robot\'s IP, for example 192.168.64.2.';
      input.focus();
      return;
    }
    location.href = 'http://' + (/:\d+$/.test(u) ? u : u + ':8080') + '/';
  });
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); delete note.dataset.tone; note.textContent = HINT; });

  /* 4. The moving pictures play only while they are on screen */
  const anims = $$('.anim');
  /* Start all looping animations of one picture together, so parts that belong together
     (a red dot and its "looks broken" text) stay in step. */
  function sync(el) {
    if (!el.getAnimations) return;
    el.getAnimations({ subtree: true })
      .filter(a => a.effect && a.effect.getTiming().iterations === Infinity)
      .forEach(a => { a.currentTime = 0; });
  }
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => entries.forEach(en => {
      en.target.classList.toggle('play', en.isIntersecting);
      if (en.isIntersecting && !en.target.dataset.synced) { en.target.dataset.synced = '1'; sync(en.target); }
    }), { rootMargin: '60px 0px' });
    anims.forEach(el => io.observe(el));
  } else {
    document.documentElement.classList.add('no-io');
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => anims.filter(el => el.dataset.synced).forEach(sync));

  /* 5. TurtleBot3 parts: point at a part in the list to light it up in the drawing (and the other way round) */
  function light(n, on) {
    $$(`.burger [data-part="${n}"], .parts li[data-part="${n}"]`).forEach(el => el.classList.toggle('hl', on));
    const mk = $$('.burger .mk')[n - 1];
    if (mk) mk.classList.toggle('hl', on);
  }
  $$('.parts li, .burger .layer').forEach(el => {
    const n = +el.dataset.part;
    el.addEventListener('mouseenter', () => light(n, true));
    el.addEventListener('mouseleave', () => light(n, false));
  });
  /* 6. Connect: one set of steps for simulation (Gazebo), one for a real TurtleBot3.
        The tabs only switch which lines are shown (CSS: .connect[data-mode] .only-sim / .only-real). */
  const box = $('#connectBox'), modes = $$('.mode-btn');
  function setMode(btn, focus) {
    box.dataset.mode = btn.dataset.mode;
    modes.forEach(m => { const on = m === btn; m.setAttribute('aria-selected', String(on)); m.tabIndex = on ? 0 : -1; });
    if (focus) btn.focus();
  }
  modes.forEach((m, i) => {
    m.tabIndex = m.getAttribute('aria-selected') === 'true' ? 0 : -1;
    m.addEventListener('click', () => setMode(m));
    m.addEventListener('keydown', e => {                     // arrow keys move between the two tabs
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setMode(modes[(i + (e.key === 'ArrowRight' ? 1 : modes.length - 1)) % modes.length], true);
    });
  });
})();
