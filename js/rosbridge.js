/* =====================================================================
   rosbridge.js  -  a tiny rosbridge v2 client (no libraries needed)

   rosbridge speaks plain JSON over a WebSocket. Every message has an
   "op" field that says what it is:

     browser -> robot                       robot -> browser
     ------------------------------------   ------------------------------
     subscribe / unsubscribe  (topic)       publish          (topic data)
     advertise / publish      (topic)       service_response (service reply)
     call_service                           action_feedback / action_result
     send_action_goal / cancel_action_goal  status           (errors)

   This file wraps those messages in a small class so the rest of the
   app can just say:  ros.subscribe('/odom', type, callback)
   ===================================================================== */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const yawFromQuat = q => Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
const quatFromYaw = y => ({ x: 0, y: 0, z: Math.sin(y / 2), w: Math.cos(y / 2) });
const nowStamp = () => { const t = Date.now(); return { sec: Math.floor(t / 1000), nanosec: (t % 1000) * 1e6 }; };

class RosbridgeClient {
  constructor() {
    this.state = 'closed';          // closed | connecting | open
    this.want = false;              // does the user want a connection? (drives auto-reconnect)
    this.url = '';
    this.demo = false;
    this.sock = null;
    this.subs = new Map();          // topic -> {type, opts, cbs:Set}
    this.adv = new Map();           // topic -> type   (publishers we announced)
    this.calls = new Map();         // id -> pending service call
    this.goals = new Map();         // id -> action handlers
    this.rx = new Map();            // topic -> message counters (see _count below)
    this.net = { msgs: 0, bytes: 0, mps: 0, bps: 0, _m: 0, _b: 0 };   // everything that arrives on the socket
    this._on = {};
    this._id = 0;
    this._retry = 0;
    this._retryTimer = null;
    // Once a second: turn the counters into rates. hz = messages in the last second,
    // hz5 = the average over the last 5 seconds (steadier for slow topics).
    setInterval(() => {
      const t = this.net; t.mps = t._m; t.bps = t._b; t._m = 0; t._b = 0;
      for (const r of this.rx.values()) {
        r.hz = r.n; r.bps = r.b;
        r.hist.push(r.n); if (r.hist.length > 5) r.hist.shift();
        r.hz5 = r.hist.reduce((a, x) => a + x, 0) / r.hist.length;
        r.n = 0; r.b = 0;
      }
    }, 1000);
  }

  /* ---- tiny event emitter: ros.on('state', fn) -------------------- */
  on(evt, fn) { (this._on[evt] || (this._on[evt] = [])).push(fn); return this; }
  _emit(evt, ...a) { (this._on[evt] || []).forEach(f => { try { f(...a); } catch (e) { console.error('[ros]', evt, e); } }); }
  _setState(s) { if (this.state !== s) { this.state = s; this._emit('state', s); } }

  /* ---- connection ------------------------------------------------- */
  connect(url, { demo = false } = {}) {
    this.disconnect(true);
    this.url = url; this.demo = demo; this.want = true; this._retry = 0;
    this._open();
  }

  disconnect(silent = false) {
    this.want = false;
    clearTimeout(this._retryTimer);
    const s = this.sock; this.sock = null;
    if (s) { try { s.close(); } catch (e) { /* ignore */ } }
    for (const c of this.calls.values()) { clearTimeout(c.t); c.rej(new Error('disconnected')); }
    this.calls.clear(); this.goals.clear();
    this._setState('closed');
    if (!silent) this._emit('close');
  }

  _open() {
    this._setState('connecting');
    let s;
    try { s = this.demo ? new FakeSocket() : new WebSocket(this.url); }
    catch (e) { this._emit('error', e.message); this._scheduleRetry(); return; }
    this.sock = s;
    s.onopen = () => {
      if (this.sock !== s) return;
      this._retry = 0;
      this._setState('open');
      // After a reconnect, restore everything we had before.
      for (const [t, v] of this.subs) this._sendSub(t, v);
      for (const [t, type] of this.adv) this._send({ op: 'advertise', topic: t, type });
      this._emit('open');
    };
    s.onmessage = ev => {
      if (this.sock !== s) return;
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      this._onMsg(m, typeof ev.data === 'string' ? ev.data.length : 0);   // length = size in characters (about bytes for rosbridge JSON)
    };
    s.onerror = () => { /* onclose follows */ };
    s.onclose = () => {
      if (this.sock !== s) return;
      this.sock = null;
      for (const c of this.calls.values()) { clearTimeout(c.t); c.rej(new Error('disconnected')); }
      this.calls.clear();
      this._setState('closed');
      this._emit('close');
      if (this.want) this._scheduleRetry();
    };
  }

