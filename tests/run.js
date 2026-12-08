/* =====================================================================
   tests/run.js  -  automatic checks for TB3 Studio

   Opens the pages straight from this folder (file://), the same way a user
   does by double-clicking them, in a headless Chrome with the DEMO robot
   (no ROS needed), and checks the home page and every Studio page.

       npm test            (or: node tests/run.js)

   Needs Node 18+ and Chrome or Chromium. If Chrome is not found,
   set the CHROME environment variable to its path.

   These tests prove the PAGES work. Whether a real robot answers the same
   way is checked with: npm run robot -- ROBOT-IP   (see robot-check.js)
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');

const ROOT = path.resolve(__dirname, '..');
const base = pathToFileURL(ROOT).href + '/';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || !detail ? '' : '   -> ' + detail));
}
const section = t => console.log('\n' + t);

(async () => {
  let b;
  try {
    section('1. The project files');
    const refs = f => [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/(?:src|href)="((?:css|js)\/[^"]+)"/g)].map(m => m[1]);
    const used = [...new Set([...refs('index.html'), ...refs('studio.html')])];
    check('every css and js file the pages load exists', used.length >= 9 && used.every(f => fs.existsSync(path.join(ROOT, f))), used.filter(f => !fs.existsSync(path.join(ROOT, f))).join(' '));
    const onDisk = ['css', 'js'].flatMap(d => fs.readdirSync(path.join(ROOT, d)).map(f => d + '/' + f));
    check('no unused css or js files in the folder', onDisk.every(f => used.includes(f)), onDisk.filter(f => !used.includes(f)).join(' '));
    check('no server is needed (no server.js)', !fs.existsSync(path.join(ROOT, 'server.js')));

    b = await launch(1440, 900);
    const ev = async code => b.eval(code);

    section('2. The home page');
    await b.goto(base + 'index.html'); await sleep(800);
    check('the home page has its headline and two ways in', /See what your TurtleBot3 is/.test(await ev(`document.querySelector('h1').textContent`)) &&
      (await ev(`document.querySelectorAll('a[href="studio.html"]').length`)) >= 3 && (await ev(`document.querySelectorAll('a[href="studio.html?demo=1"]').length`)) >= 3);
    const missing = await ev(`[...document.querySelectorAll('a[href^="#"]')].map(a=>a.getAttribute('href')).filter(h=>h.length>1 && !document.querySelector(h))`);
    check('every menu link points to a section that exists', missing.length === 0, JSON.stringify(missing));
    check('TurtleBot3 comes first, then TB3 Studio, terminal, how it works, connect, FAQ', (await ev(`[...document.querySelectorAll('main section[id]')].map(x=>x.id).join(',')`)) === 'turtlebot3,studio,terminal,how,connect,faq');
    check('drawings, not screenshots', (await ev('document.images.length')) === 0 && (await ev(`document.querySelectorAll('.anim svg, .anim .term').length`)) >= 10);
    const H = await ev('document.documentElement.scrollHeight');
    await b.resize(1440, H); await sleep(1500);
    check('the moving pictures play when they are on screen', (await ev(`[...document.querySelectorAll('.anim')].every(x=>x.classList.contains('play'))`)) === true);
    check('the LiDAR sweep and scan points are drawn', (await ev(`document.querySelectorAll('.window .scan-dot').length`)) > 40 && (await ev(`getComputedStyle(document.querySelector('.window .sweep')).animationName`)) === 'spin');
    check('the hero shows a Studio window with the Live page', (await ev(`document.querySelector('.window .ws-item.on').textContent.trim()`)) === 'Live' && (await ev(`document.querySelectorAll('.window .wcard').length`)) === 4);
    check('a "works with" strip lists the real stack', (await ev(`[...document.querySelectorAll('.works li')].map(l => l.textContent.trim()).join('|')`)) === 'TurtleBot3 Burger|ROS 2 Jazzy|Gazebo|rosbridge|Chrome');
    check('the terminal types real ROS 2 commands', (await ev(`[...document.querySelectorAll('.term .tl.c')].map(l => l.textContent.trim()).join('|')`)).startsWith('$ ros2 topic list|$ ros2 topic hz /scan') && (await ev(`getComputedStyle(document.querySelector('.term .l1')).animationName`)) === 't1');
    check('each terminal command maps to a Studio page', (await ev(`document.querySelectorAll('table.map tbody tr').length`)) >= 6);
    check('the footer says TB3 Studio is independent of ROBOTIS', /not made by ROBOTIS/.test(await ev(`document.querySelector('.lf-bottom').textContent`)) && (await ev(`document.querySelectorAll('.lfoot nav a').length`)) >= 8);
    await ev(`document.querySelector('.parts li[data-part="3"]').dispatchEvent(new MouseEvent('mouseenter'))`);
    check('pointing at a TurtleBot3 part lights it up in the drawing', (await ev(`document.querySelector('.burger .layer[data-part="3"]').classList.contains('hl')`)) === true);
    await ev(`document.querySelector('.parts li[data-part="3"]').dispatchEvent(new MouseEvent('mouseleave'))`);
    await b.resize(1440, 900);
    await ev(`document.querySelector('[data-copy="c1"]').click()`); await sleep(200);
    check('a Copy button copies the command', /Copied/.test(await ev(`document.querySelector('#toast').textContent`)));
    const shown = id => ev(`!!document.querySelector('#${id}').offsetParent`);
    check('Connect starts with the simulation steps', (await ev(`document.querySelector('#connectBox').dataset.mode`)) === 'sim' && await shown('c1') && await shown('t1') && !(await shown('t1r')));
    check('four steps: clone, build, run, open', (await ev(`[...document.querySelectorAll('.csteps > li h3')].map(h => h.firstChild.textContent.trim()).join(',')`)) === 'Clone,Build,Run,Open');
    check('step 1 clones TB3 Studio into the workspace src folder', /cd ~\/turtlebot3_ws\/src\ngit clone https:\/\/github\.com\/sh3meem\/tb3-studio-DEMO\.git/.test(await ev(`document.querySelector('#c1').textContent`)));
    check('step 2 installs rosbridge and builds only tb3_studio', /ros-jazzy-rosbridge-suite[\s\S]*colcon build --packages-select tb3_studio[\s\S]*source install\/setup\.bash/.test(await ev(`document.querySelector('#c2').textContent`)));
    check('people with another workspace name are told what to change', /another name/.test(await ev(`document.querySelector('.hint-line').textContent`)));
    check('step 3: your robot in terminal 1, Studio in terminal 2', (await ev(`document.querySelector('#t1').textContent`)) === 'ros2 launch turtlebot3_gazebo turtlebot3_world.launch.py' && (await ev(`document.querySelector('#s2').textContent`)) === 'ros2 launch tb3_studio studio.launch.py');
    check('step 4: open http://ROBOT-IP:8080, nothing to install on the computer', /http:\/\/192\.168\.64\.2:8080/.test(await ev(`document.querySelector('.csteps').textContent`)) && !/node server|localhost:8080/.test(await ev('document.body.textContent')));
    check('multi-line commands keep one command per line', (await ev(`document.querySelector('#c2').textContent.split('\\n').length`)) === 4 && (await ev(`getComputedStyle(document.querySelector('#c2')).whiteSpace`)) === 'pre');
    check('no long setup inside Connect: new users get the ROBOTIS e-manual link and the demo', (await ev(`!document.querySelector('#connect details') && document.querySelectorAll('#connect .cmd').length`)) === 5 && /emanual\.robotis\.com/.test(await ev(`document.querySelector('.no-robot').innerHTML`)));
    check('each command box says where to run it', (await ev(`[...document.querySelectorAll('.csteps .cmd')].every(x => x.querySelector('.where'))`)) === true && (await ev(`document.querySelector('#c1').closest('.cmd').querySelector('.where').innerText.trim()`)) === 'On Ubuntu');
    await ev(`document.querySelector('#modeReal').click()`); await sleep(150);
    check('the "Real TurtleBot3" tab shows the robot steps (bringup, on the robot)', (await ev(`document.querySelector('#modeReal').getAttribute('aria-selected')`)) === 'true' && await shown('t1r') && !(await shown('t1')) && /turtlebot3_bringup robot\.launch\.py/.test(await ev(`document.querySelector('#t1r').textContent`)) && (await ev(`document.querySelector('#c1').closest('.cmd').querySelector('.where').innerText.trim()`)) === 'On the robot');
    await ev(`document.querySelector('#modeReal').dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}))`); await sleep(150);
    check('arrow keys move between the two tabs', (await ev(`document.querySelector('#connectBox').dataset.mode`)) === 'sim' && (await ev(`document.activeElement.id`)) === 'modeSim');
    await ev(`(()=>{document.querySelector('#quickUrl').value='not an address!'; document.querySelector('#quickForm').requestSubmit();})()`); await sleep(200);
    check('a wrong robot address is refused with a hint', (await ev(`document.querySelector('#quickUrl').getAttribute('aria-invalid')`)) === 'true');
    await ev(`(()=>{document.querySelector('#quickUrl').value='ws://192.168.64.2:9090'; document.querySelector('#quickForm').requestSubmit();})()`); await sleep(2000);
    check('a full ws:// address opens the Studio in this folder, connected to it', /studio\.html\?robot=ws%3A%2F%2F192\.168\.64\.2%3A9090(#live)?$/.test(await ev('location.href')) && (await ev('cfg.url')) === 'ws://192.168.64.2:9090');
    await ev('disconnect()'); await sleep(300);
    await b.goto(base + 'studio.html#topics'); await sleep(1500);
    check('a link like studio.html#topics opens that Studio page', (await ev(`document.querySelector('#viewTitle').textContent`)) === 'Topics');
    await b.goto(base + 'studio.html'); await sleep(1200);
    check('Studio\'s start screen asks for the robot IP right there', (await ev(`document.querySelector('#emptyUrl').checkVisibility()`)) === true && (await ev(`document.querySelector('#emptyDemo').checkVisibility()`)) === true);
    await ev(`(()=>{document.querySelector('#emptyUrl').value='10.0.0.5'; document.querySelector('#emptyForm').requestSubmit();})()`); await sleep(300);
    check('typing just the IP connects to ws://IP:9090', (await ev('cfg.url')) === 'ws://10.0.0.5:9090' && (await ev('ros.want')) === true);
    await ev('disconnect()'); await sleep(300);
    await ev(`(()=>{document.querySelector('#emptyUrl').value='not an ip!'; document.querySelector('#emptyForm').requestSubmit();})()`); await sleep(300);
    check('a wrong address is refused with a hint', (await ev('cfg.url')) === 'ws://10.0.0.5:9090' && /Type the robot/.test(await ev(`document.querySelector('#toast').textContent`)));
    check('the Studio logo leads back home', (await ev(`document.querySelector('.brand').getAttribute('href')`)) === 'index.html');
    for (const w of [390, 320]) {
      await b.goto(base + 'index.html'); await b.resize(w, 800); await sleep(600);
      check(`the home page fits at ${w}px wide`, (await ev(`document.documentElement.scrollWidth > innerWidth + 1`)) === false);
    }
    check('the phone menu opens and closes', (await ev(`getComputedStyle(document.querySelector('#navLinks')).display`)) === 'none' &&
      (await ev(`(document.querySelector('#navToggle').click(), getComputedStyle(document.querySelector('#navLinks')).display)`)) === 'flex' &&
      (await ev(`(document.querySelector('#navToggle').click(), getComputedStyle(document.querySelector('#navLinks')).display)`)) === 'none');
    await b.resize(1440, 900);

    await b.goto(base + 'studio.html?demo=1');
    await sleep(2500);
    const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
    const text = sel => ev(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent`);
    const goto = async v => { await click(`.rail-btn[data-view="${v}"]`); await sleep(900); };

    section('3. Sidebar and pages');
    const heads = await ev(`[...document.querySelectorAll('.rail-head')].map(x=>x.textContent).join('|')`);
    check('sidebar has the three groups', heads === 'Robot|Channels|ROS 2 system', heads);
    const pages = { live: 'Live', health: 'Health', topics: 'Topics', publish: 'Publish', services: 'Services', params: 'Nodes', graph: 'Graph' };
    for (const [v, title] of Object.entries(pages)) {
      await goto(v);
      const shown = await ev(`JSON.stringify([...document.querySelectorAll('.view')].filter(x=>!x.hidden).map(x=>x.id))`);
      check(`page "${title}" opens alone`, (await text('#viewTitle')) === title && shown === JSON.stringify(['view-' + v]), shown);
    }
    check('the old Navigate and Actions pages are gone', (await ev(`!document.querySelector('[data-view="nav"], #view-nav, [data-view="actions"], #view-actions')`)) === true);
    check('no Nav2, AI or MCP text left in the page', (await ev(`!/nav2|\\bMCP\\b|\\bAI\\b/i.test(document.body.innerText)`)) === true);

    section('4. Live: driving');
    await goto('live');
    const x0 = await ev('S.pose.x');
    await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowUp',key:'ArrowUp',bubbles:true}))`);
    await sleep(1800);
    await ev(`document.body.dispatchEvent(new KeyboardEvent('keyup',{code:'ArrowUp',key:'ArrowUp',bubbles:true}))`);
    await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',key:' ',bubbles:true}))`);
    await sleep(500);
    const x1 = await ev('S.pose.x');
    check('the Up arrow key drives the robot forward', x1 - x0 > 0.05, `x ${x0} -> ${x1}`);
    check('LiDAR scan arrives (360 beams)', (await ev('S.scan ? S.scan.n : 0')) === 360);
    check('battery card shows a percentage', /^\d+$/.test(await text('#batPct')));

    section('5. Topics');
    await goto('topics');
    const chips = await ev(`[...document.querySelectorAll('#topicCats .chip')].map(x=>x.firstChild.textContent.trim()).join('|')`);
    check('topic groups are listed', /^All\|Sensors\|Motion\|Frames\|System/.test(chips), chips);
    check('topics are grouped under headings', (await ev(`document.querySelectorAll('#topicBody tr.grp').length`)) >= 4);
    await ev(`[...document.querySelectorAll('#topicCats .chip')].find(x=>/^Sensors/.test(x.textContent)).click()`);
    await sleep(200);
    const sensorRows = await ev(`[...document.querySelectorAll('#topicBody tr[data-topic]')].map(x=>x.dataset.topic).join(',')`);
    check('the Sensors group holds /battery_state, /imu, /scan', sensorRows === '/battery_state,/imu,/scan', sensorRows);
    await ev(`document.querySelector('#topicBody tr[data-topic="/scan"]').click()`);
    await sleep(1500);
    check('selecting a topic shows its live message', /ranges/.test(await text('#inspBody')));
    await ev(`[...document.querySelectorAll('#topicCats .chip')].find(x=>/^All/.test(x.textContent)).click()`);

    section('6. Publish');
    await goto('publish');
    await ev(`(()=>{const t=document.querySelector('#pubTopic'); t.value='/cmd_vel'; t.dispatchEvent(new Event('change'));})()`);
    check('picking a topic fills in its message type', /TwistStamped/.test(await ev(`document.querySelector('#pubType').value`)));
    await click('#pubTemplate'); await sleep(700);
    check('"Fill with an example" builds a message', /"twist"/.test(await ev(`document.querySelector('#pubJson').value`)));
    await click('#pubSend'); await sleep(700);
    check('a zero velocity can be published', /Published once/.test(await text('#pubNote')), await text('#pubNote'));
    await ev(`document.querySelector('#pubJson').value = JSON.stringify({header:{stamp:{sec:0,nanosec:0},frame_id:''},twist:{linear:{x:0.2,y:0,z:0},angular:{x:0,y:0,z:0}}})`);
    await click('#pubSend'); await sleep(500);
    check('a velocity is blocked by the safety guard', /Blocked by the safety guard/.test(await text('#pubNote')));

    section('7. Services');
    await goto('services'); await sleep(1500);
    const svcChips = await ev(`[...document.querySelectorAll('#svcCats .chip')].map(x=>x.firstChild.textContent.trim()).join('|')`);
    check('service groups are listed', svcChips === 'Robot|rosapi|Parameters|All', svcChips);
    check('the Robot group is selected first', (await ev(`document.querySelector('#svcCats .chip[aria-selected="true"]').firstChild.textContent.trim()`)) === 'Robot');
    await ev(`[...document.querySelectorAll('#svcBody tr')].find(r=>/reset_odometry/.test(r.textContent)).click()`);
    await sleep(900);
    check('clicking a service fills the call form', (await ev(`document.querySelector('#svcName').value`)) === '/demo/reset_odometry' && /Trigger/.test(await ev(`document.querySelector('#svcType').value`)));
    await click('#svcCall'); await sleep(900);
    check('calling the service shows the reply', /"success": true/.test(await text('#svcOut')), await text('#svcOut'));
    await ev(`[...document.querySelectorAll('#svcCats .chip')].find(x=>/^Parameters/.test(x.textContent)).click()`);
    await sleep(300);
    check('parameter services show their type without asking the robot', (await ev(`[...document.querySelectorAll('#svcBody .t-type')].every(x=>/rcl_interfaces\\/srv\\//.test(x.textContent))`)) === true);

    section('8. Nodes and parameters');
    await goto('params'); await sleep(1500);
    check('four nodes are listed', (await ev(`document.querySelectorAll('#nodeList .node-btn').length`)) === 4);
    check('nodes are grouped: robot first, then the link to Studio', (await ev(`[...document.querySelectorAll('#nodeList .node-group')].map(x=>x.textContent).join('|')`)) === 'Robot|Link to Studio');
    check('each robot node says in one line what it does', (await ev(`[...document.querySelectorAll('#nodeList .node-btn')].filter(b=>b.querySelector('.nb-info')).length`)) === 4);
    check('before a pick, the page says what to do', (await ev(`!document.querySelector('#pickHint').hidden && document.querySelector('#pNode').hidden`)) === true);
    await ev(`[...document.querySelectorAll('#nodeList .nb-name')].find(x=>x.textContent==='/turtlebot3_node').click()`);
    await sleep(1500);
    check('the node shows a plain description', /wheels/i.test(await text('#pNodeInfo')), await text('#pNodeInfo'));
    check('what the node sends and listens to is shown as topics', (await ev(`[...document.querySelectorAll('#ioPub .io-chip')].some(x=>x.textContent==='/odom') && [...document.querySelectorAll('#ioSub .io-chip')].some(x=>x.textContent==='/cmd_vel')`)) === true);
    check('its own settings come first; standard ROS 2 settings are folded', (await ev(`[...document.querySelectorAll('#paramBody tr:not(.std-row) .t-name')].map(x=>x.firstChild.textContent).join(',')`)) === 'motors.profile_acceleration_constant,wheels.radius,wheels.separation' && /Standard ROS 2 settings \(1\)/.test(await text('.std-toggle')));
    await click('.std-toggle'); await sleep(200);
    check('unfolding shows use_sim_time', /use_sim_time/.test(await text('#paramBody')));
    await ev(`(()=>{const i=document.querySelector('#paramFilter'); i.value='wheels'; i.dispatchEvent(new Event('input'));})()`); await sleep(200);
    check('the search narrows the settings', (await ev(`document.querySelectorAll('#paramBody tr:not(.std-row)').length`)) === 2);
    await ev(`(()=>{const i=document.querySelector('#paramFilter'); i.value='nothing_like_this'; i.dispatchEvent(new Event('input'));})()`); await sleep(200);
    check('a search with no result says so, with a Clear button', /No setting matches/.test(await text('#paramEmpty')) && !!(await ev(`!!document.querySelector('#paramEmpty button')`)));
    await click('#paramEmpty button'); await sleep(200);
    check('Clear brings the settings back', (await ev(`document.querySelector('#paramFilter').value`)) === '' && (await ev(`document.querySelectorAll('#paramBody tr').length`)) >= 4);
    await ev(`[...document.querySelectorAll('#ioPub .io-chip')].find(x=>x.textContent==='/odom').click()`); await sleep(800);
    check('clicking a topic opens it live on the Topics page', (await ev('S.view')) === 'topics' && (await text('#inspTitle')) === '/odom');

    section('9. Graph');
    await goto('graph'); await sleep(1500);
    check('the graph draws nodes and topics', (await ev(`document.querySelectorAll('#graphSvg text').length`)) >= 8);

    section('10. Health');
    await goto('health'); await sleep(2500);
    check('a healthy robot shows "All checks passing"', /All checks passing/.test(await text('#healthHero')), await text('#healthHero'));
    check('there are six areas', (await ev(`document.querySelectorAll('#groupGrid > *').length`)) === 6);
    await ev(`ros.sock.server.inject('lidar')`); await sleep(6000);
    check('a broken LiDAR is detected', !/All checks passing/.test(await text('#healthHero')) && /LiDAR/i.test(await ev(`document.querySelector('#view-health').innerText`)));
    await ev(`ros.sock.server.inject('clear')`); await sleep(6000);
    check('the fault clears when the cause is gone', /All checks passing/.test(await text('#healthHero')), await text('#healthHero'));
    await ev(`ros.sock.server.inject('pause')`); await sleep(5500);
    check('a paused simulation is named as paused (/clock still arrives, but its time stands still)', /No data from the robot/.test(await ev(`document.querySelector('#view-health').innerText`)) && /simulation time \(\/clock\) has stopped too/.test(await ev(`document.querySelector('#view-health').innerText`)));
    await ev(`ros.sock.server.inject('clear')`); await sleep(6000);
    check('it clears after the simulation runs again', /All checks passing/.test(await text('#healthHero')), await text('#healthHero'));

    section('11. Link delay');
    check('the round trip to rosbridge is still measured for the top bar', typeof (await ev('S.lat')) === 'number');

    section('12. Studio at phone widths (no sideways scrolling)');
    for (const w of [390, 320]) {
      await b.resize(w, 800); await sleep(400);
      const bad = [];
      for (const v of Object.keys(pages)) {
        await ev(`document.querySelector('.rail-btn[data-view="${v}"]').click()`); await sleep(500);
        if (await ev(`document.documentElement.scrollWidth > innerWidth + 1`)) bad.push(v);
      }
      check(`all pages fit at ${w}px wide`, bad.length === 0, 'overflow on: ' + bad.join(', '));
    }

    section('13. Console');
    check('no errors were logged in the browser console', b.logs.length === 0, b.logs.slice(0, 3).join(' | '));
  } catch (e) {
    check('the test run itself', false, e.stack || e.message);
  } finally {
    if (b) b.close();
  }

  await packageChecks();

  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}.`);
  process.exit(failed ? 1 : 0);
})();

/* 14. The ROS 2 package: ros2 launch tb3_studio studio.launch.py on the robot.
   ROS is not needed here: the files are checked, and the small web server (plain Python) is started for real. */
