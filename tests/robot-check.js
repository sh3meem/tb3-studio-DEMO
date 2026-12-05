'use strict';
/* =====================================================================
   robot-check.js  -  checks a real TurtleBot3 (or Gazebo) through rosbridge

   Run on your computer, with the robot and rosbridge running:
       node tests/robot-check.js 192.168.64.2          (port 9090 is added)
       node tests/robot-check.js ws://192.168.64.2:9090 --no-drive

   It does what TB3 Studio does, but without a browser:
     1  connects to rosbridge and measures the round trip
     2  lists topics, nodes, services and actions (rosapi)
     3  listens 6 s to the TurtleBot3 topics and measures their rates
     4  looks at the LiDAR: how many points are real, where the walls are
     5  checks pose, battery, the robot log and two nodes in detail
     6  drives 10 cm forward at 0.05 m/s and stops (only if the front is clear;
        skip it with --no-drive)
     7  opens TB3 Studio itself (studio.html, from this folder) in a hidden
        Chrome, connects it to the robot and checks every page with the real
        data, including a short drive with the Drive pad (skip with --no-studio)
   and writes a report (and screenshots) to tests/reports/.

   No packages needed: a tiny WebSocket client is built in (Node 18 or newer).
   Part 7 needs Chrome (set CHROME to its path if it is not found).
   ===================================================================== */
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const REPORTS = path.join(__dirname, 'reports');
const STAMP = (() => { const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; })();

