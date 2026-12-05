'use strict';
/* =====================================================================
   TB3 Studio  -  app.js
   A web dashboard for TurtleBot3 (ROS 2) that talks to the robot
   through rosbridge. Read it top to bottom:

     1  Helpers, settings, state
     2  Connection (rosbridge) and subscriptions
     3  Incoming data: /odom, /scan, /rosout
     4  Drive: teleop + safety guard
     5  Scene canvas: LiDAR in robot view and world view
     6  Charts (speed)
     7  Cards: hero text, pose, obstacles, log
     8  Topics view (raw message inspector)
     9  Settings, view switching, start-up
   ===================================================================== */

/* ---------------------------------------------------------------------
   1. Helpers, settings, state
   --------------------------------------------------------------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fmt = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '–';
const FONT = '"Urbanist", "Avenir Next", system-ui, sans-serif';
const C = { ink: '#14171C', ink2: '#444B55', ink3: '#66707B', coral: '#FF5A36', amber: '#E0A100', crit: '#D32F2F', hair: 'rgba(20,23,28,.09)' };
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

const store = {
  get(k, d) { try { const v = localStorage.getItem('tb3.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('tb3.' + k, JSON.stringify(v)); } catch (e) { /* storage can be blocked */ } },
};

const params = new URLSearchParams(location.search);
const servedFromRobotNet = location.protocol === 'http:' && location.hostname && !['localhost', '127.0.0.1'].includes(location.hostname);
const cfg = Object.assign({
  url: servedFromRobotNet ? `ws://${location.hostname}:9090` : 'ws://localhost:9090',
  linMax: 0.12, angMax: 0.8, guard: true, stopDist: 0.30, slowDist: 0.35, auto: false, demo: false, watchAll: false,
}, store.get('cfg', {}));
const saveCfg = () => store.set('cfg', cfg);

/* Opened from a link that carries the robot address: index.html?robot=ws://192.168.1.50:9090
   Only a plain ws:// or wss:// address is accepted; anything else is ignored. */
