# TB3 Studio

A live studio for a **TurtleBot3 running ROS 2**, in your browser. It shows what the robot is doing (its LiDAR, position, topics, services, nodes and health) and lets you drive it with a safety guard. It replaces the terminal commands you would otherwise type to understand your robot.

**Nothing to install on your computer.** TB3 Studio is a ROS 2 package. One command on the robot starts rosbridge and hands out the Studio page; you open `http://ROBOT-IP:8080` in any browser, on a computer or a phone.

![The TB3 Studio home page](docs/screenshots/home.png)

![The Live page of Studio](docs/screenshots/live.png)

*Screenshots are taken with the built-in demo robot.*

## Try it in 10 seconds

Double-click `studio.html` in this folder and press **Try the demo robot**: a simulated TurtleBot3 drives around a room inside your browser. No ROS, no robot.

## Connect your TurtleBot3

![How TB3 Studio is connected](docs/diagrams/architecture.svg)

The robot side needs **Ubuntu 24.04 with ROS 2 Jazzy** and the ROBOTIS TurtleBot3 packages (simulation: your Ubuntu machine; real robot: its Raspberry Pi). On a Mac or Windows, run Ubuntu in a virtual machine (for example UTM on a Mac). The home page (**Connect**) has the same steps with copy buttons.

**1. Install once**: rosbridge, and TB3 Studio next to TurtleBot3 in your workspace:

```bash
sudo apt update && sudo apt install -y ros-jazzy-rosbridge-suite
cd ~/turtlebot3_ws/src
git clone https://github.com/sh3meem/tb3-studio-DEMO.git
cd ~/turtlebot3_ws && colcon build --packages-select tb3_studio
source install/setup.bash
```

