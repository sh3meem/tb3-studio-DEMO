/* =====================================================================
   health.js  -  fault detection and the Health page

   RULES (this file, runs in the page, no server, no outside service).
   Twice a second a list of small rules looks at the live data and says
   "this is wrong, and here is the evidence". A rule has to keep being true
   for a moment before it counts (no flicker) and has to stay false for a
   moment before it clears. Some faults hide others: if every sensor went
   quiet, you get one "No data from the robot", not five.

   The rules only judge fresh data, so they run while a page that feeds them is
   open (Live, Health), or in the background if the visitor
   asked for that. See "Feeds" in app.js.

   Loads after panels.js.
   ===================================================================== */

(() => {
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const clip = (t, n) => { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const secs = ms => (ms < 1500 ? 'just now' : ms < 90000 ? Math.round(ms / 1000) + ' s' : Math.round(ms / 60000) + ' min');
  const clockText = t => new Date(t).toLocaleTimeString([], { hour12: false });
  const SEV_RANK = { crit: 3, warn: 2, info: 1 };
  const SEV_WORD = { crit: 'Fault', warn: 'Warning', info: 'Notice' };

  const F = {
    active: new Map(),         // id -> fault that is currently confirmed
    pending: new Map(),        // id -> {first, last}: seen, but not long enough to count yet
    history: [],               // faults that came and went
    cmd: null,                 // last velocity command seen on /cmd_vel (from anyone)
    tClock: 0,        // when the simulation time last moved forward (from /clock)
    simT: null,
    notify: store.get('notify', false),
    sig: '',
  };
  Object.defineProperty(F, 'cmdSub', { get: () => Feeds.has('cmd') });   // true while /cmd_vel is being listened to

  /* ===================================================================
     1. The rules
     Each rule gets a context c and returns nothing, one fault, or a list.
     A fault: { id, group, sev: 'crit'|'warn'|'info', title, detail, hint,
                confirm?: ms before it counts, clear?: ms before it goes away,
                suppress?: [ids it explains] }
     =================================================================== */
  const LOG_PATTERNS = [
    { id: 'tf_time', sev: 'warn', within: 20000, re: /extrapolation into the (future|past)|timed out waiting for transform|message filter dropping message/i, title: 'Time or transform problem',
      hint: 'Check that every node uses use_sim_time:=True while Gazebo runs, and that robot_state_publisher is running. Mixed clocks are the usual cause.' },
  ];
  const matchesKnown = msg => LOG_PATTERNS.some(p => p.re.test(msg));

  const rules = [
    /* ---- link ---- */
    c => {
      const out = [];
      if (S.pingFail >= 2) out.push({ id: 'rosapi_silent', group: 'link', sev: 'info', confirm: 0, title: 'rosbridge is not answering service calls',
        detail: `${S.pingFail} pings in a row got no reply.`,
        hint: 'The WebSocket is open, but /rosapi does not answer. Check that rosbridge_server is still running (its terminal may show an error) and that the robot\'s computer is not frozen.' });
      if (S.lat > 300) out.push({ id: 'latency', group: 'link', sev: S.lat > 1000 ? 'crit' : 'warn', confirm: 6000, title: 'Slow link to the robot',
        detail: `A round trip takes ${Math.round(S.lat)} ms (normal on a local network: under 50 ms).`,
        hint: 'Driving and the safety guard react late on a slow link. Check the Wi-Fi, or the load on the robot\'s computer. Use small steps until it recovers.' });
      return out;
    },

    /* ---- data stopped ---- */
    c => {
      if (c.up < 5000) return null;                                  // a new connection gets a few seconds to deliver data
      const odomExp = !S.topics.length || S.topicSet.has('/odom'), scanExp = !S.topics.length || S.topicSet.has('/scan');
      const oStale = odomExp && c.age(S.tOdom) > 2000, sStale = scanExp && c.age(S.tScan) > 2000;
      const out = [];
      if (oStale && sStale && !(S.pingFail > 0)) {
        const clock = F.tClock ? (c.age(F.tClock) > 3000 ? ' The simulation time (/clock) has stopped too, so Gazebo looks paused or closed.' : ' The simulation time (/clock) still moves, so Gazebo runs but the robot nodes (drive, LiDAR) stopped publishing.') : '';
        out.push({ id: 'data_stopped', group: 'odom', sev: 'crit', confirm: 0, title: 'No data from the robot',
          detail: `Nothing on /odom or /scan for ${S.tOdom ? secs(c.age(S.tOdom)) : 'the whole connection'}, but rosbridge still answers.${clock}`,
          hint: 'Gazebo is probably paused or closed (check the play button in Gazebo), or the robot launch crashed. Check the terminal that runs it. The safety guard blocks driving while /scan is silent.',
          suppress: ['odom_stale', 'scan_stale', 'scan_rate', 'scan_degenerate', 'scan_blind', 'stuck', 'unexpected_motion'] });
      } else {
        if (oStale) out.push({ id: 'odom_stale', group: 'odom', sev: 'crit', confirm: 0, title: 'No odometry',
          detail: S.tOdom ? `/odom was last seen ${secs(c.age(S.tOdom))} ago.` : 'No /odom message has arrived since connecting.',
          hint: 'The position and speed shown are out of date. Check that the robot driver (turtlebot3 node, or the Gazebo diff-drive plugin) is running: ros2 topic hz /odom', suppress: ['stuck', 'unexpected_motion'] });
        if (sStale) out.push({ id: 'scan_stale', group: 'lidar', sev: 'crit', confirm: 0, title: 'No LiDAR data',
          detail: (S.tScan ? `/scan was last seen ${secs(c.age(S.tScan))} ago.` : 'No /scan message has arrived since connecting.') + ' The safety guard blocks driving until it returns.',
          hint: 'Check that the LiDAR node (or the Gazebo lidar sensor) is running: ros2 topic hz /scan', suppress: ['scan_rate', 'scan_degenerate', 'scan_blind'] });
      }
      return out;
    },
    c => {
      if (c.up < 5000 || !S.tScan || c.age(S.tScan) > 2000) return null;
      const hz = c.hz('/scan');
      if (hz > 0 && hz < 2) return { id: 'scan_rate', group: 'lidar', sev: 'warn', confirm: 4000, title: 'LiDAR is slow',
        detail: `/scan arrives at ${hz} Hz. A healthy TurtleBot3 publishes about 5 Hz.`,
        hint: 'The simulator or its computer may be overloaded (the real-time factor drops). Close other programs or lower the simulation load.' };
      return null;
    },

    /* ---- LiDAR quality ---- */
    c => {
      const sc = S.scan; if (!sc || c.age(sc.t) > 2000) return null;
      const lo = sc.lo || 0.12; let near = 0;
      for (let i = 0; i < sc.n; i++) { const v = sc.r[i]; if (v > 0 && v <= lo + 0.02) near++; }
      const out = [];
      if (near / sc.n >= 0.8) out.push({ id: 'scan_degenerate', group: 'lidar', sev: 'crit', confirm: 3000, title: 'LiDAR output looks broken',
        detail: `${near} of ${sc.n} beams report the sensor's minimum distance (${lo.toFixed(2)} m).`,
        hint: 'Almost every beam says "something is right here". Possible causes: the sensor is covered, the robot is stuck inside an object, or (in a virtual machine) Gazebo\'s lidar rendering is not working. Obstacle data can not be trusted until this clears.' });
      else if (sc.valid / sc.n < 0.02) out.push({ id: 'scan_blind', group: 'lidar', sev: 'warn', confirm: 5000, title: 'LiDAR sees nothing',
        detail: `Only ${sc.valid} of ${sc.n} beams returned an echo.`,
        hint: 'Open space beyond 3.5 m gives no echo, so this can be normal. If walls should be in range, the sensor may be covered or the simulator lidar is not rendering.' });
      return out;
    },

    /* ---- motion ---- */
    c => {
      if (!F.cmdSub || c.age(S.tOdom) > 2000) return null;
      const cmd = F.cmd, fresh = cmd && c.age(cmd.t) < 1000;
      const exp = fresh ? Math.abs(cmd.lin) + 0.15 * Math.abs(cmd.ang) : 0;       // how fast it should move (turning counted as a small speed)
      const act = Math.abs(S.vel.lin) + 0.15 * Math.abs(S.vel.ang);
      const out = [];
      if (exp > 0.05 && act < 0.25 * exp) out.push({ id: 'stuck', group: 'motion', sev: 'warn', confirm: 2500, title: 'Robot is not moving as commanded',
        detail: `Commanded ${cmd.lin.toFixed(2)} m/s and ${cmd.ang.toFixed(2)} rad/s, but odometry reports ${S.vel.lin.toFixed(2)} m/s and ${S.vel.ang.toFixed(2)} rad/s.`,
        hint: 'The robot may be blocked by an obstacle, the wheels may be slipping, the motors may be off, or Gazebo may be paused. Press Stop and look at the LiDAR view.' });
      if (exp < 0.01 && act > 0.06) out.push({ id: 'unexpected_motion', group: 'motion', sev: 'warn', confirm: 3000, title: 'Robot moves without a command',
        detail: `Odometry says ${S.vel.lin.toFixed(2)} m/s and ${S.vel.ang.toFixed(2)} rad/s, but nothing recent was sent to /cmd_vel${cmd ? ` (last command ${secs(c.age(cmd.t))} ago)` : ''}.`,
        hint: 'Another node may be driving it, or the last command was never zeroed and the robot keeps rolling. Press Stop. If it keeps moving, check ros2 topic echo /cmd_vel.' });
      return out;
    },
    c => (S.jump && c.now - S.jump.t < 15000
      ? { id: 'odom_jump', group: 'motion', sev: 'warn', confirm: 0, clear: 500, title: 'Position jumped',
          detail: `The reported position changed by ${S.jump.d.toFixed(1)} m in one step.`,
          hint: 'The simulation was probably reset, or odometry was reset. The trail from before the jump no longer matches the robot.' }
      : null),

    /* ---- battery ---- */
    c => {
      const b = S.battery; if (!b || b.pct == null || c.age(b.t) > 15000) return null;
      if (b.pct < 0.1) return { id: 'battery_low', group: 'battery', sev: 'crit', confirm: 3000, title: 'Battery almost empty', detail: `${Math.round(b.pct * 100)}% left${b.volts ? ` (${b.volts.toFixed(2)} V)` : ''}.`, hint: 'Stop driving and recharge now. A very low voltage can reset the robot or corrupt data.' };
      if (b.pct < 0.2) return { id: 'battery_low', group: 'battery', sev: 'warn', confirm: 3000, title: 'Battery low', detail: `${Math.round(b.pct * 100)}% left${b.volts ? ` (${b.volts.toFixed(2)} V)` : ''}.`, hint: 'Finish what you are doing and recharge soon.' };
      return null;
    },

    /* ---- topics that must exist ---- */
    c => {
      if (!S.topics.length || c.up < 8000) return null;
      return ['/odom', '/scan'].filter(t => !S.topicSet.has(t)).map(t => ({ id: 'topic_missing' + t, group: t === '/odom' ? 'odom' : 'lidar', sev: 'crit', confirm: 2000,
        title: `${t} is not published`, detail: `${t} is not in the robot's topic list.`,
        hint: `Start the node that publishes ${t} (for Gazebo: the turtlebot3_gazebo launch). List topics with: ros2 topic list`, suppress: t === '/odom' ? ['odom_stale'] : ['scan_stale'] }));
    },

    /* ---- known problems recognised from /rosout ---- */
    c => {
      const out = [];
      for (const p of LOG_PATTERNS) {
        const hit = S.logs.find(l => c.now - l.t < p.within && p.re.test(l.msg));
        if (hit) out.push({ id: p.id, group: 'log', sev: p.sev, confirm: 0, clear: 5000, title: p.title, detail: `${hit.name}: ${clip(hit.msg, 150)}`, hint: p.hint });
      }
      return out;
    },

    /* ---- error messages in the robot log ---- */
    c => {
      const errs = S.logs.filter(l => l.lvl >= 40 && c.now - l.t < 30000 && !matchesKnown(l.msg));
      if (!errs.length) return null;
      const last = errs[0];
      return { id: 'log_errors', group: 'log', sev: 'warn', confirm: 0, clear: 8000, title: errs.length > 1 ? `${errs.length} error messages in the robot log` : 'Error message in the robot log',
        detail: `${last.name}: ${clip(last.msg, 160)}`, hint: 'The node name tells you which part reported it. Open the Robot log on the Live view for the full list.' };
    },
  ];

  const GROUPS = [
    ['link', 'Connection'], ['odom', 'Odometry'], ['lidar', 'LiDAR'], ['motion', 'Motion'],
    ['battery', 'Battery'], ['log', 'Robot log'],
  ];

  /* ===================================================================
     The engine
     =================================================================== */
  function makeCtx() {
    const now = Date.now(), conn = ros.state === 'open';
    // "up" = how long the data has been flowing: since the connection, or since we started listening, whichever is later
    return { now, conn, up: conn ? Math.min(now - (S.connectedAt || now), now - (S.watchSince || now)) : 0, age: t => (t ? now - t : Infinity), hz: n => { const r = ros.rx.get(n); return r ? r.hz : 0; } };
  }

  function tick() {
    const c = makeCtx();
    if (!c.conn || !Feeds.watching()) {  // nothing to judge while disconnected, or while the feeds are switched off
      if (F.active.size || F.pending.size) { F.active.clear(); F.pending.clear(); }
      render(c); return;
    }
    const found = new Map(), hide = new Set();
    for (const rule of rules) {
      let r = null; try { r = rule(c); } catch (e) { /* a broken rule must never stop the others */ }
      (Array.isArray(r) ? r : r ? [r] : []).forEach(f => { found.set(f.id, f); (f.suppress || []).forEach(x => hide.add(x)); });
    }
    hide.forEach(id => found.delete(id));

    for (const [id, f] of found) {
      const p = F.pending.get(id) || { first: c.now }; p.last = c.now; F.pending.set(id, p);
      const act = F.active.get(id);
      if (act) Object.assign(act, f, { last: c.now });
      else if (c.now - p.first >= (f.confirm == null ? 1500 : f.confirm)) { const a = Object.assign({}, f, { since: c.now, last: c.now }); F.active.set(id, a); announce(a); }
    }
    for (const [id, p] of F.pending) if (!found.has(id) && !F.active.has(id) && c.now - p.last > 800) F.pending.delete(id);   // vanished before it counted
    for (const [id, a] of F.active) {
      if (found.has(id) || c.now - a.last <= (a.clear == null ? 3000 : a.clear)) continue;
      F.active.delete(id); F.pending.delete(id);
      if (a.last - a.since >= 3000) { F.history.unshift({ id, sev: a.sev, title: a.title, start: a.since, end: a.last }); F.history.length = Math.min(F.history.length, 30); }
    }
    render(c);
  }

  function announce(f) {
    if (f.sev === 'info') return;
    toast(`${SEV_WORD[f.sev]}: ${f.title}`, 4500);
    if (F.notify && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification('TB3 Studio: ' + f.title, { body: f.detail, tag: f.id }); } catch (e) { /* not allowed here */ }
    }
  }

  const worst = list => list.reduce((w, f) => (SEV_RANK[f.sev] > SEV_RANK[w] ? f.sev : w), 'info');
  const sorted = () => [...F.active.values()].sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev] || a.since - b.since);

  /* ===================================================================
     Showing it
     =================================================================== */
  function overall(c) {
    const act = sorted(), serious = act.filter(f => f.sev !== 'info');
    if (!c.conn) return { state: 'idle', pill: 'Health', hero: 'Not monitoring', sub: 'Connect to the robot to start the health checks.' };
    if (!Feeds.watching()) return { state: 'idle', pill: 'Health off', hero: 'Not watching right now', sub: 'The checks need live data, so they run while Live or Health is open. Turn on "Keep checking health on every page" in Settings to watch all the time.' };
    if (serious.length) {
      const w = worst(serious), n = serious.length;
      return { state: w, pill: w === 'crit' ? (n > 1 ? `${n} issues` : 'Fault') : (n > 1 ? `${n} warnings` : 'Warning'), hero: n === 1 ? '1 issue needs attention' : `${n} issues need attention`, sub: serious[0].title };
    }
    if (c.up < 5000 && !S.tOdom) return { state: 'idle', pill: 'Checking', hero: 'Checking…', sub: 'Waiting for the first data from the robot.' };
    return { state: 'ok', pill: 'Healthy', hero: 'All checks passing', sub: 'The health checks run twice a second.' };
  }

  function groupState(g, c) {
    const act = sorted().filter(f => f.group === g);
    if (!c.conn) return ['idle', 'Not connected'];
    const stopped = F.active.get('data_stopped');
    if (stopped && (g === 'lidar' || g === 'motion')) return [stopped.sev, 'No data from the robot'];
    if (act.length) return [worst(act), act[0].title];
    switch (g) {
      case 'odom': return S.tOdom ? ['ok', 'Receiving /odom'] : ['idle', 'No data yet'];
      case 'lidar': return S.tScan ? ['ok', `${c.hz('/scan')} Hz, ${S.scan ? S.scan.valid : 0} echoes`] : ['idle', 'No data yet'];
      case 'motion': return F.cmdSub && S.tOdom ? ['ok', 'Matches the commands'] : ['idle', 'No data yet'];
      case 'battery': return S.battery && S.battery.pct != null ? ['ok', `${Math.round(S.battery.pct * 100)}%`] : ['idle', 'Not published'];
      case 'link': return ['ok', S.lat != null ? `${Math.round(S.lat)} ms` : 'Connected'];
      default: return ['ok', 'Nothing to report'];
    }
  }

  function render(c) {
    const o = overall(c);
    const pill = $('#healthPill'); pill.dataset.state = o.state; $('#healthText').textContent = o.pill;
    if (S.view !== 'health') return;
    $('#healthHero').textContent = o.hero; $('#healthSub').textContent = o.sub; $('#healthCard').dataset.state = o.state;

    // fault list: rebuild only when something changed, so buttons keep focus
    const act = sorted(), sig = act.map(f => f.id + f.sev + f.detail).join('|');
    const list = $('#faultList');
    if (sig !== F.sig) {
      F.sig = sig; list.textContent = '';
      act.forEach(f => list.appendChild(faultCard(f)));
    }
    $$('#faultList [data-since]').forEach(n => { const f = F.active.get(n.dataset.since); if (f) n.textContent = 'for ' + secs(c.now - f.since); });
    $('#faultEmpty').hidden = act.length > 0;
    $('#faultEmpty').textContent = c.conn ? 'No faults right now.' : 'Connect to the robot to see its health.';

    const grid = $('#groupGrid'); if (!grid.children.length) GROUPS.forEach(([g, name]) => { const d = el('div', 'gtile'); d.dataset.g = g; d.append(el('span', 'gdot'), el('b', null, name), el('small')); grid.appendChild(d); });
    GROUPS.forEach(([g]) => { const d = grid.querySelector(`[data-g="${g}"]`), [st, txt] = groupState(g, c); d.dataset.state = st; d.querySelector('small').textContent = txt; });

    $('#demoFaultCard').hidden = !(ros.demo && c.conn);
  }

  function faultCard(f) {
    const card = el('article', 'fault'); card.dataset.sev = f.sev;
    const top = el('div', 'fault-top');
    top.append(el('span', 'sev', SEV_WORD[f.sev]), el('h4', null, f.title), (() => { const s = el('span', 'muted'); s.dataset.since = f.id; s.textContent = 'for ' + secs(Date.now() - f.since); return s; })());
    const hint = el('p', 'fault-hint'); hint.append(el('b', null, 'What to check: '), document.createTextNode(f.hint));
    card.append(top, el('p', 'fault-detail', f.detail), hint);
    return card;
  }

  function renderHistory() {
    const ul = $('#faultHist'); ul.textContent = '';
    F.history.slice(0, 8).forEach(h => {
      const li = el('li'); li.dataset.sev = h.sev;
      li.append(el('span', 'hdot'), el('span', 'ht', h.title), el('span', 'muted', `${clockText(h.start)} · ${secs(h.end - h.start)}`));
      ul.appendChild(li);
    });
    $('#histEmpty').hidden = F.history.length > 0;
  }
  setInterval(() => { if (S.view === 'health') renderHistory(); }, 2000);

  /* ===================================================================
     Wiring
     =================================================================== */
  const onCmd = m => { const tw = (m && m.twist) || m || {}; const l = tw.linear || {}, a = tw.angular || {}; F.cmd = { lin: l.x || 0, ang: a.z || 0, t: Date.now() }; };
  // Gazebo keeps sending /clock while paused, but the time inside stops: only count it when the time changes
  const onClock = m => { const t = m && m.clock ? m.clock.sec + m.clock.nanosec / 1e9 : null; if (t !== F.simT) { F.simT = t; F.tClock = Date.now(); } };
  // /cmd_vel and /clock feed the "stuck" and "simulator paused" rules; they only run while a page that checks health is open
  const WATCH = ['health'];
  Feeds.add('cmd', '/cmd_vel', () => { const t = S.topics.find(x => x.name === '/cmd_vel'); return t ? t.type : null; }, onCmd, { throttle: 100, queue: 1 }, WATCH, true);
  Feeds.add('clock', '/clock', () => (S.topicSet.has('/clock') ? 'rosgraph_msgs/msg/Clock' : null), onClock, { throttle: 500, queue: 1 }, WATCH, true);

  const prevTopics = window.onTopicsRefreshed;
  window.onTopicsRefreshed = () => { if (prevTopics) prevTopics(); Feeds.sync(); };
  const prevReset = window.resetPanels;
  window.resetPanels = () => { if (prevReset) prevReset(); F.active.clear(); F.pending.clear(); F.cmd = null; F.tClock = 0; F.simT = null; F.sig = ''; S.battery = null; S.jump = null; if (S.view === 'health') $('#faultList').textContent = ''; };
  setInterval(() => { if (ros.state === 'open') refreshTopics().catch(() => {}); }, 20000);   // notice topics that appear or disappear

  VIEWS.health = ['Health', 'Fault detection'];
  viewHooks.health = () => { F.sig = ''; renderHistory(); render(makeCtx()); };

  $('#healthPill').addEventListener('click', () => setView('health'));
  $('#notifyToggle').checked = F.notify;
  $('#notifyToggle').addEventListener('change', async e => {
    F.notify = e.target.checked; store.set('notify', F.notify); Feeds.sync();
    if (F.notify && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (err) { /* ignore */ } }
    if (F.notify && (!('Notification' in window) || Notification.permission === 'denied')) toast('The browser blocked notifications. You can still see faults in the page.');
  });
  $$('#demoFaultRow [data-fault]').forEach(b => b.addEventListener('click', () => {
    if (!ros.demo || !ros.sock || !ros.sock.server) return;
    ros.sock.server.inject(b.dataset.fault); toast(b.dataset.fault === 'clear' ? 'Demo faults cleared' : 'Demo fault switched on: ' + b.textContent);
  }));

  setInterval(tick, 500);
  tick(); renderHistory();
  window.TB3Faults = { F, rules, tick };      // for the browser console while learning
  if (wantedView === 'health' && S.view !== 'health') setView('health');
  Feeds.sync();
})();