const linkedRobot = (() => {
  const r = params.get('robot');
  if (!r || !/^wss?:\/\/[^\s/?#]+(\/[^\s]*)?$/i.test(r)) return false;
  cfg.url = r; cfg.demo = false; cfg.auto = true; saveCfg();
  return true;
})();

/* Opened from the robot itself (ros2 launch tb3_studio studio.launch.py hands out this page at
   http://ROBOT-IP:8080): rosbridge runs on that same machine, so connect to it straight away. */
const servedByRobot = !linkedRobot && servedFromRobotNet && !params.has('demo');
if (servedByRobot) { cfg.url = `ws://${location.hostname}:9090`; cfg.demo = false; cfg.auto = true; saveCfg(); }

const S = {
  view: 'live', connected: false, lat: null, retries: 0,
  pose: { x: 0, y: 0, yaw: 0 }, vel: { lin: 0, ang: 0 }, travelled: 0, lastXY: null,
  tOdom: 0, tScan: 0,
  scan: null, prevScan: null, ghosts: [], trail: [],
  sec: { front: Infinity, back: Infinity, left: Infinity, right: Infinity, min: Infinity, minAng: 0 },
  topics: [], topicSet: new Set(), cmdType: 'geometry_msgs/msg/TwistStamped',
  logs: [], logDirty: false,
  insp: null, dirty: true,
};
const hostOf = u => u.replace(/^wss?:\/\//, '');

/* Small canvas helper: sizes the bitmap for sharp text on retina screens. */
function fitCanvas(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function copyText(t) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).catch(() => legacyCopy(t));
  return Promise.resolve(legacyCopy(t));
}
function legacyCopy(t) {
  const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } ta.remove();
}
let toastTimer = null;
function toast(msg, ms = 2600) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/* ---------------------------------------------------------------------
   2. Connection and subscriptions
   --------------------------------------------------------------------- */
const ros = new RosbridgeClient();
ros.on('state', updatePill)
  .on('retry', () => { S.retries++; updatePill(); S.dirty = true; })
  .on('open', onOpen)
  .on('close', onClose);

function connect(demo) {
  if (!demo && location.protocol === 'https:' && /^ws:\/\//.test(cfg.url) && !/^ws:\/\/(localhost|127\.0\.0\.1)/.test(cfg.url)) {
    toast('This page comes from a website (https://), so the browser will not let it reach a robot on your network. Download TB3 Studio and double-click studio.html instead.', 9000);
    return;
  }
  cfg.demo = demo; cfg.auto = true; saveCfg();
  S.retries = 0; resetData();
  ros.connect(cfg.url, { demo });
}
function disconnect() {
  cfg.auto = false; saveCfg();
  Drive.stopAll(true);
  ros.disconnect();
}

function resetData() {
  Object.assign(S, { scan: null, prevScan: null, ghosts: [], trail: [], travelled: 0, lastXY: null, tOdom: 0, tScan: 0, logs: [], logDirty: true });
  S.sec = { front: Infinity, back: Infinity, left: Infinity, right: Infinity, min: Infinity, minAng: 0 };
  S.dirty = true; renderLog();
  if (typeof resetPanels === 'function') resetPanels();
}

async function onOpen() {
  S.connected = true; S.retries = 0; S.connectedAt = Date.now(); S.pingFail = 0;
  updatePill(); S.dirty = true;
  await refreshTopics().catch(() => { /* rosapi missing: keep default type */ });
  ros.advertise('/cmd_vel', S.cmdType);
  pingOnce();
  Feeds.sync();
}
function onClose() {
  S.connected = false; Drive.stopAll(true);
  updatePill(); S.dirty = true;
}
async function pingOnce() {
  if (ros.state !== 'open') return;
  try { S.lat = await ros.ping(); S.pingFail = 0; } catch (e) { S.lat = null; S.pingFail = (S.pingFail || 0) + 1; }   // failures feed the fault detector
  updatePill();
}
setInterval(pingOnce, 3000);

function updatePill() {
  let st = 'off', t = 'Disconnected', m = '';
  if (ros.state === 'open') { st = 'on'; t = ros.demo ? 'Demo robot' : 'Connected'; m = ros.demo ? 'simulated' : hostOf(cfg.url) + (S.lat != null ? ` · ${Math.round(S.lat)} ms` : ''); }
  else if (ros.want) { st = 'wait'; t = S.retries ? 'Reconnecting' : 'Connecting'; m = hostOf(cfg.url); }
  $('#connPill').dataset.state = st; $('#connText').textContent = t; $('#connMeta').textContent = m ? '· ' + m : '';
  $('#connectBtn').textContent = ros.want ? 'Disconnect' : 'Connect';
  $('#connectBtn').classList.toggle('dark', !ros.want);
}

/* ---------------------------------------------------------------------
   Feeds: listen only to what the open page needs.
   Every topic we read is a "feed" that says which pages need it. A feed that
   no open page needs is unsubscribed, so rosbridge stops sending it. Feeds
   marked bg (background) are the health feeds: they also run when "Keep
   checking health on every page" or "Notify me" is on.
   --------------------------------------------------------------------- */
const Feeds = (() => {
  const list = [];
  let was = false;
  const find = key => list.find(f => f.key === key);
  const background = () => cfg.watchAll || store.get('notify', false);
  const wanted = f => f.pages.includes(S.view) || (f.bg && background());
  function sync() {
    for (const f of list) {
      const w = wanted(f);
      if (w && !f.unsub) {
        const type = typeof f.type === 'function' ? f.type() : f.type;
        if (type) f.unsub = ros.subscribe(f.topic, type, f.cb, f.opts);   // no type yet (topic list not read): try again later
      } else if (!w && f.unsub) { f.unsub(); f.unsub = null; }
    }
    const on = !!(find('odom') && find('odom').unsub);
    if (on && !was) S.watchSince = Date.now();   // health rules start fresh when watching starts
    was = on;
  }
  return {
    add(key, topic, type, cb, opts, pages, bg) { const f = { key, topic, type, cb, opts, pages, bg: !!bg, unsub: null }; list.push(f); return f; },
    sync,
    has: key => { const f = find(key); return !!(f && f.unsub); },
    watching: () => { const f = find('odom'); return !!(f && f.unsub); },
    list: () => list.map(f => ({ key: f.key, topic: f.topic, on: !!f.unsub })),
  };
})();

function attachData() {
  // Which pages need which data (bg = also a health feed). The client re-sends active subscriptions after every reconnect.
  const HEALTH = ['live', 'health'];
  Feeds.add('odom', '/odom', 'nav_msgs/msg/Odometry', onOdom, { throttle: 100, queue: 1 }, HEALTH, true);
  Feeds.add('scan', '/scan', 'sensor_msgs/msg/LaserScan', onScan, { throttle: 150, queue: 1 }, HEALTH, true);
  Feeds.add('rosout', '/rosout', 'rcl_interfaces/msg/Log', onLog, { queue: 20 }, HEALTH, true);
  Feeds.sync();
}

async function refreshTopics() {
  const v = await ros.callService('/rosapi/topics');
  S.topics = v.topics.map((n, i) => ({ name: n, type: v.types[i] })).sort((a, b) => a.name.localeCompare(b.name));
  S.topicSet = new Set(v.topics);
  const cv = S.topics.find(t => t.name === '/cmd_vel');
  if (cv) S.cmdType = cv.type;
  renderTopics();
  if (typeof onTopicsRefreshed === 'function') onTopicsRefreshed();   // panels.js: battery, topic list
}

/* ---------------------------------------------------------------------
   3. Incoming data
   --------------------------------------------------------------------- */
function onOdom(m) {
  const p = m.pose.pose, tw = m.twist.twist;
  const x = p.position.x, y = p.position.y;
  if (S.lastXY) {
    const hop = Math.hypot(x - S.lastXY[0], y - S.lastXY[1]);
    if (hop > 1.5) { S.trail = []; S.ghosts = []; S.jump = { t: Date.now(), d: hop }; } else S.travelled += hop;   // a big jump means the sim was reset
  }
  S.lastXY = [x, y];
  S.pose = { x, y, yaw: yawFromQuat(p.orientation) };
  S.vel = { lin: tw.linear.x, ang: tw.angular.z };
  S.tOdom = Date.now();
  const last = S.trail[S.trail.length - 1];
  if (!last || Math.hypot(x - last[0], y - last[1]) > 0.03) { S.trail.push([x, y]); if (S.trail.length > 1500) S.trail.shift(); }
  linChart.push(S.vel.lin); angChart.push(S.vel.ang);
  S.dirty = true;
}

function onScan(m) {
  const n = m.ranges.length, r = new Float32Array(n);
  const lo = m.range_min || 0.05, hi = m.range_max || 3.5;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const raw = m.ranges[i], v = Number(raw);
    // rosbridge sends "no echo" (inf / NaN) as null, so those must be filtered out
    if (raw == null || !(v >= lo) || v > hi) r[i] = NaN; else { r[i] = v; valid++; }
  }
  const a0 = m.angle_min || 0, inc = m.angle_increment || TAU / n;

  // nearest distance per side (angle 0 = straight ahead, positive = left)
  const sec = { front: Infinity, back: Infinity, left: Infinity, right: Infinity, min: Infinity, minAng: 0 };
  for (let i = 0; i < n; i++) {
    const v = r[i]; if (!(v > 0)) continue;
    const a = wrap(a0 + i * inc), deg = Math.abs(a) * 57.29578;
    if (v < sec.min) { sec.min = v; sec.minAng = a; }
    if (deg <= 30) sec.front = Math.min(sec.front, v);
    else if (deg >= 150) sec.back = Math.min(sec.back, v);
    else if (a > 0) sec.left = Math.min(sec.left, v);
    else sec.right = Math.min(sec.right, v);
  }
  S.sec = sec;

  // the same points in the odom frame, kept for the "World view" ghosts
  const { x, y, yaw } = S.pose, pts = new Float32Array(valid * 2);
  let k = 0;
  for (let i = 0; i < n; i++) { const v = r[i]; if (!(v > 0)) continue; const a = yaw + a0 + i * inc; pts[k++] = x + v * Math.cos(a); pts[k++] = y + v * Math.sin(a); }
  S.ghosts.push(pts); if (S.ghosts.length > 10) S.ghosts.shift();

  S.prevScan = S.scan;
  S.scan = { r, n, a0, inc, hi, lo, valid, t: Date.now() };
  S.tScan = Date.now();
  S.dirty = true;
}