/* ---------- address ---------- */
const args = process.argv.slice(2);
const DRIVE = !args.includes('--no-drive');
let addr = args.find(a => !a.startsWith('--')) || '192.168.64.2';
if (!/^wss?:\/\//.test(addr)) addr = 'ws://' + addr;
if (!/:\d+$/.test(addr.replace(/^wss?:\/\//, ''))) addr += ':9090';
const m = addr.match(/^ws:\/\/([^:/]+):(\d+)$/);
if (!m) { console.log('Use an address like 192.168.64.2 or ws://192.168.64.2:9090 (wss is not supported here).'); process.exit(2); }
const HOST = m[1], PORT = +m[2];

/* ---------- a very small WebSocket client (text frames only) ---------- */
function connectWs(host, port, onMessage) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, host);
    let buf = Buffer.alloc(0), open = false, parts = [];
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('no answer within 5 s')); }, 5000);
    sock.on('connect', () => sock.write(
      `GET / HTTP/1.1\r\nHost: ${host}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    sock.on('error', e => { clearTimeout(timer); if (!open) reject(e); });
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!open) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = buf.slice(0, end).toString();
        if (!/^HTTP\/1\.1 101/.test(head)) { clearTimeout(timer); sock.destroy(); return reject(new Error('not a WebSocket server: ' + head.split('\r\n')[0])); }
        buf = buf.slice(end + 4); open = true; clearTimeout(timer);
        resolve({ send, close: () => { try { sock.write(frame(Buffer.alloc(0), 0x8)); } catch (e) { /* ignore */ } sock.end(); } });
      }
      for (;;) {                                         // read every complete frame in the buffer
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 0x0f;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf[1] & 0x80) off += 4;                     // servers do not mask, but be safe
        if (buf.length < off + len) return;
        const data = buf.slice(off, off + len); buf = buf.slice(off + len);
        if (op === 0x9) { sock.write(frame(data, 0xA)); continue; }      // ping -> pong
        if (op === 0x8) { sock.end(); continue; }
        if (op === 0x1 || op === 0x2 || op === 0x0) {
          parts.push(data);
          if (fin) { const text = Buffer.concat(parts).toString(); parts = []; try { onMessage(JSON.parse(text)); } catch (e) { /* not JSON */ } }
        }
      }
    });
    function frame(payload, op) {
      const mask = crypto.randomBytes(4), n = payload.length;
      const head = n < 126 ? Buffer.from([0x80 | op, 0x80 | n])
        : n < 65536 ? Buffer.from([0x80 | op, 0x80 | 126, n >> 8, n & 255])
        : Buffer.concat([Buffer.from([0x80 | op, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
      const body = Buffer.from(payload); for (let i = 0; i < n; i++) body[i] ^= mask[i % 4];
      return Buffer.concat([head, mask, body]);
    }
    function send(obj) { sock.write(frame(Buffer.from(JSON.stringify(obj)), 0x1)); }
  });
}

/* ---------- rosbridge helpers ---------- */
let ws, nextId = 1;
const waiting = new Map(), subs = new Map();
function onMsg(msg) {
  if (msg.op === 'service_response' && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  else if (msg.op === 'publish' && subs.has(msg.topic)) subs.get(msg.topic)(msg.msg);
}
function call(service, a = {}, timeout = 4000) {
  return new Promise(resolve => {
    const id = 'c' + nextId++;
    const t = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'no reply in ' + timeout / 1000 + ' s' }); }, timeout);
    waiting.set(id, r => { clearTimeout(t); resolve(r.result === false ? { ok: false, error: String(r.values) } : { ok: true, v: r.values || {} }); });
    ws.send({ op: 'call_service', id, service, args: a });
  });
}
function subscribe(topic, type, fn) { subs.set(topic, fn); ws.send({ op: 'subscribe', id: 's' + topic, topic, type, queue_length: 1 }); }
function unsubscribe(topic) { subs.delete(topic); ws.send({ op: 'unsubscribe', id: 's' + topic, topic }); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- report ---------- */
const lines = [], rows = [];
let pass = 0, warn = 0, fail = 0;
function out(s = '') { console.log(s); lines.push(s); }
function check(state, what, note = '') {
  const tag = state === true ? 'PASS' : state === false ? 'FAIL' : 'WARN';
  if (tag === 'PASS') pass++; else if (tag === 'FAIL') fail++; else warn++;
  out(`  ${tag}  ${what}${note ? '  -  ' + note : ''}`);
  rows.push([tag, what, note]);
}
const f2 = n => (n == null || !isFinite(n)) ? '–' : n.toFixed(2);
const deg = r => r * 180 / Math.PI;

(async () => {
  out(`TB3 robot check  ·  ${new Date().toLocaleString()}  ·  ${addr}`);
  out('');

  /* 1. connect + round trip */
  out('1. Connection');
  try { ws = await connectWs(HOST, PORT, onMsg); }
  catch (e) {
    check(false, 'connect to rosbridge', `${e.message}. Is rosbridge running? ros2 launch rosbridge_server rosbridge_websocket_launch.xml`);
    return finish();
  }
  check(true, 'connect to rosbridge', addr);
  const rtts = [];
  for (let i = 0; i < 10; i++) { const t0 = Date.now(); const r = await call('/rosapi/get_time'); if (r.ok) rtts.push(Date.now() - t0); }
  rtts.sort((a, b) => a - b);
  const rtt = rtts.length ? rtts[Math.floor(rtts.length / 2)] : null;
  check(rtts.length === 10 ? true : rtts.length ? null : false, 'rosapi answers (/rosapi/get_time x10)', rtt != null ? `round trip median ${rtt} ms, min ${rtts[0]}, max ${rtts[rtts.length - 1]}` : 'no answer: rosapi missing?');

  /* 2. lists */
  out(''); out('2. What the robot offers');
  const T = await call('/rosapi/topics'), N = await call('/rosapi/nodes'), S = await call('/rosapi/services');
  const A = await call('/rosapi/action_servers', {}, 3000);
  const topics = T.ok ? T.v.topics : [], types = T.ok ? T.v.types : [];
  const typeOf = t => types[topics.indexOf(t)];
  const nodes = N.ok ? N.v.nodes : [], services = S.ok ? S.v.services : [];
  check(T.ok && topics.length > 0, 'topics', `${topics.length}: ${topics.join(' ')}`);
  check(N.ok && nodes.length > 0, 'nodes', `${nodes.length}: ${nodes.join(' ')}`);
  check(S.ok && services.length > 0, 'services', `${services.length} (${services.filter(s => !/\/(describe|get|list|set|get_type)_parameters?(_atomically)?$|_types$/.test(s)).length} without the parameter services)`);
  check(A.ok ? true : null, 'actions', A.ok ? `${(A.v.action_servers || []).length}: ${(A.v.action_servers || []).join(' ') || 'none (normal for a basic TurtleBot3)'}` : 'this rosapi has no /rosapi/action_servers');
  const isSim = nodes.some(n => /gz|gazebo/.test(n)) || topics.includes('/clock');
  out(`  info  this looks like ${isSim ? 'Gazebo (simulation)' : 'a real robot'}`);
  for (const t of ['/scan', '/odom', '/imu', '/joint_states', '/tf', '/cmd_vel'])
    check(topics.includes(t), `topic ${t} exists`, typeOf(t) || 'missing');
  check(topics.includes('/battery_state') ? true : null, 'topic /battery_state exists', topics.includes('/battery_state') ? typeOf('/battery_state') : (isSim ? 'missing (normal in Gazebo: no battery)' : 'missing'));

  /* 3. rates */
  out(''); out('3. Data rates (listening 6 s)');
  const want = ['/scan', '/odom', '/imu', '/joint_states', '/tf', '/clock', '/battery_state', '/rosout'].filter(t => topics.includes(t));
  const count = {}, last = {};
  want.forEach(t => { count[t] = 0; subscribe(t, typeOf(t), msg => { count[t]++; last[t] = msg; }); });
  const firstOdom = await (async () => { for (let i = 0; i < 30 && !last['/odom']; i++) await sleep(100); return last['/odom']; })();
  const startCounts = { ...count }, t0 = Date.now();
  await sleep(6000);
  const secs = (Date.now() - t0) / 1000, hz = {};
  want.forEach(t => { hz[t] = (count[t] - startCounts[t]) / secs; });
  const expect = { '/scan': [3, 15], '/odom': [10, 100], '/imu': [10, 400], '/joint_states': isSim ? [5, 1000] : [5, 100] };   // Gazebo sends joint states every simulation step
  for (const t of want) {
    const r = expect[t];
    const ok = r ? (hz[t] >= r[0] && hz[t] <= r[1] ? true : hz[t] > 0 ? null : false) : (hz[t] > 0 || t === '/rosout' ? true : null);
    check(ok, `${t} rate`, `${hz[t].toFixed(1)} Hz${r ? ` (expected ${r[0]}–${r[1]})` : ''}${t === '/rosout' && hz[t] === 0 ? ', quiet log is fine' : ''}`);
  }

  /* 4. LiDAR */
  out(''); out('4. LiDAR (/scan)');
  const scan = last['/scan'];
  let frontMin = null;
  if (!scan) check(false, 'a /scan message arrived', 'none in 6 s');
  else {
    const rs = scan.ranges || [], n = rs.length;
    const valid = rs.filter(r => typeof r === 'number' && r >= scan.range_min && r <= scan.range_max);
    const atMin = rs.filter(r => typeof r === 'number' && r <= scan.range_min + 0.005).length;
    const empty = rs.filter(r => r == null || typeof r !== 'number' || !isFinite(r)).length;
    check(n >= 200, 'number of points', `${n} (angle ${deg(scan.angle_min).toFixed(0)}° to ${deg(scan.angle_max).toFixed(0)}°, range ${f2(scan.range_min)}–${f2(scan.range_max)} m)`);
    const share = valid.length / Math.max(1, n);
    check(share > 0.5 ? true : share > 0.2 ? null : false, 'real distances', `${valid.length} of ${n} (${(share * 100).toFixed(0)} %), ${empty} with no echo, ${atMin} stuck at range_min`);
    check(atMin < n * 0.2, 'not stuck at the minimum range', atMin >= n * 0.2 ? `${atMin} points at ${scan.range_min} m: the LiDAR sees itself or is broken (seen on this VM on 23 Nov)` : 'ok');
    const sector = (a0, a1) => {             // nearest valid distance between two angles (degrees, 0 = front)
      let best = null;
      rs.forEach((r, i) => {
        if (typeof r !== 'number' || r < scan.range_min || r > scan.range_max) return;
        let a = deg(scan.angle_min + i * scan.angle_increment); a = ((a + 540) % 360) - 180;
        if (a >= a0 && a <= a1 && (best == null || r < best)) best = r;
      });
      return best;
    };
    frontMin = sector(-20, 20);
    const left = sector(60, 120), right = sector(-120, -60), back = Math.min(sector(160, 180) ?? 99, sector(-180, -160) ?? 99);
    out(`  info  nearest obstacle: front ${f2(frontMin)} m, left ${f2(left)} m, right ${f2(right)} m, back ${f2(back === 99 ? null : back)} m`);
    if (valid.length) out(`  info  distances: ${f2(Math.min(...valid))} m to ${f2(Math.max(...valid))} m`);
  }

  /* 5. pose, battery, log, nodes */
  out(''); out('5. Pose, battery, log, nodes');
  if (firstOdom) {
    const p = firstOdom.pose.pose.position, q = firstOdom.pose.pose.orientation;
    const yaw = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
    check(true, 'pose from /odom', `x ${f2(p.x)} m, y ${f2(p.y)} m, heading ${deg(yaw).toFixed(0)}°, frame ${firstOdom.header.frame_id} → ${firstOdom.child_frame_id}`);
  } else check(false, 'pose from /odom', 'no /odom message');
  const b = last['/battery_state'];
  if (b) check(true, 'battery', `${b.percentage != null ? (b.percentage <= 1 ? b.percentage * 100 : b.percentage).toFixed(0) + ' %' : '–'}, ${f2(b.voltage)} V`);
  else check(null, 'battery', topics.includes('/battery_state') ? 'topic exists but sent nothing' : 'no /battery_state' + (isSim ? ' (normal in Gazebo)' : ''));
  check(true, 'robot log (/rosout)', last['/rosout'] ? `last: [${last['/rosout'].name}] ${String(last['/rosout'].msg).slice(0, 90)}` : 'no new lines in 6 s (quiet is fine)');
  for (const node of ['/turtlebot3_node', '/ros_gz_bridge', '/robot_state_publisher'].filter(x => nodes.includes(x))) {
    const d = await call('/rosapi/node_details', { node });
    if (d.ok) check(true, `node ${node}`, `publishes ${d.v.publishing.length} (${d.v.publishing.join(' ')}), listens to ${d.v.subscribing.length} (${d.v.subscribing.join(' ')}), ${d.v.services.length} services`);
    else check(false, `node ${node}`, d.error);
  }
  const pn = await call('/rosapi/get_param_names', {}, 5000);
  check(pn.ok ? true : null, 'parameters (/rosapi/get_param_names)', pn.ok ? `${(pn.v.names || []).length} parameters` : pn.error);

  want.forEach(unsubscribe);

  /* 6. drive */
  out(''); out('6. Drive 10 cm and stop');
  const cmdType = typeOf('/cmd_vel');
  if (!DRIVE) check(null, 'drive test', 'skipped (--no-drive)');
  else if (!cmdType) check(false, 'drive test', 'no /cmd_vel topic');
  else if (frontMin != null && frontMin < 0.6) check(null, 'drive test', `skipped: obstacle ${f2(frontMin)} m in front (needs 0.6 m)`);
  else if (frontMin == null) check(null, 'drive test', 'skipped: no LiDAR reading in front, not safe to drive blind');
  else {
    const stamped = /TwistStamped/.test(cmdType);
    const twist = (vx) => ({ linear: { x: vx, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } });
    const msg = vx => stamped ? { header: { stamp: { sec: 0, nanosec: 0 }, frame_id: '' }, twist: twist(vx) } : twist(vx);
    let pose = null;
    subscribe('/odom', 'nav_msgs/msg/Odometry', o => { pose = o.pose.pose.position; });
    ws.send({ op: 'advertise', topic: '/cmd_vel', type: cmdType });
    const stop = () => { for (let i = 0; i < 5; i++) ws.send({ op: 'publish', topic: '/cmd_vel', msg: msg(0) }); };
    process.once('SIGINT', () => { stop(); process.exit(1); });
    await sleep(500);
    const p0 = pose && { ...pose };
    for (let i = 0; i < 20; i++) { ws.send({ op: 'publish', topic: '/cmd_vel', msg: msg(0.05) }); await sleep(100); }
    stop(); await sleep(1500);
    const p1 = pose && { ...pose };
    ws.send({ op: 'unadvertise', topic: '/cmd_vel' }); unsubscribe('/odom');
    if (!p0 || !p1) check(false, 'drive test', 'no /odom while driving');
    else {
      const d = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      check(d > 0.05 && d < 0.2 ? true : d > 0.005 ? null : false, `drive test (${cmdType})`, `asked 0.05 m/s for 2 s = 0.10 m, odometry moved ${(d * 100).toFixed(1)} cm, then stopped`);
    }
  }

  /* 7. TB3 Studio itself */
  out(''); out('7. TB3 Studio in Chrome (studio.html opened from this folder, like a double-click)');
  if (args.includes('--no-studio')) check(null, 'Studio check', 'skipped (--no-studio)');
  else await studioCheck({ topics, nodes, services, frontMin });
  finish();
})().catch(e => { out('  FAIL  the check itself crashed: ' + e.message); fail++; finish(); });

async function studioCheck(R) {
  let b;
  try {
    const { launch } = require('./cdp.js');
    // A hidden test browser cannot press "Allow" on Chrome's local-network prompt, so that check is off for it only.
    b = await launch(1440, 900, ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets']);
  } catch (e) { check(null, 'Studio check', e.message); return; }
  const ev = expr => b.eval(expr);
  const wait = async (expr, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(250); } return false; };
  const shot = async name => { try { fs.mkdirSync(REPORTS, { recursive: true }); await b.shot(path.join(REPORTS, `studio-${name}-${STAMP}.png`)); } catch (e) { /* screenshots are extra */ } };
  const view = async v => { await ev(`setView('${v}')`); await sleep(400); };
  try {
    await b.goto(pathToFileURL(path.join(__dirname, '..', 'studio.html')).href + '?robot=' + encodeURIComponent(addr) + '#live');
    const up = await wait('S.connected === true', 12000);
    check(up, 'Studio connects to the robot', up ? (await ev(`document.querySelector('#connText').textContent + ' ' + document.querySelector('#connMeta').textContent`)).trim() : 'not connected within 12 s');
    if (!up) return;

    // Live
    const scan = await wait('S.scan && S.scan.n > 0', 8000);
    check(scan, 'Live: the LiDAR scene draws /scan', scan ? await ev('`${S.scan.n} beams, ${S.scan.valid} with a distance`') : 'no /scan in 8 s');
    const odom = await wait('S.tOdom > 0', 5000);
    check(odom, 'Live: pose from /odom', odom ? await ev(`'x ' + document.querySelector('#poseX').textContent + ' m, heading ' + Math.round(S.pose.yaw * 180 / Math.PI) + '°'`) : 'no /odom in 5 s');
    check(true, 'Live: obstacles per side', await ev(`['front','left','right','back'].map(k => k + ' ' + (isFinite(S.sec[k]) ? S.sec[k].toFixed(2) + ' m' : '–')).join(', ')`));
    await shot('live');

    // Drive pad (the same keys a person uses), only with room in front
    if (!DRIVE) check(null, 'Live: drive with the arrow key', 'skipped (--no-drive)');
    else if (!(R.frontMin >= 0.6)) check(null, 'Live: drive with the arrow key', 'skipped: less than 0.6 m free in front');
    else {
      const p0 = await ev('({ x: S.pose.x, y: S.pose.y })');
      await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', key: 'ArrowUp', bubbles: true }))`);
      await sleep(1200);
      await ev(`document.body.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp', key: 'ArrowUp', bubbles: true }))`);
      await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))`);
      await sleep(1500);
      const p1 = await ev('({ x: S.pose.x, y: S.pose.y, v: S.vel.lin })');
      const d = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      check(d > 0.03 && d < 0.4 && Math.abs(p1.v) < 0.02 ? true : d > 0.005 ? null : false, 'Live: drive with the arrow key, then Space stops',
        `held Up for 1.2 s at up to ${await ev('cfg.linMax')} m/s: moved ${(d * 100).toFixed(1)} cm, speed now ${p1.v.toFixed(2)} m/s`);
    }

    // Health (give the checks a few seconds of data)
    await view('health'); await sleep(4000);
    check(true, 'Health', (await ev(`document.querySelector('#healthHero').textContent + ' – ' + document.querySelector('#healthSub').textContent`)).replace(/\s+/g, ' ').trim());
    await shot('health');

    // Topics
    await view('topics');
    const tN = await wait(`document.querySelectorAll('#topicBody tr').length >= ${R.topics.length}`, 6000);
    check(tN, 'Topics: every topic is listed', `${await ev(`document.querySelectorAll('#topicBody tr').length`)} in Studio, ${R.topics.length} from rosapi`);
    await ev(`(document.querySelector('#topicBody tr[data-topic="/scan"]') || {}).click && document.querySelector('#topicBody tr[data-topic="/scan"]').click()`);
    const insp = await wait(`/ranges/.test(document.querySelector('#inspBody').textContent)`, 6000);
    check(insp, 'Topics: clicking /scan shows its live message', insp ? 'JSON with ranges' : (await ev(`document.querySelector('#inspBody').textContent.slice(0, 80)`)));

    // Services
    await view('services');
    const sN = await wait(`document.querySelectorAll('#svcBody tr').length > 0`, 6000);
    check(sN, 'Services: listed and grouped', `${await ev(`document.querySelectorAll('#svcBody tr').length`)} rows, ${R.services.length} services from rosapi`);

    // Nodes
    await view('params');
    const nN = await wait(`document.querySelectorAll('#nodeList .node-btn').length > 0`, 6000);
    const desc = await ev(`[...document.querySelectorAll('#nodeList .node-btn')].map(b => b.querySelector('.nb-name').textContent + (b.querySelector('.nb-info') ? '' : ' (no description)')).join(', ')`);
    check(nN ? (/no description/.test(desc) ? null : true) : false, 'Nodes: programs listed with a plain description', desc);
    const pick = R.nodes.find(n => /gz_bridge|turtlebot3_node/.test(n)) || R.nodes[0];
    if (pick) {
      await ev(`[...document.querySelectorAll('#nodeList .nb-name')].find(x => x.textContent === ${JSON.stringify(pick)}).click()`);
      const io = await wait(`document.querySelectorAll('#ioPub .io-chip').length > 0`, 6000);
      const par = await wait(`document.querySelectorAll('#paramBody tr').length > 0`, 8000);
      check(io && par, `Nodes: ${pick} shows what it sends and its settings`,
        `sends ${await ev(`[...document.querySelectorAll('#ioPub .io-chip')].map(x => x.textContent).join(' ')`)} · ${await ev(`document.querySelector('#pNodeMeta').textContent`)} settings`);
      await shot('nodes');
    }

    // Graph
    await view('graph');
    const g = await wait(`document.querySelectorAll('#graphSvg text').length >= 4`, 10000);
    check(g, 'Graph: nodes and topics are drawn', (await ev(`document.querySelector('#graphMeta').textContent`)).trim());

    // Console
    check(b.logs.length === 0, 'no errors in the browser console', b.logs.length ? `${b.logs.length} errors, first: ${b.logs[0].split('\n')[0]}` : 'clean');
    out(`  info  screenshots saved in tests/reports/ (studio-*-${STAMP}.png)`);
  } catch (e) {
    check(false, 'Studio check', e.message);
  } finally {
    try { await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))`); } catch (e) { /* closing anyway */ }
    await sleep(300); b.close();
  }
}

function finish() {
  out('');
  out(`Result: ${pass} pass, ${warn} warn, ${fail} fail`);
  try {
    fs.mkdirSync(REPORTS, { recursive: true });
    const file = path.join(REPORTS, `robot-check-${STAMP}.txt`);
    fs.writeFileSync(file, lines.join('\n') + '\n');
    console.log('Report saved: ' + path.relative(process.cwd(), file));
  } catch (e) { console.log('Could not save the report: ' + e.message); }
  if (ws) ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 300);
}