  _scheduleRetry() {
    clearTimeout(this._retryTimer);
    const delay = Math.min(5000, 800 * Math.pow(2, this._retry++));
    this._emit('retry', delay);
    this._retryTimer = setTimeout(() => { if (this.want) this._open(); }, delay);
  }

  _send(o) { if (this.sock && this.state === 'open') this.sock.send(JSON.stringify(o)); }

  /* ---- topics ------------------------------------------------------ */
  _sendSub(topic, v) {
    const m = { op: 'subscribe', topic, type: v.type };
    if (v.opts.throttle) m.throttle_rate = v.opts.throttle;   // ms between messages (none = every message)
    if (v.opts.queue) m.queue_length = v.opts.queue;
    this._send(m);
  }

  /* Returns an "unsubscribe" function. Several callers can share one topic. */
  subscribe(topic, type, cb, opts = {}) {
    let s = this.subs.get(topic);
    if (!s) { s = { type, opts, cbs: new Set() }; this.subs.set(topic, s); this._sendSub(topic, s); }
    else if ((opts.throttle || 0) < (s.opts.throttle || 0)) {
      // Another page already listens to this topic at a slower rate than this caller wants:
      // ask rosbridge to send faster (a repeated subscribe on the same topic updates the rate).
      s.opts = Object.assign({}, s.opts, { throttle: opts.throttle || 0 });
      this._sendSub(topic, s);
    }
    s.cbs.add(cb);
    return () => {
      s.cbs.delete(cb);
      if (!s.cbs.size && this.subs.get(topic) === s) { this.subs.delete(topic); this._send({ op: 'unsubscribe', topic }); }
    };
  }

  advertise(topic, type) { this.adv.set(topic, type); this._send({ op: 'advertise', topic, type }); }
  publish(topic, msg) { this._send({ op: 'publish', topic, msg }); }

  /* ---- services ---------------------------------------------------- */
  callService(service, args = {}, timeout = 4000) {
    return new Promise((res, rej) => {
      if (this.state !== 'open') { rej(new Error('not connected')); return; }
      const id = 'call_' + (++this._id);
      const t = setTimeout(() => { this.calls.delete(id); rej(new Error('timeout: ' + service)); }, timeout);
      this.calls.set(id, { res, rej, t });
      this._send({ op: 'call_service', id, service, args });
    });
  }

  async ping() { const t = performance.now(); await this.callService('/rosapi/get_time', {}, 2500); return performance.now() - t; }

  /* ---- actions (long-running goals) ---------------------------------- */
  sendActionGoal(action, type, args, handlers = {}) {
    const id = 'goal_' + (++this._id);
    this.goals.set(id, Object.assign({ action }, handlers));
    this._send({ op: 'send_action_goal', id, action, action_type: type, args, feedback: true });
    return id;
  }
  cancelActionGoal(id) {
    const g = this.goals.get(id);
    this._send({ op: 'cancel_action_goal', id, action: g ? g.action : '' });
  }

  /* ---- incoming messages ------------------------------------------ */
  _onMsg(m, len = 0) {
    this.net.msgs++; this.net.bytes += len; this.net._m++; this.net._b += len;
    switch (m.op) {
      case 'publish': {
        let r = this.rx.get(m.topic);
        if (!r) { r = { n: 0, hz: 0, hz5: 0, b: 0, bps: 0, size: 0, last: 0, total: 0, hist: [] }; this.rx.set(m.topic, r); }
        r.n++; r.b += len; r.size = len; r.last = Date.now(); r.total++;
        const s = this.subs.get(m.topic);
        if (s) s.cbs.forEach(cb => { try { cb(m.msg, m.topic); } catch (e) { console.error('[ros] cb', m.topic, e); } });
        break;
      }
      case 'service_response': {
        const c = this.calls.get(m.id); if (!c) break;
        clearTimeout(c.t); this.calls.delete(m.id);
        if (m.result === false) c.rej(new Error(typeof m.values === 'string' ? m.values : 'service call failed'));
        else c.res(m.values);
        break;
      }
      case 'action_feedback': { const g = this.goals.get(m.id); if (g && g.onFeedback) g.onFeedback(m.values); break; }
      case 'action_result': {
        const g = this.goals.get(m.id); if (!g) break;
        this.goals.delete(m.id);
        if (g.onResult) g.onResult(m.status, m.values, m.result !== false);
        break;
      }
      case 'status': {
        this._emit('status', m);
        const g = m.id && this.goals.get(m.id);
        if (g && m.level === 'error') { this.goals.delete(m.id); if (g.onError) g.onError(m.msg); }
        break;
      }
    }
  }
}