const LEVELS = { 10: 'DEBUG', 20: 'INFO', 30: 'WARN', 40: 'ERROR', 50: 'FATAL' };
function onLog(m) {
  S.logs.unshift({ t: Date.now(), lvl: m.level, name: m.name, msg: m.msg });
  if (S.logs.length > 40) S.logs.pop();
  S.logDirty = true;
}
function renderLog() {
  const ul = $('#logList'); ul.textContent = '';
  if (!S.logs.length) { const li = document.createElement('li'); li.className = 'log-empty'; li.textContent = 'Messages from ROS nodes appear here.'; ul.appendChild(li); return; }
  for (const l of S.logs.slice(0, 24)) {
    const li = document.createElement('li');
    const tag = document.createElement('span'); tag.className = 'lvl' + (l.lvl >= 40 ? ' err' : l.lvl >= 30 ? ' warn' : ''); tag.textContent = LEVELS[l.lvl] || String(l.lvl);
    const body = document.createElement('span'); const nm = document.createElement('span'); nm.className = 'log-name'; nm.textContent = l.name;
    body.append(nm, document.createTextNode(l.msg));
    li.append(tag, body); ul.appendChild(li);
  }
}

/* ---------------------------------------------------------------------
   4. Drive: teleop with a safety guard
   The page publishes a velocity command 10 times a second, but ONLY
   while a button or key is held. Letting go sends zeros. The guard is
   a small safety envelope: it shortens forward/backward speed when the
   LiDAR sees something close, and fails closed if the LiDAR goes quiet.
   --------------------------------------------------------------------- */
function guardCheck(lin) {
  if (!cfg.guard || lin === 0) return { lin, state: 'ok' };
  if (!S.scan || Date.now() - S.scan.t > 2000) return { lin: 0, state: 'nolidar' };
  const d = lin > 0 ? S.sec.front : S.sec.back, stop = cfg.stopDist, band = cfg.slowDist;
  const dir = lin > 0 ? 'Forward' : 'Backward';
  if (d <= stop) return { lin: 0, state: 'blocked', d, dir };
  if (d < stop + band) return { lin: lin * (d - stop) / band, state: 'slow', d, dir };
  return { lin, state: 'ok', d, dir };
}

function publishCmd(lin, ang) {
  if (ros.state !== 'open') return;
  const twist = { linear: { x: lin, y: 0, z: 0 }, angular: { x: 0, y: 0, z: ang } };
  const stamped = /TwistStamped$/.test(S.cmdType);
  ros.publish('/cmd_vel', stamped ? { header: { stamp: nowStamp(), frame_id: '' }, twist } : twist);
}

const Drive = {
  holds: new Map(), timer: null,
  press(src, dir) {
    if (ros.state !== 'open') { toast('Connect to the robot first'); return; }
    this.holds.set(src, dir);
    if (!this.timer) { this.tick(); this.timer = setInterval(() => this.tick(), 100); }
    this.paint();
  },
  release(src) {
    if (!this.holds.delete(src)) return;
    if (!this.holds.size) this.finish(); else this.paint();
  },
  tick() {
    const d = new Set(this.holds.values());
    const lin = ((d.has('up') ? 1 : 0) - (d.has('down') ? 1 : 0)) * cfg.linMax;
    const ang = ((d.has('left') ? 1 : 0) - (d.has('right') ? 1 : 0)) * cfg.angMax;
    const g = guardCheck(lin);
    publishCmd(g.lin, ang);
    this.note(g, lin !== 0 || ang !== 0);
  },
  finish() {
    clearInterval(this.timer); this.timer = null;
    for (let i = 0; i < 3; i++) publishCmd(0, 0);      // a few zeros, in case one is lost
    this.note({ state: 'ok' }, false); this.paint();
  },
  stopAll(quiet) {
    const wasActive = this.holds.size > 0 || this.timer;
    this.holds.clear(); this.finish();
    if (!quiet) toast('Stopped');
    else if (wasActive) this.note({ state: 'ok' }, false);
  },
  paint() {
    const dirs = new Set(this.holds.values());
    $$('.pad-btn[data-dir]').forEach(b => b.classList.toggle('is-down', dirs.has(b.dataset.dir)));
  },
  note(g, moving) {
    const chip = $('#driveChip'), hint = $('#driveNote');
    let t = 'Ready', tone = '', msg = 'Hold the pad or use arrow keys / WASD. Space stops.', htone = '';
    if (moving) { t = 'Driving'; tone = 'live'; }
    if (g.state === 'blocked') { t = 'Blocked'; tone = 'crit'; msg = `${g.dir} blocked: obstacle ${fmt(g.d)} m away. Turn, or go the other way.`; htone = 'crit'; }
    else if (g.state === 'slow') { t = 'Slowing'; tone = 'warn'; msg = `Slowing down: obstacle ${fmt(g.d)} m ${g.dir === 'Forward' ? 'ahead' : 'behind'}.`; htone = 'warn'; }
    else if (g.state === 'nolidar') { t = 'No LiDAR'; tone = 'crit'; msg = 'No recent /scan data. Moving is blocked while the safety guard is on.'; htone = 'crit'; }
    if (!cfg.guard) { msg = moving ? 'Safety guard is off: the robot will not slow down for obstacles.' : msg; if (moving) htone = 'warn'; }
    chip.textContent = t; chip.dataset.tone = tone; hint.textContent = msg; hint.dataset.tone = htone;
  },
};

/* Pad buttons: hold to drive */
$$('.pad-btn[data-dir]').forEach(btn => {
  const src = 'pad:' + btn.dataset.dir;
  btn.addEventListener('pointerdown', e => { e.preventDefault(); btn.setPointerCapture(e.pointerId); Drive.press(src, btn.dataset.dir); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, () => Drive.release(src)));
});
$('#padStop').addEventListener('click', () => Drive.stopAll());

/* Keyboard */
const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
addEventListener('keydown', e => {
  if ((e.target.matches && e.target.matches('input, textarea, select')) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (S.view !== 'live') return;
  const k = KEYMAP[e.code];
  if (k) { e.preventDefault(); if (!e.repeat) Drive.press('key:' + e.code, k); }
  else if (e.code === 'Space') { e.preventDefault(); Drive.stopAll(); }
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) Drive.release('key:' + e.code); });
addEventListener('blur', () => Drive.stopAll(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) Drive.stopAll(true); });