async function packageChecks() {
  section('14. The ROS 2 package (tb3_studio)');
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const pkg = read('package.xml'), cmake = read('CMakeLists.txt'), launchPy = read('launch/studio.launch.py');
  const version = JSON.parse(read('package.json')).version;
  check('no MIT licence left (no LICENSE file; package.xml and package.json agree), with a real maintainer email', !fs.existsSync(path.join(ROOT, 'LICENSE')) && /<license>All rights reserved<\/license>/.test(pkg) && /<maintainer email="[^"@]+@(?!example\.com)[^"]+">/.test(pkg) && JSON.parse(read('package.json')).license === 'UNLICENSED');
  check('package.xml: the package is called tb3_studio, same version as package.json', /<name>tb3_studio<\/name>/.test(pkg) && pkg.includes(`<version>${version}</version>`) && /<exec_depend>rosbridge_server<\/exec_depend>/.test(pkg));
  check('CMakeLists installs the pages, css/, js/, the launch file and the web server', ['index.html studio.html', 'DIRECTORY css js', 'DIRECTORY launch', 'PROGRAMS scripts/tb3_studio_web'].every(s => cmake.includes(s)));
  check('the launch file starts rosbridge and the Studio page (Gazebo and bringup optional)', ['rosbridge_websocket_launch.xml', "executable='tb3_studio_web'", "'gazebo'", "'bringup'", 'turtlebot3_world.launch.py'].every(s => launchPy.includes(s)));
  check('included launch files are boxed (scoped), so rosbridge\'s "port" cannot change the Studio page port', launchPy.includes('GroupAction([IncludeLaunchDescription(') && launchPy.includes('scoped=True') && (launchPy.match(/IncludeLaunchDescription\(/g) || []).length === 1);
  check('the web server is executable', (fs.statSync(path.join(ROOT, 'scripts/tb3_studio_web')).mode & 0o111) !== 0);

  const { spawn } = require('child_process');
  const http = require('http');
  const port = 18000 + Math.floor(Math.random() * 1000);
  const web = spawn('python3', [path.join(ROOT, 'scripts/tb3_studio_web'), '--port', String(port), '--ros-args', '-r', '__node:=x'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let said = ''; web.stdout.on('data', d => { said += d; }); web.stderr.on('data', d => { said += d; });
  const get = p => new Promise(res => http.get({ host: '127.0.0.1', port, path: p }, r => { let body = ''; r.on('data', d => { body += d; }); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body })); }).on('error', e => res({ status: 0, error: e.message })));
  try {
    for (let i = 0; i < 30 && !/is ready/.test(said); i++) await sleep(100);
    check('the web server starts and prints the address to open', /TB3 Studio is ready/.test(said) && new RegExp(`http://[^\\s]+:${port}`).test(said), said.trim().split('\n')[0]);
    const home = await get('/');
    check('http://ROBOT-IP:8080/ opens Studio, with the security header', home.status === 200 && /<title>Studio/.test(home.body) && /script-src 'self'/.test(home.headers['content-security-policy'] || ''));
    const pages = await Promise.all(['/index.html', '/css/studio.css', '/js/app.js'].map(get));
    check('the home page, css and js are served', pages.every(r => r.status === 200));
    const hidden = await Promise.all(['/package.xml', '/docs/03-pages.md', '/scripts/tb3_studio_web', '/css/', '/../package.xml'].map(get));
    check('nothing else is served (package files, docs, folders)', hidden.every(r => r.status === 404), hidden.map(r => r.status).join(','));

    // The home page box: typing the robot's IP opens the robot's own Studio
    const b3 = await launch(1200, 800, ['--no-proxy-server']);
    try {
      await b3.goto(base + 'index.html'); await sleep(800);
      await b3.eval(`(()=>{document.querySelector('#quickUrl').value='127.0.0.1:${port}'; document.querySelector('#quickForm').requestSubmit();})()`); await sleep(1500);
      check('"Open your robot\'s Studio" (type the IP) opens http://ROBOT-IP:8080', (await b3.eval('location.href')).startsWith(`http://127.0.0.1:${port}/`) && /Studio/.test(await b3.eval('document.title')));
    } finally { b3.close(); }

    // Studio opened from the robot connects to that robot by itself (needs a network address, not localhost)
    const ip = Object.values(require('os').networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal);
    if (!ip) check('Studio opened from the robot picks the robot address by itself', true, 'skipped: no network address');
    else {
      const b2 = await launch(1200, 800, ['--no-proxy-server']);
      try {
        await b2.goto(`http://${ip.address}:${port}/`); await sleep(1500);
        check('Studio opened from the robot picks the robot address by itself', (await b2.eval('cfg.url')) === `ws://${ip.address}:9090` && (await b2.eval('ros.want')) === true, await b2.eval('cfg.url'));
      } finally { b2.close(); }
    }
  } finally { web.kill('SIGINT'); }
}

