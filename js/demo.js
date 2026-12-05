/* =====================================================================
   demo.js  -  a pretend robot, so TB3 Studio works without ROS

   FakeSocket looks like a WebSocket to the client. Behind it,
   FakeRobotServer speaks the same rosbridge JSON messages as the real
   thing: it answers subscribe / publish / call_service
   and invents /odom, /scan, /imu, /tf ... from a small simulated room.

   Handy for: testing the UI, demos on a train, and checking that a bug
   is in the app and not in your ROS setup.  Start it with the
   "Try demo" button or open  index.html?demo=1
   ===================================================================== */

class FakeSocket {
  constructor() {
    this.readyState = 0;
    this.server = new FakeRobotServer(o => this._rx(o));
    this._t = setTimeout(() => { this.readyState = 1; if (this.onopen) this.onopen({}); }, 300);
  }
  send(s) { if (this.readyState === 1) this.server.handle(JSON.parse(s)); }
  _rx(o) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(o) }); }
  close() { clearTimeout(this._t); this.readyState = 3; this.server.stop(); }
}

class FakeRobotServer {
  constructor(out) {
    this.out = out;
    this.subs = new Map();                 // topic -> {throttle, last}
    this.N = 140; this.res = 0.05; this.ox = -3.5; this.oy = -3.5;   // 7 m x 7 m room
    this.grid = this._buildWorld();
    this.x = 0; this.y = 0; this.th = 0;   // robot pose
    this.cmdV = 0; this.cmdW = 0;          // last command (like a real robot, it keeps going until told otherwise)
    this.v = 0; this.w = 0;                // what the wheels really do
    this._logN = 0; this.wl = 0; this.wr = 0;   // wheel angles for /joint_states
    this.bat = 0.86;                       // battery, 0..1
    this.fault = {};                       // faults switched on from the Health view (see inject)
    this.params = {
      '/turtlebot3_node': {
        'wheels.separation': { t: 3, v: 0.16, ro: true, d: 'Distance between the two wheels (m)' },
        'wheels.radius': { t: 3, v: 0.033, ro: true, d: 'Wheel radius (m)' },
        'motors.profile_acceleration_constant': { t: 3, v: 214.577, d: 'Motor acceleration profile' },
        'use_sim_time': { t: 1, v: false },
      },
      '/robot_state_publisher': {
        'publish_frequency': { t: 3, v: 20, r: [0, 1000], d: 'How often transforms are published (Hz)' },
        'ignore_timestamp': { t: 1, v: false },
        'use_sim_time': { t: 1, v: false },
      },
      '/ld08_driver': {
        'frame_id': { t: 4, v: 'base_scan', d: 'Frame name written on every /scan message' },
        'port': { t: 4, v: '/dev/ttyUSB0', ro: true, d: 'USB port of the LiDAR' },
        'qos_overrides./scan.publisher.reliability': { t: 4, v: 'best_effort', ro: true },
        'use_sim_time': { t: 1, v: false },
      },
      '/rosbridge_websocket': {
        'port': { t: 2, v: 9090, ro: true, d: 'Port Studio connects to' },
        'max_message_size': { t: 2, v: 10000000, ro: true },
        'use_sim_time': { t: 1, v: false },
      },
    };
    this.timers = [
      setInterval(() => this._physics(), 33),
      setInterval(() => this._pubOdom(), 50),
      setInterval(() => this._pubScan(), 200),
      setInterval(() => this._pubSlow(), 1000),
    ];
    this._log(20, 'demo_robot', 'Demo robot started. No ROS needed.');
  }
  stop() { this.timers.forEach(clearInterval); }