/* ---------------------------------------------------------------------
   5. Scene canvas  (LiDAR)
   Robot view : robot in the middle, facing up, like a radar.
   World view : fixed odom frame, with the path the robot has driven.
   --------------------------------------------------------------------- */
const sceneCv = $('#sceneCanvas');
const view = { mode: 'robot', zoomR: 1, world: { zoom: 1, follow: true, cx: 0, cy: 0 } };

function label(ctx, txt, x, y, o = {}) {
  ctx.font = `${o.weight || 500} ${o.size || 11}px ${FONT}`; ctx.fillStyle = o.color || C.ink3; ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.base || 'alphabetic';
  ctx.fillText(txt, x, y);
}

/* The robot marker. It points to the right at angle 0. */
function glyph(ctx, x, y, ang) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 36);
  g.addColorStop(0, 'rgba(255,90,54,.34)'); g.addColorStop(1, 'rgba(255,90,54,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 36, 0, TAU); ctx.fill();
  ctx.fillStyle = C.coral; ctx.shadowColor = 'rgba(255,90,54,.55)'; ctx.shadowBlur = 12;
  ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-4, -6.5); ctx.lineTo(-1, 0); ctx.lineTo(-4, 6.5); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function dots(ctx, pts, rad) { ctx.beginPath(); for (let i = 0; i < pts.length; i += 2) { ctx.moveTo(pts[i] + rad, pts[i + 1]); ctx.arc(pts[i], pts[i + 1], rad, 0, TAU); } ctx.fill(); }

function drawScene() {
  const { ctx, w, h } = fitCanvas(sceneCv);
  ctx.clearRect(0, 0, w, h);
  if (view.mode === 'robot') drawRobotView(ctx, w, h); else drawWorldView(ctx, w, h);
}

function drawRobotView(ctx, w, h) {
  const cx = w / 2, cy = h / 2 + 26, R = Math.max(60, Math.min(w / 2 - 36, h / 2 - 76));
  const rangeM = 3.5 / view.zoomR, s = R / rangeM;
  const step = rangeM > 2.6 ? 1 : rangeM > 1.2 ? 0.5 : 0.25;

  // rings + axes
  ctx.lineWidth = 1; ctx.strokeStyle = C.hair;
  ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
  for (let r = step; r <= rangeM + 1e-6; r += step) {
    ctx.beginPath(); ctx.arc(cx, cy, r * s, 0, TAU); ctx.stroke();
    label(ctx, `${+r.toFixed(2)} m`, cx + 6, cy - r * s - 5);
  }

  // the safety envelope (only when the guard is on)
  if (cfg.guard) {
    for (const dir of [-Math.PI / 2, Math.PI / 2]) {
      const half = 0.5236;
      ctx.fillStyle = 'rgba(224,161,0,.12)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, (cfg.stopDist + cfg.slowDist) * s, dir - half, dir + half); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(211,47,47,.15)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, cfg.stopDist * s, dir - half, dir + half); ctx.closePath(); ctx.fill();
    }
  }

  const sc = S.scan;
  if (sc) {
    const project = (scan, color, rad, near) => {
      const pts = [], hot = [];
      for (let i = 0; i < scan.n; i++) {
        const v = scan.r[i]; if (!(v > 0) || v > rangeM) continue;
        const a = scan.a0 + i * scan.inc, x = cx - Math.sin(a) * v * s, y = cy - Math.cos(a) * v * s;
        if (near && v < near) hot.push(x, y); else pts.push(x, y);
      }
      ctx.fillStyle = color; dots(ctx, pts, rad);
      if (hot.length) { ctx.fillStyle = C.coral; dots(ctx, hot, rad + .4); }
    };
    if (S.prevScan) project(S.prevScan, 'rgba(20,23,28,.13)', 1.6, 0);                      // ghost of the last scan
    project(sc, 'rgba(20,23,28,.82)', 2.1, cfg.guard ? cfg.stopDist + cfg.slowDist : 0);     // current scan

    // nearest obstacle marker
    if (S.sec.min <= rangeM) {
      const a = S.sec.minAng, x = cx - Math.sin(a) * S.sec.min * s, y = cy - Math.cos(a) * S.sec.min * s;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 8, 0, TAU); ctx.stroke();
      const t = `${fmt(S.sec.min)} m`; ctx.font = `600 12px ${FONT}`;
      const tw = ctx.measureText(t).width + 16, lx = Math.min(w - tw - 8, Math.max(8, x + 12)), ly = Math.max(8, y - 34);
      ctx.fillStyle = 'rgba(255,255,255,.92)'; roundRect(ctx, lx, ly, tw, 24, 12); ctx.fill();
      label(ctx, t, lx + tw / 2, ly + 12, { align: 'center', base: 'middle', color: C.ink, weight: 600, size: 12 });
    }
  }
  glyph(ctx, cx, cy, -Math.PI / 2);
  label(ctx, 'front', cx, cy - R - 10, { align: 'center' });
}

function drawWorldView(ctx, w, h) {
  const W = view.world, s = 60 * W.zoom;
  const c = W.follow ? { x: S.pose.x, y: S.pose.y } : { x: W.cx, y: W.cy };
  const ox = w / 2, oy = h / 2 + 26;
  const X = wx => ox + (wx - c.x) * s, Y = wy => oy - (wy - c.y) * s;
  const step = s >= 45 ? 1 : s >= 20 ? 2 : 5;

  // grid
  const xa = c.x - ox / s, xb = c.x + (w - ox) / s, ya = c.y - (h - oy) / s, yb = c.y + oy / s;
  ctx.lineWidth = 1;
  for (let x = Math.ceil(xa / step) * step; x <= xb; x += step) {
    ctx.strokeStyle = x === 0 ? 'rgba(20,23,28,.22)' : C.hair; ctx.beginPath(); ctx.moveTo(X(x), 0); ctx.lineTo(X(x), h); ctx.stroke();
    if (X(x) > 40 && X(x) < w - 40) label(ctx, `${x} m`, X(x) + 4, h - 62);
  }
  for (let y = Math.ceil(ya / step) * step; y <= yb; y += step) {
    ctx.strokeStyle = y === 0 ? 'rgba(20,23,28,.22)' : C.hair; ctx.beginPath(); ctx.moveTo(0, Y(y)); ctx.lineTo(w, Y(y)); ctx.stroke();
    if (Y(y) > 124 && Y(y) < h - 70) label(ctx, `${y} m`, 8, Y(y) - 4);
  }

  // path travelled
  if (S.trail.length > 1) {
    ctx.strokeStyle = 'rgba(255,90,54,.6)'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); S.trail.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.stroke();
  }
  // recent scans, fading with age
  const n = S.ghosts.length;
  S.ghosts.forEach((g, k) => {
    const pts = new Array(g.length);
    for (let i = 0; i < g.length; i += 2) { pts[i] = X(g[i]); pts[i + 1] = Y(g[i + 1]); }
    ctx.fillStyle = k === n - 1 ? 'rgba(20,23,28,.82)' : `rgba(20,23,28,${(0.03 + 0.14 * k / Math.max(1, n - 1)).toFixed(3)})`;
    dots(ctx, pts, k === n - 1 ? 2 : 1.6);
  });
  glyph(ctx, X(S.pose.x), Y(S.pose.y), -S.pose.yaw);
  label(ctx, W.follow ? 'following robot · odom frame' : 'free camera · press the target button to follow', w - 26, 84, { align: 'right' });
}

