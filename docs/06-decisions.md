# 6. Decisions and open questions

A short log of what was decided and why, so the reasons are not lost. Newest thinking wins; a decision can be changed, but write down why.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Studio is a live studio for ROS projects**, not a learning platform | The goal is a clear picture of a running project without typing scripts in terminals |
| D2 | **Distribute as a git repository** people clone, not as a hosted website | Simplest, free, works with a robot on a private network. A website (`https://`) cannot open plain `ws://` to a robot on a private network (Safari blocks it, Chrome asks first), so a website is only for reading and the demo (D21) |
| D3 | **TurtleBot3 first**, other ROS 2 robots later | Make one robot excellent, then generalise. The pages already read standard ROS 2 data |
| D4 | **The robot side is the official ROBOTIS packages plus rosbridge**, installed separately | Studio ships no robot-side code, so there is nothing to keep in sync |
| D5 | **No Nav2, maps or goals in Studio** (removed 3 Dec 2026) | Keeps Studio simple. Navigation can return as its own page |
| D6 | **No AI chat, MCP or "explain" feature in Studio** (removed 3 Dec 2026) | It was not working the way it was wanted. Old code is kept in `_archive/` |
| D7 | **Nothing that costs money** | No paid services, accounts or API keys |
| D8 | **Plain HTML, CSS and JavaScript. No build step, no packages** | Easy to read, easy to clone, nothing to break on update |
| D9 | **The browser talks to the robot directly.** The web server only hands out the page (D21) | No robot data on a server; small attack surface |
| D10 | **A built-in demo robot and automatic tests** | Develop and test without ROS; catch mistakes early |
| D11 | **Nothing is deleted.** Old files move to `_archive/` | You decide what to remove |
| D12 | **Pages grouped as Robot, Channels, ROS 2 system** | Matches how people think about ROS 2: what the robot does, what flows through it, what is running |
| D13 | **A home page first** (4 Dec 2026): `/` explains the TurtleBot3 first, then TB3 Studio's features, how it works, how to connect, FAQ. Line drawings with small animations, no screenshots. Studio moves to `/studio.html`; old links still work | Studio is made for TurtleBot3, so the robot comes first. Inspired by the clear product pages of Rerun and Foxglove. Same light look as Studio, so it feels like one product. Drawings stay sharp and never go out of date like screenshots |
| D14 | **No Actions page** (4 Dec 2026). Actions are listed in their own group on the Services page | A basic TurtleBot3 has no actions, so the page was almost always empty |
| D15 | **AI assistant + MCP server tried again and removed** (4 Dec 2026, kept in `_archive/removed-ai-mcp-2026-12-04/`) | Built and tested (read-only MCP server, one-click Claude Desktop install), but too slow and too hard to connect to be useful next to Studio's own instant pages. D6 stands |
| D16 | **A home page that looks like a finished product** (4 Dec 2026, old version in `_archive/before-legit-home-2026-12-04/`): a drawn Studio window in the hero, a "works with" list, numbered sections, a terminal-to-Studio section, a full footer | Shows the real product at first glance. Only true claims: no invented users, reviews or stars, and a clear note that it is not made by ROBOTIS |
| D17 | **Connect steps for beginners** (4 Dec 2026, replaced by D22; old version in `_archive/before-beginner-connect-2026-12-04/`): Simulation / Real robot switch, a one-time install step, where to run each command, what you should see | New users have no rosbridge and no TurtleBot3 packages, and the Gazebo launch needs `TURTLEBOT3_MODEL`. Install commands follow the ROBOTIS e-manual (Jazzy), Gazebo via `ros-jazzy-ros-gz` as gazebosim.org recommends |
| D18 | **No Speed page** (5 Dec 2026, code in `_archive/removed-speed-page-2026-12-05/`) | It repeated other places: the round trip is in the top bar, data stopping is caught by Health, and measured rates for the thesis come from `npm run robot`.. On the home page its card became **Demo robot** |
| D19 | **No server: open `studio.html` directly** (5 Dec 2026, `server.js` kept in `_archive/removed-server-2026-12-05/`) | Studio is plain files and needs nothing a server gives (no fetch, no modules). Double-clicking works in Chrome and Safari (tested by Mohammed). A website (https) is worse: Safari blocks `ws://` to the robot, Chrome asks for local-network permission. Phones: `python3 -m http.server` in the folder. The tests open the pages from the folder too |
| D20 | **Studio asks for the robot IP on its start screen** (5 Dec 2026) | A first-time user who double-clicks `studio.html` should not have to find Settings. Just the IP is enough: `ws://` and port 9090 are added |
| D21 | **TB3 Studio is a ROS 2 package; the robot hands out the page** (5 Dec 2026, on GitHub as sh3meem/tb3-studio-DEMO) | The usual way for robot web tools (ROSboard, Vizanti): one command on the robot, then any computer or phone opens `http://ROBOT-IP:8080`. Page and rosbridge share a machine, so Studio fills in the address itself, and no browser rule gets in the way. `tb3_studio_web` is plain Python (no packages), so the robot needs nothing new except rosbridge. D19 stays true as the backup: the same files open by double-click |
| D22 | **Connect is four steps for someone who already has TurtleBot3** (5 Dec 2026, old version in `_archive/before-simple-connect-2026-12-05/`): clone, build, run (own robot in terminal 1, Studio in terminal 2), open | The usual user already has ROS 2 and TurtleBot3 in their own workspace. New users get one link to the ROBOTIS e-manual instead of a long setup box |
| D23 | **The launch file boxes each included launch file** (`GroupAction(scoped=True)`, 5 Dec 2026) | The first install from GitHub showed the bug: rosbridge's own `port` argument (9090) replaced the page's `port` (8080) |
| D24 | **rosbridge, not an own WebSocket server** (5 Dec 2026) | ROSboard uses its own server; rosbridge is the standard tool and gives topics, publishing, services, parameters and the node list for free. Its JSON is heavier, which Studio handles by listening only to what is on screen, with rate limits |
| D25 | **No live charts on the Topics page** (5 Dec 2026, code in `_archive/removed-topic-charts-2026-12-05/`) | Built (click a number, see it over time, like `rqt_plot`), then removed: not useful enough. The Live page keeps its speed chart |
| D26 | **MIT licence** (5 Dec 2026) | The simplest common licence: anyone may use, change and share the code if they keep the copyright line. `LICENSE`, `package.xml` and `package.json` agree |

## Open questions

| # | Question | Who decides |
|---|---|---|
| Q1 | **Thesis scope.** The approved thesis title mentions MCP; Studio has none now. Does Studio alone fit the title, or does an MCP part return? | You and your supervisor |
| Q3 | **Other browsers.** Chrome is tested automatically; Safari (Mac) and Firefox (Ubuntu) were used by hand. Edge and phones are untested | Test later |
| Q4 | **Which robot next?** Waffle Pi (camera) is the natural second one | You |
| Q5 | **Real-robot differences.** Checked on the demo robot and on Gazebo (test plan results). A physical TurtleBot3 is still untested | When a robot is available |