  /* ---- the world --------------------------------------------------- */
  _i(x) { return Math.floor((x - this.ox) / this.res); }
  _j(y) { return Math.floor((y - this.oy) / this.res); }
  _buildWorld() {
    const N = this.N, g = new Int8Array(N * N);
    const set = (i, j) => { if (i >= 0 && j >= 0 && i < N && j < N) g[j * N + i] = 100; };
    const rect = (x0, y0, x1, y1) => { for (let j = this._j(y0); j <= this._j(y1); j++) for (let i = this._i(x0); i <= this._i(x1); i++) set(i, j); };
    const disc = (cx, cy, r) => {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const x = this.ox + (i + .5) * this.res, y = this.oy + (j + .5) * this.res;
        if (Math.hypot(x - cx, y - cy) <= r) set(i, j);
      }
    };
    const W = 3.45;
    rect(-W, -W, W, -W + .1); rect(-W, W - .1, W, W); rect(-W, -W, -W + .1, W); rect(W - .1, -W, W, W);
    rect(0.9, -1.4, 1.4, -0.5); rect(-2.2, -1.0, -1.2, -0.6); rect(-0.2, 2.0, 0.2, 3.3);
    disc(-1.0, 1.4, .3); disc(1.7, 1.6, .25); disc(-2.4, -2.2, .22);
    return g;
  }
  _occ(x, y) {
    const i = this._i(x), j = this._j(y);
    if (i < 0 || j < 0 || i >= this.N || j >= this.N) return true;
    return this.grid[j * this.N + i] > 50;
  }
  _hit(x, y) { return [[0, 0], [.1, 0], [-.1, 0], [0, .1], [0, -.1]].some(([dx, dy]) => this._occ(x + dx, y + dy)); }

  /* ---- movement ---------------------------------------------------- */
  _physics() {
    const dt = 0.033;
    if (this.fault.frozen || this.fault.pause) { this.v = 0; this.w = 0; this.vAct = 0; return; }   // wheels blocked, or the simulator is paused
    this.v = this.cmdV + (this.fault.drift || 0); this.w = this.cmdW;
    const nx = this.x + this.v * Math.cos(this.th) * dt, ny = this.y + this.v * Math.sin(this.th) * dt;
    if (!this._hit(nx, ny)) { this.x = nx; this.y = ny; this.vAct = this.v; }
    else this.vAct = 0;
    this.th = wrap(this.th + this.w * dt);
  }
  /* ---- publishing -------------------------------------------------- */
  _stamp() { return nowStamp(); }
  _pub(topic, msg) {
    const s = this.subs.get(topic); if (!s) return;
    const now = performance.now();
    if (s.throttle && now - s.last < s.throttle) return;
    s.last = now;
    this.out({ op: 'publish', topic, msg });
  }
  _pubOdom() {
    if (!this.fault.pause || !this.clockStamp) this.clockStamp = nowStamp();
    this._pub('/clock', { clock: this.clockStamp });   // like Gazebo: /clock keeps coming while paused, but its time stands still
    if (this.fault.pause) return;
    this._pub('/odom', {
      header: { stamp: this._stamp(), frame_id: 'odom' }, child_frame_id: 'base_footprint',
      pose: { pose: { position: { x: this.x, y: this.y, z: 0 }, orientation: quatFromYaw(this.th) } },
      twist: { twist: { linear: { x: this.vAct || 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: this.w } } },
    });
    this._pub('/tf', { transforms: [{ header: { stamp: this._stamp(), frame_id: 'odom' }, child_frame_id: 'base_footprint', transform: { translation: { x: this.x, y: this.y, z: 0 }, rotation: quatFromYaw(this.th) } }] });
    this._pub('/imu', {
      header: { stamp: this._stamp(), frame_id: 'imu_link' }, orientation: quatFromYaw(this.th),
      orientation_covariance: [0.0025, 0, 0, 0, 0.0025, 0, 0, 0, 0.0025],
      angular_velocity: { x: 0, y: 0, z: this.w + (Math.random() - .5) * 0.004 }, angular_velocity_covariance: [0.02, 0, 0, 0, 0.02, 0, 0, 0, 0.02],
      linear_acceleration: { x: (Math.random() - .5) * 0.06, y: (Math.random() - .5) * 0.06, z: 9.8 + (Math.random() - .5) * 0.06 }, linear_acceleration_covariance: [0.04, 0, 0, 0, 0.04, 0, 0, 0, 0.04],
    });
    // wheel speeds from the two-wheel model: wheel radius 0.033 m, 0.16 m apart
    const vl = ((this.vAct || 0) - this.w * 0.08) / 0.033, vr = ((this.vAct || 0) + this.w * 0.08) / 0.033;
    this.wl += vl * 0.05; this.wr += vr * 0.05;
    this._pub('/joint_states', { header: { stamp: this._stamp(), frame_id: '' }, name: ['wheel_left_joint', 'wheel_right_joint'], position: [this.wl, this.wr], velocity: [vl, vr], effort: [0, 0] });
  }
  /* latched topics: a real robot sends these once to every new subscriber */
  _pubStatic() {
    const tf = (parent, child, x, y, z) => ({ header: { stamp: this._stamp(), frame_id: parent }, child_frame_id: child, transform: { translation: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    this._pub('/tf_static', { transforms: [tf('base_footprint', 'base_link', 0, 0, 0.010), tf('base_link', 'imu_link', -0.032, 0, 0.068), tf('base_link', 'base_scan', -0.032, 0, 0.172),
      tf('base_link', 'wheel_left_link', 0, 0.08, 0.023), tf('base_link', 'wheel_right_link', 0, -0.08, 0.023), tf('base_link', 'caster_back_link', -0.081, 0, -0.004)] });
  }
  _pubDescription() {
    this._pub('/robot_description', { data: '<?xml version="1.0"?>\n<robot name="turtlebot3_burger">\n  <link name="base_footprint"/>\n  <link name="base_link"/>\n  <link name="base_scan"/>\n  <link name="imu_link"/>\n  <joint name="wheel_left_joint" type="continuous"/>\n  <joint name="wheel_right_joint" type="continuous"/>\n</robot>' });
  }
  _pubScan() {
    if (!this.subs.has('/scan') || this.fault.pause) return;
    const n = 360, inc = TAU / n, r = [];
    for (let k = 0; k < n; k++) {
      const a = this.th + k * inc, ca = Math.cos(a), sa = Math.sin(a);
      let hit = null;
      for (let d = 0.12; d <= 3.5; d += 0.025) if (this._occ(this.x + ca * d, this.y + sa * d)) { hit = d + (Math.random() - .5) * 0.01; break; }
      r.push(this.fault.lidar ? 0.12 : this.fault.blind ? null : hit);   // null = nothing in range (rosbridge turns "inf" into null)
    }
    this._pub('/scan', { header: { stamp: this._stamp(), frame_id: 'base_scan' }, angle_min: 0, angle_max: TAU - inc, angle_increment: inc, range_min: 0.12, range_max: 3.5, ranges: r });
  }
  _pubSlow() {
    if (this.fault.pause) return;
    this.bat = Math.max(0.05, this.bat - 0.0003);
    this._pub('/battery_state', { header: { stamp: this._stamp(), frame_id: '' }, voltage: 10.0 + 2.6 * this.bat, current: -(0.28 + Math.abs(this.vAct || 0) * 1.2), percentage: this.bat, power_supply_status: 2, present: true });
    if (++this._logN % 4 === 0) this._log(20, 'turtlebot3_diff_drive', 'Odometry published at 20 Hz');
  }
  /* Switch a fault on, so the Health view has something to detect. 'clear' puts everything back. */
  inject(kind) {
    const f = this.fault;
    switch (kind) {
      case 'lidar': f.lidar = true; break;                // every beam reports the minimum range
      case 'blind': f.blind = true; break;                // no echo at all
      case 'stuck': f.frozen = true; break;               // commands are ignored by the wheels
      case 'drift': f.drift = 0.1; this.cmdV = 0; break;  // the robot moves without a command
      case 'pause': f.pause = true; break;                // data stops, like a paused simulator
      case 'battery': this.bat = this.bat > 0.2 ? 0.17 : 0.07; break;
      case 'jump': this.x = this.x > 0 ? -2.5 : 2.5; this.y = 2.5; break;
      case 'errors': this._log(40, 'turtlebot3_node', 'Failed to read the motor driver: communication error'); this._log(40, 'turtlebot3_node', 'Check the OpenCR board cable'); break;
      case 'clear': this.fault = {}; this.bat = 0.86; break;
    }
  }
  _log(level, name, msg) { this._pub('/rosout', { stamp: this._stamp(), level, name, msg, file: '', function: '', line: 0 }); }
  /* ---- rosbridge protocol ------------------------------------------ */
  handle(m) {
    switch (m.op) {
      case 'subscribe':
        this.subs.set(m.topic, { throttle: m.throttle_rate || 0, last: 0 });
        if (m.topic === '/tf_static') setTimeout(() => this._pubStatic(), 50);   // latched topics send once
        if (m.topic === '/robot_description') setTimeout(() => this._pubDescription(), 50);
        break;
      case 'unsubscribe': this.subs.delete(m.topic); break;
      case 'publish':
        if (m.topic === '/cmd_vel') {
          const tw = m.msg.twist || m.msg;
          this.cmdV = tw.linear.x; this.cmdW = tw.angular.z;
          this._pub('/cmd_vel', m.msg);                    // a real rosbridge also delivers it to other subscribers
        } else this._log(20, 'demo_robot', 'Received a message on ' + m.topic);
        break;
      case 'call_service': this._service(m); break;
    }
  }
  /* ---- services ---------------------------------------------------- */
  _service(m) {
    const ok = values => this.out({ op: 'service_response', service: m.service, id: m.id, values, result: true });
    const fail = text => this.out({ op: 'service_response', service: m.service, id: m.id, values: text, result: false });
    const svc = m.service, a = m.args || {};
    let k;
    if (svc === '/rosapi/get_time') ok({ time: nowStamp() });
    else if (svc === '/rosapi/topics') {
      const T = DEMO.topics;
      ok({ topics: T.map(t => t[0]), types: T.map(t => t[1]) });
    }
    else if (svc === '/rosapi/nodes') ok({ nodes: Object.keys(DEMO.nodes) });
    else if (svc === '/rosapi/node_details') {
      const n = DEMO.nodes[a.node]; if (!n) fail('unknown node ' + a.node);
      else ok({ publishing: n.pub, subscribing: n.sub, services: [] });
    }
    else if (svc === '/rosapi/action_servers') ok({ action_servers: [] });   // the basic TB3 has no actions
    else if (svc === '/rosapi/services') ok({ services: DEMO.services.map(x => x[0]) });
    else if (svc === '/rosapi/service_type') { k = DEMO.services.find(x => x[0] === a.service); ok({ type: k ? k[1] : '' }); }
    else if (svc === '/rosapi/message_details' || svc === '/rosapi/service_request_details') ok({ typedefs: DEMO.typedefs(a.type) });
    else if (svc === '/demo/enable_motors') ok({ success: true, message: a.data ? 'Motors on' : 'Motors off' });
    else if (svc === '/demo/reset_odometry') { this.x = 0; this.y = 0; this.th = 0; ok({ success: true, message: 'Odometry reset to the origin' }); }
    else if ((k = /^(\/[\w/]+)\/(list_parameters|get_parameters|describe_parameters|set_parameters)$/.exec(svc))) this._paramService(k[1], k[2], a, ok, fail);
    else fail('unknown service ' + svc);
  }

  _paramService(node, op, a, ok, fail) {
    const P = this.params[node]; if (!P) { fail('node not found: ' + node); return; }
    const KEY = { 1: 'bool_value', 2: 'integer_value', 3: 'double_value', 4: 'string_value', 5: 'byte_array_value', 6: 'bool_array_value', 7: 'integer_array_value', 8: 'double_array_value', 9: 'string_array_value' };
    const full = (type, v) => ({ type, bool_value: false, integer_value: 0, double_value: 0, string_value: '', byte_array_value: [], bool_array_value: [], integer_array_value: [], double_array_value: [], string_array_value: [], [KEY[type]]: v });
    if (op === 'list_parameters') ok({ result: { names: Object.keys(P), prefixes: [] } });
    else if (op === 'get_parameters') ok({ values: (a.names || []).map(n => (P[n] ? full(P[n].t, P[n].v) : { type: 0 })) });
    else if (op === 'describe_parameters') {
      ok({ descriptors: (a.names || []).map(n => {
        const p = P[n] || {};
        return { name: n, type: p.t || 0, description: p.d || '', additional_constraints: '', read_only: !!p.ro,
          floating_point_range: p.t === 3 && p.r ? [{ from_value: p.r[0], to_value: p.r[1], step: 0 }] : [],
          integer_range: p.t === 2 && p.r ? [{ from_value: p.r[0], to_value: p.r[1], step: 1 }] : [] };
      }) });
    } else {   // set_parameters
      ok({ results: (a.parameters || []).map(q => {
        const p = P[q.name]; if (!p) return { successful: false, reason: 'parameter not declared' };
        if (p.ro) return { successful: false, reason: 'parameter is read only' };
        const v = q.value[KEY[p.t]];
        if (p.r && (v < p.r[0] || v > p.r[1])) return { successful: false, reason: `value ${v} is outside the allowed range ${p.r[0]} to ${p.r[1]}` };
        p.v = v; this._log(20, node.slice(1), `Set parameter ${q.name} = ${JSON.stringify(v)}`);
        return { successful: true, reason: '' };
      }) });
    }
  }
}

/* What the demo robot says about itself: topics, nodes, services, message layouts. */
const DEMO = {
  topics: [['/battery_state', 'sensor_msgs/msg/BatteryState'], ['/clock', 'rosgraph_msgs/msg/Clock'], ['/cmd_vel', 'geometry_msgs/msg/TwistStamped'],
    ['/imu', 'sensor_msgs/msg/Imu'], ['/joint_states', 'sensor_msgs/msg/JointState'], ['/odom', 'nav_msgs/msg/Odometry'],
    ['/parameter_events', 'rcl_interfaces/msg/ParameterEvent'], ['/robot_description', 'std_msgs/msg/String'], ['/rosout', 'rcl_interfaces/msg/Log'],
    ['/scan', 'sensor_msgs/msg/LaserScan'], ['/tf', 'tf2_msgs/msg/TFMessage'], ['/tf_static', 'tf2_msgs/msg/TFMessage']],
  nodes: {
    '/turtlebot3_node': { pub: ['/odom', '/battery_state', '/imu', '/joint_states', '/tf', '/rosout', '/parameter_events'], sub: ['/cmd_vel'] },
    '/ld08_driver': { pub: ['/scan', '/rosout'], sub: [] },
    '/robot_state_publisher': { pub: ['/tf_static', '/robot_description', '/rosout'], sub: ['/joint_states'] },
    '/rosbridge_websocket': { pub: ['/rosout'], sub: ['/cmd_vel'] },
  },
  services: [['/rosapi/get_time', 'rosapi_msgs/srv/GetTime'], ['/rosapi/nodes', 'rosapi_msgs/srv/Nodes'], ['/rosapi/topics', 'rosapi_msgs/srv/Topics'],
    ['/demo/enable_motors', 'std_srvs/srv/SetBool'], ['/demo/reset_odometry', 'std_srvs/srv/Trigger'],
    ['/turtlebot3_node/list_parameters', 'rcl_interfaces/srv/ListParameters'], ['/turtlebot3_node/get_parameters', 'rcl_interfaces/srv/GetParameters'],
    ['/turtlebot3_node/set_parameters', 'rcl_interfaces/srv/SetParameters'], ['/turtlebot3_node/describe_parameters', 'rcl_interfaces/srv/DescribeParameters']],
  /* message layouts, in the shape rosapi's message_details returns them */
  defs: {
    'builtin_interfaces/Time': [['sec', 'int32'], ['nanosec', 'uint32']],
    'std_msgs/Header': [['stamp', 'builtin_interfaces/Time'], ['frame_id', 'string']],
    'geometry_msgs/Vector3': [['x', 'float64'], ['y', 'float64'], ['z', 'float64']],
    'geometry_msgs/Quaternion': [['x', 'float64'], ['y', 'float64'], ['z', 'float64'], ['w', 'float64']],
    'geometry_msgs/Point': [['x', 'float64'], ['y', 'float64'], ['z', 'float64']],
    'geometry_msgs/Pose': [['position', 'geometry_msgs/Point'], ['orientation', 'geometry_msgs/Quaternion']],
    'geometry_msgs/Twist': [['linear', 'geometry_msgs/Vector3'], ['angular', 'geometry_msgs/Vector3']],
    'geometry_msgs/TwistStamped': [['header', 'std_msgs/Header'], ['twist', 'geometry_msgs/Twist']],
    'geometry_msgs/PoseStamped': [['header', 'std_msgs/Header'], ['pose', 'geometry_msgs/Pose']],
    'geometry_msgs/PoseWithCovariance': [['pose', 'geometry_msgs/Pose'], ['covariance', 'float64', 36]],
    'geometry_msgs/PoseWithCovarianceStamped': [['header', 'std_msgs/Header'], ['pose', 'geometry_msgs/PoseWithCovariance']],
    'std_msgs/String': [['data', 'string']],
    'std_srvs/SetBool_Request': [['data', 'bool']],
    'std_srvs/Trigger_Request': [],
    'rosapi_msgs/GetTime_Request': [],
  },
  typedefs(type) {
    const norm = t => (t || '').replace('/msg/', '/').replace('/srv/', '/');
    const out = [], seen = new Set();
    const add = t => {
      const key = norm(t); if (seen.has(key)) return;
      const d = this.defs[key] || this.defs[key + '_Request']; if (!d) return;
      seen.add(key);
      out.push({ type: this.defs[key] ? key : key + '_Request', fieldnames: d.map(f => f[0]), fieldtypes: d.map(f => f[1]), fieldarraylen: d.map(f => (f[2] != null ? f[2] : -1)), examples: d.map(() => ''), constnames: [], constvalues: [] });
      d.forEach(f => add(f[1]));
    };
    add(type); return out;
  },
};
