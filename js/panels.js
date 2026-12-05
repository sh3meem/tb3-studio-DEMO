/* =====================================================================
   panels.js  -  the panels that sit beside the live view

     1. Battery      a card on the Live page            (/battery_state)
     2. Publish      send one message to any topic
     3. Nodes        the programs on the robot (grouped, with a plain line each),
                     what each one sends / listens to, and its settings (read and change)
     4. Graph        which node talks to which topic

   (Services and Actions live in services.js.)

   This file loads AFTER app.js, so it can use app.js's helpers ($, S, ros,
   toast, cfg, setView ...). It only talks to the robot through rosbridge:
     - topics            ros.subscribe / ros.publish
     - rosapi services   /rosapi/nodes, /rosapi/node_details, /rosapi/message_details ...
     - ROS 2 parameter services that every node already has:
         <node>/list_parameters  /get_parameters  /describe_parameters  /set_parameters
   ===================================================================== */

(() => {
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const pretty = v => JSON.stringify(v, null, 2);
  const clockText = () => new Date().toLocaleTimeString([], { hour12: false });
  const asName = n => (n && n[0] !== '/' ? '/' + n : n);
  const errText = e => (e && e.message) || String(e);

  /* Run an async function over a list, a few at a time (don't flood rosapi). */
  async function mapLimit(items, limit, fn) {
    const out = new Array(items.length); let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }

  /* ===================================================================
     1. Battery
     =================================================================== */
  const bat = { seen: false };

  function paintBattery(pct, volts, amps, note, tone) {
    $('#batPct').textContent = pct == null ? '–' : Math.round(pct * 100);
    $('#batFill').style.width = pct == null ? '0%' : Math.round(pct * 100) + '%';
    $('#batGauge').dataset.tone = tone || '';
    $('#batV').textContent = volts == null ? '–' : volts.toFixed(2);
    $('#batA').textContent = amps == null ? '–' : amps.toFixed(2);
    $('#batNote').textContent = note;
  }

  function onBattery(m) {
    bat.seen = true;
    const volts = Number.isFinite(m.voltage) ? m.voltage : null;
    const amps = Number.isFinite(m.current) ? m.current : null;
    let pct = Number.isFinite(m.percentage) ? m.percentage : null;
    let note = 'Reported by the robot';
    if (pct != null && pct > 1.5) pct /= 100;                    // some drivers send 0-100
    if (pct == null && volts != null) {                          // no percentage: estimate from a 3-cell pack (10.0 V empty, 12.6 V full)
      pct = Math.min(1, Math.max(0, (volts - 10.0) / 2.6));
      note = 'Estimated from the voltage (the robot sent no percentage)';
    }
    const tone = pct == null ? '' : pct < 0.2 ? 'crit' : pct < 0.4 ? 'warn' : 'ok';
    if (pct != null && pct < 0.2) note = 'Low battery. Recharge soon.';
    S.battery = { pct, volts, amps, t: Date.now() };
    paintBattery(pct, volts, amps, note, tone);
    S.dirty = true;
  }

  function startBattery() {
    const t = S.topics.find(x => x.name === '/battery_state');
    if (t) {
      if (!bat.fed) {   // registered once; runs only while a page that shows or checks the battery is open
        bat.fed = true;
        Feeds.add('battery', '/battery_state', () => { const x = S.topics.find(y => y.name === '/battery_state'); return x ? x.type : null; }, onBattery, { throttle: 1000, queue: 1 }, ['live', 'health'], true);
      }
      Feeds.sync(); return;
    }
    bat.seen = false;
    paintBattery(null, null, null, S.connected ? "This robot doesn't publish /battery_state. A real TurtleBot3 does; the Gazebo model may not." : 'Connect to see the battery.', '');
  }

  /* ===================================================================
     2. Publish a message
     =================================================================== */
  const PRIM_NUM = /^(byte|char|octet|float|float32|float64|double|u?int(8|16|32|64))$/;
  const norm = t => (t || '').replace('/msg/', '/').replace('/srv/', '/');

  /* Build an example JSON value for a message type from rosapi's typedefs. */
  function templateFor(type, defs, depth = 0) {
    const want = norm(type);
    const td = defs.find(d => norm(d.type) === want || norm(d.type) === want + '_Request');
    if (!td || depth > 5) return {};
    const out = {};
    (td.fieldnames || []).forEach((name, i) => {
      let ft = (td.fieldtypes || [])[i] || '', arr = (td.fieldarraylen || [])[i];
      const seq = /^sequence<(.+)>$/.exec(ft);
      if (seq) { ft = seq[1]; arr = 0; }
      const br = /^(.*)\[\d*\]$/.exec(ft);
      if (br) { ft = br[1]; if (arr == null || arr < 0) arr = 0; }
      if (arr != null && arr >= 0) { out[name] = []; return; }
      if (ft === 'bool' || ft === 'boolean') out[name] = false;
      else if (ft === 'string' || ft === 'wstring') out[name] = '';
      else if (PRIM_NUM.test(ft)) out[name] = 0;
      else out[name] = templateFor(ft, defs, depth + 1);
    });
    return out;
  }

  async function fillTemplate(kind) {
    const isPub = kind === 'pub';
    const type = $(isPub ? '#pubType' : '#svcType').value.trim();
    const area = $(isPub ? '#pubJson' : '#svcJson');
    if (!type) { toast(isPub ? 'Pick a topic or type first' : 'Pick a service first'); return; }
    try {
      const v = await ros.callService(isPub ? '/rosapi/message_details' : '/rosapi/service_request_details', { type }, 4000);
      area.value = pretty(templateFor(type, v.typedefs || []));
    } catch (e) { toast("Couldn't build a template: " + errText(e)); }
  }

  /* ---- publish ---- */
  const isVelTopic = t => /(^|\/)cmd_vel(_[a-z]+)?$/.test(t);
  function velocityOf(msg) { const tw = (msg && msg.twist) || msg || {}; const l = tw.linear || {}, a = tw.angular || {}; return Math.abs(l.x || 0) + Math.abs(l.y || 0) + Math.abs(l.z || 0) + Math.abs(a.x || 0) + Math.abs(a.y || 0) + Math.abs(a.z || 0); }

  function setPubNote(text, tone) { const n = $('#pubNote'); n.textContent = text; n.dataset.tone = tone || ''; }

  function onPubTopicChange() {
    const name = $('#pubTopic').value.trim();
    const t = S.topics.find(x => x.name === name);
    if (t) $('#pubType').value = t.type;
    setPubNote(t ? '' : (name ? 'This topic is not on the robot yet. Type its message type, then publish to create it.' : ''), '');
  }

  function publishOnce() {
    const topic = asName($('#pubTopic').value.trim()), type = $('#pubType').value.trim();
    if (!ros || ros.state !== 'open') { setPubNote('Not connected.', 'crit'); return; }
    if (!topic || !type) { setPubNote('A topic and a message type are required.', 'crit'); return; }
    let msg;
    try { msg = JSON.parse($('#pubJson').value || '{}'); } catch (e) { setPubNote('The JSON is not valid: ' + e.message, 'crit'); return; }
    if (isVelTopic(topic)) {
      const speed = velocityOf(msg);
      if (speed > 0 && cfg.guard) { setPubNote('Blocked by the safety guard. A velocity sent from this form skips the live obstacle check, and the robot keeps moving until a zero arrives. Use the Drive pad, or switch the guard off in Settings.', 'crit'); return; }
      if (speed > 0) setPubNote('Sent. The robot keeps this velocity until you publish zeros.', 'warn');
    }
    const fresh = ros.adv.get(topic) !== type;
    if (fresh) ros.advertise(topic, type);
    setTimeout(() => {
      ros.publish(topic, msg);
      $('#pubChip').textContent = 'Sent ' + clockText(); $('#pubChip').dataset.tone = 'ok';
      if (!(isVelTopic(topic) && velocityOf(msg) > 0)) setPubNote('Published once to ' + topic + '.', 'ok');
    }, fresh ? 300 : 0);   // a brand-new publisher needs a moment to be noticed by subscribers
  }

  /* the topic list that the Topic box suggests */
  function fillTopicList() {
    const dl = $('#topicList'); dl.textContent = '';
    S.topics.forEach(t => { const o = el('option'); o.value = t.name; o.label = t.type; dl.appendChild(o); });
  }

  $('#pubTopic').addEventListener('change', onPubTopicChange);
  $('#pubTemplate').addEventListener('click', () => fillTemplate('pub'));
  $('#pubSend').addEventListener('click', publishOnce);

  /* shared with services.js, which loads right after this file */
  window.TB3Util = { el, pretty, asName, errText, mapLimit, fillTemplate, clockText };

  /* ===================================================================
     3. Nodes: the programs on the robot, what each one does, its settings
     =================================================================== */
  const P = { nodes: [], node: null, rows: [], loading: false, showStd: false, io: null };
  const HIDDEN_NODE = /_ros2cli|transform_listener_impl/;
  const TYPE_NAME = { 1: 'on / off', 2: 'whole number', 3: 'number', 4: 'text', 5: 'bytes', 6: 'on / off list', 7: 'number list', 8: 'number list', 9: 'text list' };
  const VALUE_KEY = { 1: 'bool_value', 2: 'integer_value', 3: 'double_value', 4: 'string_value', 5: 'byte_array_value', 6: 'bool_array_value', 7: 'integer_array_value', 8: 'double_array_value', 9: 'string_array_value' };
  const decode = pv => (VALUE_KEY[pv.type] ? pv[VALUE_KEY[pv.type]] : null);
  const encode = (type, val) => ({ type, [VALUE_KEY[type]]: val });

  /* One plain line per well-known node. group 'link' = the nodes that connect Studio, not the robot itself. */
  const NODE_INFO = [
    [/^\/turtlebot3_node$/, 'Drives the wheels; reads the IMU, wheel angles and battery'],
    [/(ld0?8|lds|hlds|laser|lidar|scan)/i, 'LiDAR driver: measures distances all around and sends /scan'],
    [/^\/robot_state_publisher$/, 'Sends the robot\'s shape and where each part is (/tf)'],
    [/^\/ros_gz_bridge$|^\/.*gz.*bridge/, 'Connects Gazebo to ROS 2: simulated sensors out, drive commands in'],
    [/diff_drive/, 'Turns drive commands into wheel speeds'],
    [/teleop/, 'Keyboard driving from a terminal'],
    [/(cartographer|slam|map_server|amcl|planner|controller_server|bt_navigator|nav2)/, 'Mapping or navigation'],
    [/^\/rosbridge_websocket$/, 'The link between the robot and TB3 Studio', 'link'],
    [/^\/rosapi/, 'Answers Studio\'s questions: which topics, nodes and services exist', 'link'],
  ];
  const nodeInfo = n => { const m = NODE_INFO.find(x => x[0].test(n)); return { text: m ? m[1] : '', group: m && m[2] === 'link' ? 'link' : 'robot' }; };
  /* Settings every ROS 2 node has: shown folded, below the node's own settings */
  const STD_PARAM = /^(use_sim_time|start_type_description_service|qos_overrides\.)/;
  const SYS_TOPIC = /^\/(rosout|parameter_events)$/;

  async function loadNodes() {
    if (ros.state !== 'open') { P.nodes = []; renderNodes(); return; }
    try {
      const v = await ros.callService('/rosapi/nodes', {}, 4000);
      P.nodes = (v.nodes || []).map(asName).filter(n => !HIDDEN_NODE.test(n)).sort();
    } catch (e) { P.nodes = []; }
    renderNodes();
  }

  function renderNodes() {
    const box = $('#nodeList'); box.textContent = '';
    [['robot', 'Robot'], ['link', 'Link to Studio']].forEach(([g, label]) => {
      const list = P.nodes.filter(n => nodeInfo(n).group === g);
      if (!list.length) return;
      box.appendChild(el('div', 'node-group', label));
      list.forEach(n => {
        const b = el('button', 'node-btn'); b.setAttribute('aria-selected', String(n === P.node));
        b.appendChild(el('span', 'nb-name', n));
        const info = nodeInfo(n).text; if (info) b.appendChild(el('span', 'nb-info', info));
        b.addEventListener('click', () => selectNode(n)); box.appendChild(b);
      });
    });
    $('#nodeCount').textContent = P.nodes.length ? String(P.nodes.length) : '–';
    $('#nodeEmpty').hidden = P.nodes.length > 0;
    $('#nodeEmpty').textContent = ros.state === 'open' ? 'No nodes found. Is rosapi running?' : 'Connect to list the running nodes.';
  }

  /* What this node sends, listens to and offers (the same facts the Graph page draws). */
  const OWN_SVC = /\/(list_parameters|get_parameters|set_parameters|set_parameters_atomically|describe_parameters|get_parameter_types|get_type_description)$/;
  function fillIo(sel, arr, kind) {
    const box = $(sel); box.textContent = '';
    const main = arr.filter(x => kind === 'svc' || !SYS_TOPIC.test(x)), sys = arr.filter(x => kind !== 'svc' && SYS_TOPIC.test(x));
    $(sel + 'N').textContent = main.length ? String(main.length) : '';
    if (!main.length) box.appendChild(el('span', 'io-none', kind === 'svc' ? 'none' : 'nothing'));
    main.forEach(x => {
      if (kind === 'svc') { box.appendChild(el('span', 'io-chip svc', x)); return; }
      const b = el('button', 'io-chip', x);
      b.title = (typeof TOPIC_INFO !== 'undefined' && TOPIC_INFO[x] ? TOPIC_INFO[x] + '. ' : '') + 'Click to watch it on the Topics page.';
      b.addEventListener('click', () => {
        setView('topics');
        const t = (S.topics || []).find(y => y.name === x); if (t) inspect(t);
      });
      box.appendChild(b);
    });
    if (sys.length) box.appendChild(el('span', 'io-sys', '+ ' + sys.join(', ') + ' (every node)'));
  }
  async function loadNodeIo(n) {
    $('#nodeIo').hidden = true; $('#ioNote').hidden = true;
    try {
      const d = await ros.callService('/rosapi/node_details', { node: n }, 5000);
      if (P.node !== n) return;
      const sort = a => (a || []).map(asName).sort();
      fillIo('#ioPub', sort(d.publishing), 'topic');
      fillIo('#ioSub', sort(d.subscribing), 'topic');
      fillIo('#ioSvc', sort(d.services).filter(x => !OWN_SVC.test(x)), 'svc');
      $('#nodeIo').hidden = false; $('#ioNote').hidden = false;
    } catch (e) { /* rosapi can't describe this node: the settings below still work */ }
  }

  async function selectNode(n) {
    P.node = n; P.rows = []; P.loading = true; P.showStd = false;
    $('#paramFilter').value = '';
    renderNodes(); loadNodeIo(n);
    $('#pickHint').hidden = true; $('#pNode').hidden = false;
    $('#pNodeTitle').textContent = n;
    const info = nodeInfo(n);
    $('#pNodeInfo').textContent = info.text || 'A ROS 2 program on the robot.';
    $('#pNodeTag').hidden = info.group !== 'link';
    $('#pNodeMeta').textContent = 'loading…'; renderParams();
    try {
      const lp = await ros.callService(n + '/list_parameters', { prefixes: [], depth: 0 }, 6000);
      const names = ((lp.result && lp.result.names) || []).slice().sort();
      if (!names.length) { P.rows = []; $('#pNodeMeta').textContent = ''; P.loading = false; renderParams(); return; }
      const [gv, ds] = await Promise.all([
        ros.callService(n + '/get_parameters', { names }, 8000),
        ros.callService(n + '/describe_parameters', { names }, 8000).catch(() => ({ descriptors: [] })),
      ]);
      if (P.node !== n) return;                                   // the user picked another node meanwhile
      const desc = new Map((ds.descriptors || []).map(d => [d.name, d]));
      P.rows = names.map((name, i) => {
        const pv = (gv.values || [])[i] || { type: 0 }, d = desc.get(name) || {};
        const fr = (d.floating_point_range || [])[0], ir = (d.integer_range || [])[0];
        return { name, std: STD_PARAM.test(name), type: pv.type, value: decode(pv), readOnly: !!d.read_only, info: d.description || '', range: fr ? [fr.from_value, fr.to_value] : ir ? [ir.from_value, ir.to_value] : null, state: '', msg: '' };
      });
      $('#pNodeMeta').textContent = String(P.rows.length);
    } catch (e) {
      $('#pNodeMeta').textContent = '';
      P.error = "Couldn't read the settings: " + errText(e);
    }
    P.loading = false; renderParams();
  }

  function filterTerms() { return ($('#paramFilter').value || '').toLowerCase().split('|').map(s => s.trim()).filter(Boolean); }

  function renderParams() {
    const body = $('#paramBody'); body.textContent = '';
    const terms = filterTerms(), filtering = terms.length > 0;
    const match = r => !filtering || terms.some(t => r.name.toLowerCase().includes(t));
    const own = P.rows.filter(r => !r.std && match(r)), std = P.rows.filter(r => r.std && match(r));
    own.forEach(r => body.appendChild(paramRow(r)));
    if (std.length) {                                   // the standard ROS 2 settings, folded unless searching
      const open = P.showStd || filtering;
      const tr = el('tr', 'std-row'), td = el('td'); td.colSpan = 3;
      const b = el('button', 'std-toggle', `${open ? '▾' : '▸'} Standard ROS 2 settings (${std.length})`);
      b.setAttribute('aria-expanded', String(open));
      b.appendChild(el('span', 'muted', ' · every node has these'));
      b.addEventListener('click', () => { P.showStd = !P.showStd; renderParams(); });
      if (filtering) b.disabled = true;
      td.appendChild(b); tr.appendChild(td); body.appendChild(tr);
      if (open) std.forEach(r => body.appendChild(paramRow(r)));
    }
    const empty = $('#paramEmpty'); empty.textContent = '';
    const shown = own.length + std.length;
    empty.hidden = shown > 0 || P.loading;
    if (empty.hidden) return;
    if (P.error) { empty.textContent = P.error; P.error = ''; return; }
    if (P.rows.length && filtering) {
      empty.append(`No setting matches “${$('#paramFilter').value.trim()}”. `);
      const clr = el('button', 'btn sm', 'Clear search');
      clr.addEventListener('click', () => { $('#paramFilter').value = ''; renderParams(); $('#paramFilter').focus(); });
      empty.appendChild(clr);
    } else empty.textContent = 'This program has no settings.';
  }

  function paramRow(r) {
    const tr = el('tr'), a = el('td', 't-name', r.name); if (r.info) a.title = r.info;
    a.appendChild(el('small', 'ptype', (TYPE_NAME[r.type] || '?') + (r.info ? ' · ' + r.info : '')));
    const b = el('td', 'pval'), c = el('td', 'pstate');
    const apply = async val => {
      r.state = 'busy'; setState(c, r);
      try {
        const res = await ros.callService(P.node + '/set_parameters', { parameters: [{ name: r.name, value: encode(r.type, val) }] }, 6000);
        const x = (res.results || [])[0];
        if (x && x.successful) { r.value = val; r.state = 'ok'; r.msg = 'Applied ' + clockText(); }
        else { r.state = 'bad'; r.msg = (x && x.reason) || 'Rejected by the node'; }
      } catch (e) { r.state = 'bad'; r.msg = errText(e); }
      setState(c, r);
    };
    if (r.readOnly || r.type === 5 || !VALUE_KEY[r.type]) {
      b.appendChild(el('span', 'ro', Array.isArray(r.value) ? r.value.join(', ') : String(r.value)));
      c.appendChild(el('span', 'chip', r.readOnly ? 'read-only' : 'view only'));
    } else if (r.type === 1) {
      const lab = el('label', 'switch compact'), inp = el('input'); inp.type = 'checkbox'; inp.checked = !!r.value;
      inp.setAttribute('aria-label', r.name);
      lab.append(inp, el('span', 'track')); b.appendChild(lab);
      inp.addEventListener('change', () => apply(inp.checked));
    } else {
      const inp = el('input', 'txt cell'); inp.spellcheck = false; inp.setAttribute('aria-label', r.name);
      const isNum = r.type === 2 || r.type === 3, isList = r.type >= 6;
      inp.value = isList ? JSON.stringify(r.value) : String(r.value);
      if (isNum) { inp.type = 'number'; inp.step = r.type === 2 ? '1' : 'any'; if (r.range) { inp.min = r.range[0]; inp.max = r.range[1]; } }
      const commit = () => {
        let val = inp.value;
        if (isNum) {
          val = Number(inp.value);
          if (inp.value === '' || !Number.isFinite(val) || (r.type === 2 && !Number.isInteger(val))) { r.state = 'bad'; r.msg = r.type === 2 ? 'Enter a whole number' : 'Enter a number'; setState(c, r); return; }
        } else if (isList) {
          try { val = JSON.parse(inp.value); if (!Array.isArray(val)) throw new Error(); } catch (e) { r.state = 'bad'; r.msg = 'Enter a JSON list, like [1, 2]'; setState(c, r); return; }
        }
        if (JSON.stringify(val) === JSON.stringify(r.value)) { r.state = ''; setState(c, r); return; }
        apply(val);
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
      inp.addEventListener('change', commit);
      b.appendChild(inp);
      if (r.range) b.appendChild(el('small', 'prange', `${r.range[0]} to ${r.range[1]}`));
    }
    setState(c, r);
    tr.append(a, b, c); return tr;
  }
  function setState(cell, r) {
    const old = cell.querySelector('.pmsg'); if (old) old.remove();
    if (!r.state) return;
    const m = el('span', 'pmsg', r.state === 'busy' ? 'Applying…' : r.msg); m.dataset.tone = r.state === 'ok' ? 'ok' : r.state === 'bad' ? 'crit' : '';
    cell.appendChild(m);
  }

  $('#paramFilter').addEventListener('input', renderParams);
  $('#nodeRefresh').addEventListener('click', loadNodes);

  /* ===================================================================
     4. Graph: nodes -> topics -> nodes
     =================================================================== */
  const G = { nodes: [], sel: null, loading: false, built: false };
  const SYSTEM_TOPIC = /^\/(rosout|parameter_events|clock|tf|tf_static)$|\/_action\//;

  async function loadGraph() {
    if (ros.state !== 'open') { drawGraph(); return; }
    if (G.loading) return;
    G.loading = true; $('#graphMeta').textContent = 'Reading the graph…'; $('#graphEmpty').hidden = true;
    try {
      const v = await ros.callService('/rosapi/nodes', {}, 4000);
      const names = (v.nodes || []).map(asName).filter(n => !HIDDEN_NODE.test(n)).sort();
      G.nodes = await mapLimit(names, 6, n => ros.callService('/rosapi/node_details', { node: n }, 6000)
        .then(d => ({ name: n, pub: (d.publishing || []).map(asName), sub: (d.subscribing || []).map(asName) }))
        .catch(() => ({ name: n, pub: [], sub: [], failed: true })));
      G.built = true;
    } catch (e) { G.nodes = []; G.built = false; }
    G.loading = false; drawGraph();
  }

  function drawGraph() {
    const svg = $('#graphSvg'); svg.textContent = '';
    const showSys = $('#graphSys').checked;
    const vis = t => showSys || !SYSTEM_TOPIC.test(t);
    const pubs = new Map(), subs = new Map();                   // topic -> [node names]
    G.nodes.forEach(n => {
      n.pub.filter(vis).forEach(t => { if (!pubs.has(t)) pubs.set(t, []); pubs.get(t).push(n.name); });
      n.sub.filter(vis).forEach(t => { if (!subs.has(t)) subs.set(t, []); subs.get(t).push(n.name); });
    });
    const topics = [...new Set([...pubs.keys(), ...subs.keys()])].sort();
    const left = G.nodes.filter(n => n.pub.some(vis)).map(n => n.name);
    const right = G.nodes.filter(n => n.sub.some(vis)).map(n => n.name);
    const empty = $('#graphEmpty');
    if (!topics.length) {
      empty.hidden = false;
      empty.textContent = ros.state !== 'open' ? 'Connect to draw the graph of your robot.' : G.loading ? '' : 'No nodes found. Is rosapi running?';
      $('#graphMeta').textContent = '–'; svg.setAttribute('height', 0); return;
    }
    empty.hidden = true;
    $('#graphMeta').textContent = `${G.nodes.length} nodes · ${topics.length} topics`;

    const ROW = 30, NW = 214, TW = 250, PAD = 18;
    const W = Math.max($('#graphWrap').clientWidth, 860), H = Math.max(left.length, right.length, topics.length) * ROW + PAD * 2;
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const xL = PAD, xM = (W - TW) / 2, xR = W - PAD - NW;
    const yOf = (list, i) => PAD + i * ROW + ROW / 2;
    const posL = new Map(left.map((n, i) => [n, yOf(left, i)])), posR = new Map(right.map((n, i) => [n, yOf(right, i)])), posT = new Map(topics.map((t, i) => [t, yOf(topics, i)]));

    // which things are connected to the selection
    const on = { nodes: new Set(), topics: new Set() };
    if (G.sel) {
      if (G.sel.kind === 'node') { on.nodes.add(G.sel.name); const n = G.nodes.find(x => x.name === G.sel.name); if (n) [...n.pub, ...n.sub].filter(vis).forEach(t => on.topics.add(t)); }
      else { on.topics.add(G.sel.name); [...(pubs.get(G.sel.name) || []), ...(subs.get(G.sel.name) || [])].forEach(n => on.nodes.add(n)); }
    }
    const hot = (node, topic) => !G.sel || (on.nodes.has(node) && on.topics.has(topic));

    const edges = svgEl('g'), boxes = svgEl('g'); svg.append(edges, boxes);
    const curve = (x1, y1, x2, y2, cls) => { const m = (x1 + x2) / 2; edges.appendChild(svgEl('path', { d: `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`, class: cls })); };
    // drawn in two passes so highlighted edges end up on top
    for (const pass of [false, true]) {
      pubs.forEach((ns, t) => ns.forEach(n => { if (posL.has(n) && hot(n, t) === pass) curve(xL + NW, posL.get(n), xM, posT.get(t), 'edge' + (G.sel ? (pass ? ' hot' : ' dim') : '')); }));
      subs.forEach((ns, t) => ns.forEach(n => { if (posR.has(n) && hot(n, t) === pass) curve(xM + TW, posT.get(t), xR, posR.get(n), 'edge' + (G.sel ? (pass ? ' hot' : ' dim') : '')); }));
    }

    const box = (x, y, w, text, kind, name) => {
      const g = svgEl('g', { class: `gbox ${kind}` + (G.sel && G.sel.name === name && G.sel.kind === kind ? ' sel' : '') + (G.sel && !(kind === 'node' ? on.nodes : on.topics).has(name) ? ' dim' : ''), tabindex: 0, role: 'button' });
      g.appendChild(svgEl('rect', { x, y: y - 12, width: w, height: 24, rx: kind === 'node' ? 12 : 7 }));
      const t = svgEl('text', { x: x + w / 2, y: y + 4.5, 'text-anchor': 'middle' }); t.textContent = text.length > 33 ? text.slice(0, 32) + '…' : text; g.appendChild(t);
      const ti = svgEl('title'); ti.textContent = name; g.appendChild(ti);
      const pick = () => { G.sel = (G.sel && G.sel.name === name && G.sel.kind === kind) ? null : { kind, name }; drawGraph(); };
      g.addEventListener('click', pick); g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      boxes.appendChild(g);
    };
    left.forEach(n => box(xL, posL.get(n), NW, n, 'node', n));
    right.forEach(n => box(xR, posR.get(n), NW, n, 'node', n));
    topics.forEach(t => box(xM, posT.get(t), TW, t, 'topic', t));
  }

  $('#graphRefresh').addEventListener('click', loadGraph);
  $('#graphSys').addEventListener('change', drawGraph);
  addEventListener('resize', () => { if (S.view === 'graph') drawGraph(); });

  /* ===================================================================
     Wiring into app.js
     =================================================================== */
  VIEWS.publish = ['Publish', 'Send one message to a topic'];
  VIEWS.params = ['Nodes', 'The programs running on the robot, and their settings'];
  VIEWS.graph = ['Graph', 'Which node talks to which topic'];

  viewHooks.publish = () => { fillTopicList(); };
  viewHooks.params = () => { if (S.connected) loadNodes(); else renderNodes(); renderParams(); };
  viewHooks.graph = () => { if (S.connected && !G.built) loadGraph(); else drawGraph(); };

  window.onTopicsRefreshed = () => { startBattery(); fillTopicList(); if (viewHooks[S.view]) viewHooks[S.view](); };   // the robot just connected: load the open view
  window.resetPanels = () => {
    bat.seen = false; paintBattery(null, null, null, 'Waiting for the robot…', '');
    P.nodes = []; P.node = null; P.rows = []; G.nodes = []; G.built = false; G.sel = null;
    renderNodes(); renderParams(); drawGraph();
    $('#pickHint').hidden = false; $('#pNode').hidden = true;
  };
  paintBattery(null, null, null, 'Connect to see the battery.', '');
  renderNodes(); renderParams(); drawGraph();
  ros.on('close', () => { window.resetPanels(); paintBattery(null, null, null, 'Connect to see the battery.', ''); });   // stale lists would mislead

  // app.js has already chosen the start view; if it was one of ours, show it now.
  if (VIEWS[wantedView] && wantedView !== S.view) setView(wantedView);
  else if (viewHooks[S.view]) viewHooks[S.view]();
  if (S.connected) startBattery();
})();