/* Scene controls */
$$('.seg [data-mode]').forEach(b => b.addEventListener('click', () => {
  view.mode = b.dataset.mode;
  $$('.seg [data-mode]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
  S.dirty = true;
}));
function zoomBy(f) {
  if (view.mode === 'robot') view.zoomR = clamp(view.zoomR * f, 0.5, 5);
  else view.world.zoom = clamp(view.world.zoom * f, 0.2, 8);
  S.dirty = true;
}
$('#zoomIn').addEventListener('click', () => zoomBy(1.25));
$('#zoomOut').addEventListener('click', () => zoomBy(1 / 1.25));
$('#recenter').addEventListener('click', () => { view.zoomR = 1; Object.assign(view.world, { zoom: 1, follow: true }); S.dirty = true; });
sceneCv.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });
let sceneDrag = null;
sceneCv.addEventListener('pointerdown', e => { if (view.mode !== 'world') return; sceneCv.setPointerCapture(e.pointerId); sceneDrag = { x: e.clientX, y: e.clientY }; });
sceneCv.addEventListener('pointermove', e => {
  if (!sceneDrag) return;
  const W = view.world, s = 60 * W.zoom;
  if (W.follow) { W.follow = false; W.cx = S.pose.x; W.cy = S.pose.y; }
  W.cx -= (e.clientX - sceneDrag.x) / s; W.cy += (e.clientY - sceneDrag.y) / s;
  sceneDrag = { x: e.clientX, y: e.clientY }; S.dirty = true;
});
['pointerup', 'pointercancel'].forEach(ev => sceneCv.addEventListener(ev, () => { sceneDrag = null; }));

/* ---------------------------------------------------------------------
   6. Charts
   --------------------------------------------------------------------- */
class Sparkline {
  constructor(cv, o) {
    this.cv = cv; this.o = Object.assign({ color: C.ink, base: 0.25, unit: '', win: 30 }, o); this.buf = []; this.hx = null;
    cv.addEventListener('pointermove', e => { this.hx = e.clientX - cv.getBoundingClientRect().left; this.draw(); });
    cv.addEventListener('pointerleave', () => { this.hx = null; this.draw(); });
  }
  push(v) {
    const t = Date.now(); this.buf.push([t, v]);
    const lim = t - this.o.win * 1000 - 1000; while (this.buf.length && this.buf[0][0] < lim) this.buf.shift();
  }
  draw() {
    const { ctx, w, h } = fitCanvas(this.cv); ctx.clearRect(0, 0, w, h);
    const pt = 8, pb = 17, H = h - pt - pb, now = Date.now(), t0 = now - this.o.win * 1000;
    let m = this.o.base; for (const p of this.buf) m = Math.max(m, Math.abs(p[1]) * 1.1);
    const X = t => (t - t0) / (now - t0) * w, Y = v => pt + H / 2 - (v / m) * (H / 2);

    ctx.strokeStyle = C.hair; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.stroke(); ctx.setLineDash([]);
    label(ctx, '+' + fmt(m, m < 1 ? 2 : 1), 2, pt + 9, { size: 10.5 });
    label(ctx, '−' + fmt(m, m < 1 ? 2 : 1), 2, pt + H - 2, { size: 10.5 });
    label(ctx, `${this.o.win} s ago`, 2, h - 3, { size: 10.5 }); label(ctx, 'now', w - 2, h - 3, { align: 'right', size: 10.5 });

    const pts = this.buf.filter(p => p[0] >= t0 - 400);
    if (pts.length < 2) { label(ctx, 'waiting for /odom', w / 2, h / 2, { align: 'center' }); return; }
    const g = ctx.createLinearGradient(0, pt, 0, pt + H); g.addColorStop(0, rgba(this.o.color, .2)); g.addColorStop(1, rgba(this.o.color, 0));
    ctx.beginPath(); ctx.moveTo(X(pts[0][0]), Y(0)); for (const p of pts) ctx.lineTo(X(p[0]), Y(p[1])); ctx.lineTo(X(pts[pts.length - 1][0]), Y(0)); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])));
    ctx.strokeStyle = this.o.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();

    const mark = p => { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), 4.5, 0, TAU); ctx.fillStyle = this.o.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); };
    mark(pts[pts.length - 1]);

    if (this.hx != null) {                                   // hover readout
      let best = pts[0]; for (const p of pts) if (Math.abs(X(p[0]) - this.hx) < Math.abs(X(best[0]) - this.hx)) best = p;
      ctx.strokeStyle = 'rgba(20,23,28,.25)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(best[0]), pt); ctx.lineTo(X(best[0]), pt + H); ctx.stroke();
      mark(best);
      const t = `${fmt(best[1], 2)} ${this.o.unit} · ${Math.round((now - best[0]) / 1000)} s ago`; ctx.font = `600 12px ${FONT}`;
      const tw = ctx.measureText(t).width + 16, lx = clamp(X(best[0]) - tw / 2, 2, w - tw - 2);
      ctx.fillStyle = 'rgba(255,255,255,.95)'; roundRect(ctx, lx, 0, tw, 22, 11); ctx.fill();
      label(ctx, t, lx + tw / 2, 11, { align: 'center', base: 'middle', color: C.ink, weight: 600, size: 12 });
    }
  }
}
const linChart = new Sparkline($('#chartLin'), { color: C.ink, base: 0.25, unit: 'm/s' });
const angChart = new Sparkline($('#chartAng'), { color: C.coral, base: 1.0, unit: 'rad/s' });

