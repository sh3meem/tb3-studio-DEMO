# 2. How it works

## The three parts

1. **The robot** runs ROS 2 nodes that publish topics (`/odom`, `/scan`, `/imu` ...).
2. **rosbridge** (`rosbridge_websocket` + `rosapi`) listens on port 9090. It speaks JSON over a WebSocket (the *rosbridge protocol*).
3. **Studio** is a web page. Its JavaScript opens the WebSocket to the robot, asks for what it needs and draws it.

The page comes **from the robot**: `ros2 launch tb3_studio studio.launch.py` starts rosbridge and `tb3_studio_web`, a small web server (plain Python) that hands out `studio.html`, the home page, `css/` and `js/` on port 8080, and nothing else. It is not in the data path: after the page has loaded, the browser talks to rosbridge directly. Because the page and rosbridge come from the same machine, Studio fills in the robot address by itself (`ws://<the page's host>:9090`). The same files also work without any server: double-click `studio.html` and type the IP.

## Inside the browser

![What happens inside the browser](diagrams/data-flow.svg)

**Watching (data in).** `rosbridge.js` keeps the connection and counts every message. `Feeds` decides which topics are worth listening to. It subscribes **only to what the open page needs** and stops when you leave the page. The latest values are kept in one place (`S`), and the pages draw from it.

**Acting (commands out).** Keys, buttons and forms send rosbridge messages: `publish` (driving, Publish page), `call_service` (Services page, parameters). Driving goes through the **safety guard**, which slows and stops before an obstacle.

### rosbridge messages Studio uses

| Message | Used for |
|---|---|
| `subscribe` / `unsubscribe` | Watching a topic (with a rate limit) |
| `advertise` / `publish` | Driving, the Publish page |
| `call_service` | rosapi (`/rosapi/topics`, `/rosapi/nodes`, `/rosapi/services`, `/rosapi/node_details`, `/rosapi/message_details` ...), parameters (`<node>/get_parameters` ...), your own service calls |

## The files

| File | Job |
|---|---|
| `package.xml`, `CMakeLists.txt` | The ROS 2 package `tb3_studio`. The build only installs files (nothing to compile) |
| `launch/studio.launch.py` | Starts rosbridge and the Studio page; `gazebo:=true` or `bringup:=true` also start the robot |
| `scripts/tb3_studio_web` | The small web server: only the pages, css/ and js/; a strict security header; prints the address to open |
| `index.html` | The home page: features, how it works, connect, about, FAQ |
| `studio.html` | Studio: sidebar, every page, settings |
| `css/studio.css` | The look (frosted glass, one accent colour), shared by both pages |
| `css/landing.css`, `js/landing.js` | The home page: layout, drawings and animations; its menu, copy buttons and "open your robot's Studio" form |
| `js/rosbridge.js` | The rosbridge client: connect, reconnect, subscribe, publish, call, counters |
| `js/app.js` | The shell: state, Feeds, Live page, Drive pad and guard, Topics page, settings, switching pages |
| `js/panels.js` | Battery card, Publish, Nodes and parameters, Graph |
| `js/services.js` | Services (actions are listed here too) |
| `js/health.js` | The 15 health checks and the Health page |
| `js/demo.js` | A pretend robot with the same protocol, so Studio works without ROS |
| `tests/` | For developers: the automatic checks (`npm test`) and the robot check (`npm run robot -- IP`). Need Node 18+ and Chrome |

There is **no build step** and **no package to install**. What you read in the repository is what the browser runs.

## Pages and data (one picture)

![Pages of TB3 Studio](diagrams/page-map.svg)

## Safety

- **Driving guard.** Studio looks at the live LiDAR scan. Driving toward an obstacle slows down inside the slow-down band (default 0.35 m) and stops at the stop distance (default 0.30 m). Both are in Settings.
- **The guard only covers Studio's Drive pad.** A velocity sent from the Publish page skips it, so Studio blocks that while the guard is on.
- **The robot keeps its last velocity** until it receives a new one. Press Stop (or Space) when you finish driving. Studio also sends a stop when you leave the Live page, switch browser tabs or the window loses focus.
- **Parameters change the running node immediately.** Read-only ones are marked.

## Privacy and security

- Studio talks **only to the robot** (the one it was opened from, or the address you type), plus Google Fonts for the typeface. There is no account, no tracking, no analytics, no cost.
- Studio never puts robot data into the page as HTML (only as text), so a strange topic name or message cannot run code.
- rosbridge has **no password**. Anyone on your network who can reach port 9090 can control the robot. Use it on a network you trust.
- Browser rule worth knowing: a page from a website (`https://`) may not open a plain `ws://` connection to a robot on your network (Safari blocks it; Chrome asks for permission first). Opening Studio from the robot (or the downloaded `studio.html`) avoids this.

## Limits you should know

- Studio listens at a limited rate (for example the LiDAR at a few Hz) so the browser stays smooth. To measure a topic's full rate, use `npm run robot -- ROBOT-IP` or `ros2 topic hz`.
- The Graph and Nodes pages call rosapi for each node; on a big robot they take a moment.
- Used in Chrome and Safari (Mac) and Firefox (Ubuntu). Tested against the demo robot (`npm test`) and the Gazebo robot (`npm run robot`, plus the manual tests in the test plan). A physical TurtleBot3 has not been tested yet.