TurtleBot3 is in another folder? Use your own workspace instead of `~/turtlebot3_ws`. No TurtleBot3 yet? Follow the [ROBOTIS e-manual](https://emanual.robotis.com/docs/en/platform/turtlebot3/quick-start/) (Jazzy) first.

**2. Start the robot and Studio** with one command:

```bash
ros2 launch tb3_studio studio.launch.py gazebo:=true      # simulation: Gazebo + rosbridge + Studio
ros2 launch tb3_studio studio.launch.py bringup:=true     # real robot (on the robot): bringup + rosbridge + Studio
ros2 launch tb3_studio studio.launch.py                   # the robot already runs: rosbridge + Studio only
```

It prints the address to open:

```
  TB3 Studio is ready. Open it in a browser on the same network:
      http://192.168.64.2:8080
```

**3. Open that address** on any computer or phone on the same network. Studio comes from the robot and connects to it by itself.

Options: `port:=8081` (another page port), `rosbridge_port:=9091`, `rosbridge:=false` (rosbridge already runs).

### Without the package

Start only rosbridge (`ros2 launch rosbridge_server rosbridge_websocket_launch.xml`), double-click `studio.html` in this folder on your computer and type the robot's IP. Tested in Chrome and Safari.

### Why not a website?

A page loaded from a website (`https://`) is not allowed to open a plain connection (`ws://`) to a robot on your home or lab network: Safari blocks it, and newer Chrome asks for permission first. When the robot hands out the page itself, browser and robot are on the same network, so it just works. A website version (for example GitHub Pages) is still good for the home page and the demo robot.

## What it shows

| Group | Page | What you get | The terminal way |
|---|---|---|---|
| **Robot** | **Live** | LiDAR scene, pose, speed, battery, robot log, and a drive pad (arrow keys work too) | `teleop_keyboard`, `ros2 topic echo /scan` |
| | **Health** | 15 automatic checks in 6 areas. Says what is wrong and how to fix it | reading many terminals at once |
| **Channels** | **Topics** | Everything the robot publishes, grouped. Click one to watch its live message | `ros2 topic list`, `ros2 topic echo` |
| | **Publish** | Send one message to any topic | `ros2 topic pub --once` |
| | **Services** | Every service the robot offers (actions too). Call one, read the answer | `ros2 service list`, `ros2 service call` |
| **ROS 2 system** | **Nodes** | Each running program: what it sends and listens to, and its settings (editable) | `ros2 node info`, `ros2 param get/set` |
| | **Graph** | Which node talks to which topic | `rqt_graph` |

## Safety

The Drive pad has a **safety guard**: it slows down near obstacles and stops before them (Settings has the distances). It only limits driving *from Studio*, so Studio blocks moving commands from the Publish page while the guard is on. Stop is always one click (or Space) away. rosbridge has no password: anyone on the same network can reach the robot, so use a network you trust.

## If something does not work

| You see | Try |
|---|---|
| `ros2: command not found` | ROS 2 is not loaded in this terminal: `source /opt/ros/jazzy/setup.bash` |
| Package `rosbridge_server` not found | `sudo apt install ros-jazzy-rosbridge-suite` |
| Package `turtlebot3_…` not found | Load your workspace: `source ~/turtlebot3_ws/install/setup.bash` |
| "Disconnected", nothing happens | Is rosbridge running (port 9090)? Is the IP right? Same network? |
| Package `tb3_studio` not found | Load your workspace: `source ~/turtlebot3_ws/install/setup.bash`, or do step 1 |
| The address does not open | Is step 2 still running? Same network? A firewall may block it: `sudo ufw allow 8080,9090/tcp` |
| Port 8080 is busy | Add `port:=8081` to the command |
| Connected, but no LiDAR | The LiDAR driver is not running, or the Gazebo world is paused |

## Project layout

```
tb3-studio/           (the ROS 2 package tb3_studio)
├── package.xml       the ROS 2 package description
├── CMakeLists.txt    installs the pages, the launch file and the web server (nothing to compile)
├── launch/
│   └── studio.launch.py   starts rosbridge + the Studio page (+ Gazebo or the robot, if asked)
├── scripts/
│   └── tb3_studio_web     the small web server that hands out the pages (Python, no packages)
├── index.html        the home page: TurtleBot3, features, how it works, how to connect, FAQ
├── studio.html       TB3 Studio itself
├── css/
│   ├── studio.css    the look (shared by both pages)
│   └── landing.css   the home page layout
├── js/
│   ├── rosbridge.js  talks to rosbridge (connect, subscribe, publish, call)
│   ├── app.js        Studio's shell: connection, Live, Topics, settings
│   ├── panels.js     battery, Publish, Nodes, Graph
│   ├── services.js   Services page
│   ├── health.js     Health page: the 15 checks
│   ├── demo.js       the demo robot (a pretend rosbridge)
│   └── landing.js    the home page: menu, copy buttons, animations
├── tests/            checks for developers (need Node 18+ and Chrome)
└── docs/             how it works, pages, test plan, decisions, diagrams
```

## For developers: tests

Needs [Node](https://nodejs.org) 18 or newer, Python 3 and Chrome. Not needed to use Studio.

```bash
npm test                          # 98 checks: every page on the demo robot, and the package's web server
npm run robot -- 192.168.64.2     # checks a real robot or Gazebo through rosbridge, and saves a report
```

## Documentation

| Read | To learn |
|---|---|
| [docs/01-overview.md](docs/01-overview.md) | What Studio is, who it is for, what is in and out of scope |
| [docs/02-how-it-works.md](docs/02-how-it-works.md) | The architecture, the data flow, the files, safety and privacy |
| [docs/03-pages.md](docs/03-pages.md) | Every page, and which terminal command it replaces |
| [docs/04-lifecycle.md](docs/04-lifecycle.md) | The development lifecycle, the phases and the roadmap |
| [docs/05-test-plan.md](docs/05-test-plan.md) | A checklist for testing on the real robot |
| [docs/06-decisions.md](docs/06-decisions.md) | Why it is built this way, and what is still open |

## Status

Version 2.5. Built for TurtleBot3 Burger on ROS 2 Jazzy. New in 2.5: TB3 Studio is a ROS 2 package; one launch starts rosbridge and the Studio page, and Studio connects to the robot it came from by itself. Tested against the demo robot (98 checks) and the Gazebo robot (`npm run robot`). TB3 Studio is an independent project, not made by ROBOTIS.

Source code: https://github.com/sh3meem/tb3-studio-DEMO