/* ---------------------------------------------------------------------
   7. Cards: hero text, pose, obstacles, chips
   --------------------------------------------------------------------- */
function updateHero() {
  let t, sub;
  const age = Date.now() - Math.max(S.tOdom, S.tScan);
  if (ros.state !== 'open') {
    if (ros.want) { t = S.retries ? 'Reconnecting' : 'Connecting'; sub = S.retries >= 2 ? `Can't reach ${hostOf(cfg.url)}. Is rosbridge running? ros2 launch rosbridge_server rosbridge_websocket_launch.xml` : `Reaching ${hostOf(cfg.url)}…`; }
    else { t = 'Not connected'; sub = 'Type the robot\'s IP below, or try the demo robot.'; }
  } else if (!S.tOdom && !S.tScan) { t = 'Waiting for data'; sub = 'Subscribed to /odom and /scan. Is the simulation running?'; }
  else if (age > 3000) { t = 'No data from robot'; sub = `/odom and /scan have been silent for ${Math.round(age / 1000)} s. Is Gazebo still running?`; }
  else {
    const { lin, ang } = S.vel;
    t = 'Stopped';
    if (lin > 0.015) t = ang > 0.15 ? 'Driving, veering left' : ang < -0.15 ? 'Driving, veering right' : 'Driving forward';
    else if (lin < -0.015) t = 'Reversing';
    else if (ang > 0.04) t = 'Turning left'; else if (ang < -0.04) t = 'Turning right';
    sub = `${fmt(lin)} m/s · ${fmt(ang * 57.2958, 0)}°/s · nearest obstacle ${Number.isFinite(S.sec.min) ? fmt(S.sec.min) + ' m' : 'none in range'}`;
  }
  $('#heroState').textContent = t; $('#heroSub').textContent = sub;
  $('#sceneEmpty').hidden = ros.want;
}

function updatePoseCard() {
  const deg = wrap(S.pose.yaw) * 57.2958;
  $('#poseX').textContent = fmt(S.pose.x); $('#poseY').textContent = fmt(S.pose.y);
  $('#poseYaw').textContent = fmt(deg, 0); $('#poseDist').textContent = fmt(S.travelled, 1);
  $('#needle').setAttribute('transform', `translate(60 60) rotate(${(-deg).toFixed(1)})`);
  $('#valLin').textContent = fmt(S.vel.lin); $('#valAng').textContent = fmt(S.vel.ang);
}

function updateSectors() {
  const stop = cfg.stopDist, near = cfg.stopDist + cfg.slowDist;
  $$('.sector').forEach(li => {
    const d = S.sec[li.dataset.k], has = !!S.scan;
    const state = !has ? 'none' : d <= stop ? 'close' : d < near ? 'near' : 'clear';
    li.dataset.state = state === 'close' ? 'blocked' : state === 'near' ? 'slow' : 'clear';
    $('.s-val', li).textContent = !has ? '–' : Number.isFinite(d) ? `${fmt(d)} m` : '3.5+ m';
    $('.s-tag', li).textContent = !has ? '–' : state === 'close' ? 'Close' : state === 'near' ? 'Near' : 'Clear';
    $('.bar i', li).style.width = !has ? '0%' : Number.isFinite(d) ? `${clamp(d / 3.5, 0.02, 1) * 100}%` : '100%';
  });
}

function updateChips() {
  const sc = S.scan, r = ros.rx.get('/scan');
  $('#chipPoints').textContent = sc ? `${sc.valid} of ${sc.n} points` : '– points';
  $('#chipRate').textContent = r && r.hz ? `${r.hz} Hz` : '– Hz';
  $('#chipRange').textContent = sc ? `range ${fmt(sc.hi, 1)} m` : 'range –';
}

function uiTick() {
  updateHero();
  if (S.view === 'live') {
    updatePoseCard(); updateSectors(); updateChips(); linChart.draw(); angChart.draw();
    if (S.logDirty) { renderLog(); S.logDirty = false; }
  }
}
setInterval(uiTick, 100);

/* ---------------------------------------------------------------------
   8. Topics view
   Topics are sorted into groups by what they carry, with a one-line
   explanation for the well-known TurtleBot3 ones.
   --------------------------------------------------------------------- */
const TOPIC_GROUPS = [['sensors', 'Sensors'], ['motion', 'Motion'], ['frames', 'Frames'], ['system', 'System'], ['actions', 'Actions'], ['other', 'Other']];
const TOPIC_INFO = {
  '/scan': 'LiDAR: distance to the nearest object in 360 directions',
  '/imu': 'Turning speed and acceleration of the robot body',
  '/battery_state': 'Battery voltage, current and charge',
  '/odom': 'Where the robot thinks it is, from its wheel movement',
  '/cmd_vel': 'Speed commands sent to the wheels',
  '/joint_states': 'Angle and speed of each wheel',
  '/tf': 'How the robot\'s parts and the world are positioned relative to each other',
  '/tf_static': 'The fixed positions of the parts on the robot body',
  '/robot_description': 'The robot model (URDF): its parts and joints',
  '/rosout': 'Log messages from every node',
  '/parameter_events': 'Announces when a node parameter changes',
  '/clock': 'Simulation time (Gazebo)',
};
function topicGroup(t) {
  const n = t.name, ty = (t.type || '').replace('/msg/', '/');
  if (/\/_action\//.test(n) || /^action_msgs\//.test(ty)) return 'actions';
  if (/^sensor_msgs\/(LaserScan|Imu|BatteryState|Image|CompressedImage|CameraInfo|PointCloud2?|Range|MagneticField|Illuminance|Temperature|NavSatFix)$/.test(ty)) return 'sensors';
  if (/^(nav_msgs\/Odometry|geometry_msgs\/Twist|geometry_msgs\/TwistStamped|sensor_msgs\/JointState)$/.test(ty) || /(^|\/)(cmd_vel|odom)$/.test(n)) return 'motion';
  if (/^tf2_msgs\//.test(ty) || n === '/robot_description') return 'frames';
  if (/^(rcl_interfaces|rosgraph_msgs|diagnostic_msgs)\//.test(ty)) return 'system';
  return 'other';
}
S.topicGroup = 'all';
function renderTopicCats() {
  const box = $('#topicCats'); box.textContent = '';
  const count = k => S.topics.filter(t => k === 'all' || topicGroup(t) === k).length;
  [['all', 'All'], ...TOPIC_GROUPS].forEach(([k, label]) => {
    const n = count(k); if (k !== 'all' && !n) return;
    const b = document.createElement('button'); b.className = 'chip hist'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(S.topicGroup === k));
    b.append(label + ' ');
    const sm = document.createElement('small'); sm.textContent = n; b.appendChild(sm);
    b.addEventListener('click', () => { S.topicGroup = k; renderTopics(); });
    box.appendChild(b);
  });
}
function renderTopics() {
  const f = ($('#topicFilter').value || '').toLowerCase();
  if (S.topicGroup !== 'all' && !S.topics.some(t => topicGroup(t) === S.topicGroup)) S.topicGroup = 'all';
  renderTopicCats();
  const rows = S.topics.filter(t => (S.topicGroup === 'all' || topicGroup(t) === S.topicGroup) && (!f || t.name.toLowerCase().includes(f) || t.type.toLowerCase().includes(f)));
  const body = $('#topicBody'); body.textContent = '';
  let lastGroup = null;
  const order = k => TOPIC_GROUPS.findIndex(g => g[0] === k);
  rows.sort((a, b) => order(topicGroup(a)) - order(topicGroup(b)) || a.name.localeCompare(b.name));
  for (const t of rows) {
    const g = topicGroup(t);
    if (S.topicGroup === 'all' && g !== lastGroup) {
      lastGroup = g;
      const hr = document.createElement('tr'); hr.className = 'grp';
      const hd = document.createElement('td'); hd.colSpan = 3; hd.textContent = TOPIC_GROUPS.find(x => x[0] === g)[1];
      hr.appendChild(hd); body.appendChild(hr);
    }
    const tr = document.createElement('tr'); tr.dataset.topic = t.name; tr.tabIndex = 0;
    tr.setAttribute('aria-selected', String(!!S.insp && S.insp.name === t.name));
    const a = document.createElement('td'); a.className = 't-name'; a.textContent = t.name;
    if (ros.subs.has(t.name) && !(S.insp && S.insp.name === t.name)) { const u = document.createElement('span'); u.className = 'tag-used'; u.textContent = 'in use'; a.appendChild(u); }
    if (TOPIC_INFO[t.name]) { const d = document.createElement('span'); d.className = 't-desc'; d.textContent = TOPIC_INFO[t.name]; a.appendChild(d); }
    const b = document.createElement('td'); b.className = 't-type'; b.textContent = t.type;
    const c = document.createElement('td'); c.className = 'r'; c.dataset.rate = t.name; c.textContent = rateText(t.name);
    tr.append(a, b, c);
    const pick = () => inspect(t);
    tr.addEventListener('click', pick); tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    body.appendChild(tr);
  }
  $('#topicCount').textContent = S.topics.length ? `${rows.length} of ${S.topics.length}` : '–';
  $('#topicEmpty').hidden = rows.length > 0;
  $('#topicEmpty').textContent = S.topics.length ? 'No topic matches that filter.' : (ros.state === 'open' ? 'No topics found. Is rosapi running?' : 'Connect to list the topics your robot publishes.');
}
function rateText(name) { const r = ros.rx.get(name); return ros.subs.has(name) ? `${r ? r.hz : 0} Hz` : '–'; }
setInterval(() => {
  if (S.view !== 'topics') return;
  $$('#topicBody td[data-rate]').forEach(td => { td.textContent = rateText(td.dataset.rate); });
  if (S.insp) $('#inspMeta').textContent = `${S.insp.type} · ${rateText(S.insp.name)}${S.insp.paused ? ' · paused' : ''}`;
}, 1000);

function summarize(v) {
  if (Array.isArray(v)) {
    if (v.length <= 12) return v.map(summarize);
    const head = v.slice(0, 4).map(x => typeof x === 'number' ? +x.toFixed(3) : typeof x === 'object' && x ? '{…}' : x).join(', ');
    return `[${v.length} items] ${head}, …`;
  }
  if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = summarize(v[k]); return o; }
  return typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v;
}
function renderInsp() {
  if (!S.insp || !S.insp.last) return;
  $('#inspBody').textContent = JSON.stringify(summarize(S.insp.last), null, 2);
}
function inspectSub(insp) { insp.unsub = ros.subscribe(insp.name, insp.type, m => { insp.last = m; if (!insp.paused) renderInsp(); }, { throttle: 250, queue: 1 }); }
function inspectPause() { if (S.insp && S.insp.unsub) { S.insp.unsub(); S.insp.unsub = null; } }
function inspectResume() { if (S.insp && !S.insp.unsub) inspectSub(S.insp); }
function inspect(t) {
  if (S.insp && S.insp.unsub) S.insp.unsub();
  const insp = S.insp = { name: t.name, type: t.type, last: null, paused: false, unsub: null };
  inspectSub(insp);
  $('#inspTitle').textContent = t.name; $('#inspMeta').textContent = t.type; $('#inspPause').textContent = 'Pause';
  $('#inspBody').textContent = 'Waiting for the next message…\n(Latched or rarely published topics may take a while.)';
  renderTopics();
}
$('#topicFilter').addEventListener('input', renderTopics);
$('#topicRefresh').addEventListener('click', () => refreshTopics().catch(() => toast('Could not read the topic list')));
$('#inspPause').addEventListener('click', () => { if (!S.insp) return; S.insp.paused = !S.insp.paused; $('#inspPause').textContent = S.insp.paused ? 'Resume' : 'Pause'; if (!S.insp.paused) renderInsp(); });
$('#inspCopy').addEventListener('click', () => { if (S.insp && S.insp.last) { copyText(JSON.stringify(S.insp.last, null, 2)); toast('Copied the latest message'); } else toast('No message to copy yet'); });

/* ---------------------------------------------------------------------
   9. Settings, view switching, start-up
   --------------------------------------------------------------------- */
const viewHooks = {};   // extra pages (panels.js, services.js ...) register a function here; it runs when their view is shown
const VIEWS = { live: ['Live', 'TurtleBot3 Burger · ROS 2 Jazzy'], topics: ['Topics', 'Everything your robot publishes'] };
function setView(v) {
  if (!VIEWS[v]) v = 'live';
  if (S.view === 'live' && v !== 'live') Drive.stopAll(true);
  S.view = v;
  Feeds.sync();                                                   // listen only to what this page needs
  if (S.insp) { if (v === 'topics') inspectResume(); else inspectPause(); }   // the inspector listens only while its page is open
  $$('.view').forEach(el => { el.hidden = el.id !== 'view-' + v; });
  $$('.rail-btn[data-view]').forEach(b => { if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('#viewTitle').textContent = VIEWS[v][0]; $('#viewSub').textContent = VIEWS[v][1];
  history.replaceState(null, '', location.pathname + location.search + '#' + v);
  if (viewHooks[v]) viewHooks[v]();
  if (v === 'topics') { renderTopics(); if (S.connected && !S.topics.length) refreshTopics().catch(() => {}); }
  S.dirty = true;
}
$$('.rail-btn[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));

function openSettings(open) { $('#settings').hidden = !open; $('#scrim').hidden = !open; if (open) $('#setUrl').focus(); }
$('#settingsBtn').addEventListener('click', () => openSettings(true));
$('#settingsClose').addEventListener('click', () => openSettings(false));
$('#scrim').addEventListener('click', () => openSettings(false));
addEventListener('keydown', e => { if (e.key === 'Escape') openSettings(false); });

/* "192.168.64.2" -> "ws://192.168.64.2:9090" (adds ws:// and rosbridge's port when they are missing); '' if it is not an address */
function normUrl(u) {
  u = (u || '').trim(); if (!u) return '';
  if (!/^wss?:\/\//i.test(u)) u = 'ws://' + u;
  if (!/:\d+(\/|$)/.test(u.replace(/^wss?:\/\//i, ''))) u += ':9090';
  return /^wss?:\/\/[^\s/?#]+(\/[^\s]*)?$/i.test(u) ? u : '';
}
function takeUrl(sel = '#setUrl') {
  const u = normUrl($(sel).value);
  if (!u) { toast('Type the robot\'s IP, for example 192.168.64.2'); $(sel).focus(); return false; }
  cfg.url = u; $('#setUrl').value = u; $('#emptyUrl').value = hostOf(u); saveCfg(); return true;
}
$('#connectBtn').addEventListener('click', () => {
  if (ros.want) return disconnect();
  if (cfg.demo) return connect(true);
  if ($('#emptyUrl').value.trim()) { if (takeUrl('#emptyUrl')) connect(false); return; }   // the address typed on the start screen
  setView('live'); $('#emptyUrl').focus(); toast('Type the robot\'s IP first, for example 192.168.64.2');
});
$('#setConnect').addEventListener('click', () => { if (takeUrl()) { connect(false); openSettings(false); } });
$('#setDemo').addEventListener('click', () => { connect(true); openSettings(false); });
$('#emptyForm').addEventListener('submit', e => { e.preventDefault(); if (takeUrl('#emptyUrl')) connect(false); });
$('#emptyDemo').addEventListener('click', () => connect(true));

function bindSlider(id, outId, key, unit, dec) {
  const el = $(id), out = $(outId);
  el.value = cfg[key];
  const paint = () => { out.textContent = `${(+el.value).toFixed(dec)} ${unit}`; };
  el.addEventListener('input', () => { cfg[key] = +el.value; saveCfg(); paint(); S.dirty = true; });
  paint();
}
bindSlider('#linMax', '#linOut', 'linMax', 'm/s', 2);
bindSlider('#angMax', '#angOut', 'angMax', 'rad/s', 2);
bindSlider('#stopDist', '#stopOut', 'stopDist', 'm', 2);
bindSlider('#slowDist', '#slowOut', 'slowDist', 'm', 2);
$('#guardToggle').checked = cfg.guard;
$('#guardToggle').addEventListener('change', e => { cfg.guard = e.target.checked; saveCfg(); S.dirty = true; if (!cfg.guard) toast('Safety guard off: obstacles will not slow the robot'); Drive.note({ state: 'ok' }, false); });
$('#setUrl').value = cfg.url;
$('#emptyUrl').value = cfg.url === 'ws://localhost:9090' ? '' : hostOf(cfg.url);   // the first time the box is empty, with an example
$('#watchAllToggle').checked = cfg.watchAll;
$('#watchAllToggle').addEventListener('change', e => { cfg.watchAll = e.target.checked; saveCfg(); Feeds.sync(); S.dirty = true; });

/* compass ticks */
(() => {
  const g = $('#compassTicks'); let html = '';
  for (let i = 0; i < 24; i++) {
    const a = i * 15 * Math.PI / 180, long = i % 6 === 0, r1 = 52, r2 = long ? 44 : 48;
    html += `<line class="c-tick" x1="${60 + Math.cos(a) * r1}" y1="${60 - Math.sin(a) * r1}" x2="${60 + Math.cos(a) * r2}" y2="${60 - Math.sin(a) * r2}"/>`;
  }
  g.innerHTML = html;
})();

/* keep canvases crisp when the window changes */
const ro = new ResizeObserver(() => { S.dirty = true; });
[sceneCv, $('#chartLin'), $('#chartAng')].forEach(el => ro.observe(el));

/* one animation loop: redraw only when something changed */
(function frame() {
  if (S.dirty) { S.dirty = false; if (S.view === 'live') drawScene(); }
  requestAnimationFrame(frame);
})();

attachData();
updatePill(); renderLog();
const VIEW_ALIAS = { tools: 'publish', nodes: 'params', actions: 'services', speed: 'live' };   // older / friendlier names (Actions now live on Services; the Speed page was removed)
const wantedView = (raw => VIEW_ALIAS[raw] || raw)((location.hash || '').slice(1) || params.get('view') || 'live');   // remembered: setView rewrites the address
setView(wantedView);
if (linkedRobot && !params.has('demo')) toast('Connecting to ' + hostOf(cfg.url) + ' from the link you opened.', 4200);
else if (servedByRobot) toast('Connecting to the robot this page came from (' + hostOf(cfg.url) + ').', 4200);
if (params.has('demo')) connect(true);
else if (cfg.auto) connect(cfg.demo);

window.TB3 = { ros, S, cfg, Drive };    // handy in the browser console while learning
