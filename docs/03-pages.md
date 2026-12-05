# 3. Pages

A home page (`index.html`), then seven Studio pages (`studio.html`) in three groups. Each Studio page replaces something you would otherwise do in a terminal.

## Home page (`index.html`)
TurtleBot3 first, then TB3 Studio, in the order a new visitor needs it. Line drawings with small animations instead of screenshots:

- **Hero:** **Open Studio** and **Try the demo robot**, then a drawn Studio window showing the Live page: the sidebar, the LiDAR view of the robot in a room (the sweep turns, scan points light up), pose, forward speed and battery. Under it, what TB3 Studio works with: TurtleBot3 Burger, ROS 2 Jazzy, Gazebo, rosbridge, Chrome.
- Sections are numbered 01 to 06, so the page reads in order.
- **Meet TurtleBot3:** the Burger from the side, its four plates dropping into place; five numbered parts (LiDAR, Raspberry Pi, OpenCR, battery, wheel motors) with the topic each one publishes. Point at a part to light it up. Key numbers: 0.22 m/s, 2.84 rad/s, 360° LiDAR, ROS 2.
- **How it talks:** five topics as streams of ticks (one tick = one message), `/cmd_vel` flowing the other way.
- **TB3 Studio features:** six small moving pictures: live LiDAR view, health checks (the LiDAR breaks and recovers), driving with the safety guard (slows in the band, stops at the line), topics, nodes and graph, and the demo robot (driving around inside a browser window).
- **From terminal to Studio** (dark band): a terminal types real `ros2` commands one by one, and a table shows which Studio page replaces each one.
- **How it works:** TurtleBot3 → rosbridge → TB3 Studio, with data and commands moving along the wires.
- **Connect**, made for people new to ROS 2: a switch between **Simulation (Gazebo)** and **Real TurtleBot3**, then three steps: 1 install once (rosbridge + clone and build `tb3_studio` in the TurtleBot3 workspace; a folded "set it up from zero" box with the ROBOTIS e-manual steps; real robot: SBC setup link), 2 one command (`ros2 launch tb3_studio studio.launch.py gazebo:=true` / `bringup:=true`), 3 open the printed address `http://ROBOT-IP:8080`. Every command box says where to run it and has a copy button; every step says what you should see. Beside it: the connection details, an "Open your robot's Studio" box (type the IP, it opens `http://IP:8080`), a link to the demo robot. Below: six common problems and their fixes.
- **Footer:** links, the version, and a plain note that TB3 Studio is an independent project, not made by ROBOTIS.

The animations only run while they are on screen and are switched off for people who ask their system for less motion.

![Pages of TB3 Studio](diagrams/page-map.svg)

## Terminal command → Studio page

| In a terminal | In Studio |
|---|---|
| `ros2 topic list` | Topics |
| `ros2 topic echo /scan` | Topics, click `/scan` |
| `ros2 topic pub --once /topic ...` | Publish |
| `ros2 service list` | Services |
| `ros2 service call /name ...` | Services, pick one, Call |
| `ros2 action list` | Services, the **Actions** group |
| `ros2 node list`, `ros2 node info /node` | Nodes |
| `ros2 param list / get / set` | Nodes, pick a node |
| `rqt_graph` | Graph |
| `ros2 run turtlebot3_teleop teleop_keyboard` | Live, Drive pad (arrow keys or WASD) |
| `ros2 topic echo /rosout` | Live, Robot log |
| `ros2 topic echo /battery_state` | Live, Battery |

## Robot

### Live
**Before connecting** (only when Studio was not opened from the robot) it asks for the robot's IP right on the page (just the IP is enough: Studio adds `ws://` and port 9090), or offers the demo robot.

The main page. A **LiDAR scene** (robot view or world view, zoom), the **pose** (x, y, heading, distance travelled), the **Drive pad** with speed sliders and the safety guard, a **speed chart**, **obstacle distances** on four sides, the **battery** and the **robot log** (`/rosout`).
*Uses:* `/scan`, `/odom`, `/battery_state`, `/rosout`, publishes `/cmd_vel`.

### Health
Fifteen checks that run twice a second, in six areas: connection, odometry, LiDAR, motion, battery and robot log. A check must stay true for a moment before it counts, so there is no flicker. When something is wrong it names the evidence and what to check. The coloured pill in the top bar shows the state on every page.
*Examples:* "No data from the robot", "`/odom` stopped", "LiDAR output looks broken", "Robot moves without a command", "Battery low", "Position jumped", "Error message in the robot log".
*On the demo robot* you can switch faults on with **Try a fault**.

![The Health page](screenshots/health.png)

## Channels

### Topics
Every topic the robot publishes, **grouped** by what it carries:

| Group | Contains |
|---|---|
| Sensors | LiDAR, IMU, battery, cameras, range sensors |
| Motion | `/cmd_vel`, `/odom`, `/joint_states` |
| Frames | `/tf`, `/tf_static`, `/robot_description` |
| System | `/rosout`, `/parameter_events`, `/clock` |
| Actions | the hidden topics each action uses |
| Other | anything else |

Well-known topics have a one-line explanation. Click a topic to watch its **latest message** as JSON (Pause, Copy). Studio listens only while it is selected.

![The Topics page](screenshots/topics.png)

### Publish
Pick a topic (the message type is filled in), press **Fill with an example** to get a blank message of that type, edit the JSON and publish once. A velocity is blocked while the safety guard is on.

### Services
Every service, in groups: **Robot** (the ones specific to your robot), **rosapi**, **Parameters** (every node has these, so there are many), **Actions** and **System**. Click one: its type and an example request are filled in. Press **Call service** and read the reply. Recent calls are kept as buttons.

![The Services page](screenshots/services.png)

## ROS 2 system

### Nodes
The programs (nodes) running on the robot, in two groups: **Robot** and **Link to Studio** (rosbridge, rosapi). Each has one plain line saying what it does. Pick one and the page shows, in this order: what it **sends** and **listens to** (click a topic to watch it live on the Topics page), the **services** it offers, then its **settings** (parameters). The node's own settings come first; the standard ROS 2 ones every node has (`use_sim_time`, `qos_overrides…`) are folded. Settings can be changed (press Enter; the node checks the value; read-only ones are marked). A search finds a setting, with a **Clear** button when nothing matches.

![The Nodes page](screenshots/nodes.png)

### Graph
Nodes on the sides, topics in the middle, lines for publish and subscribe. Click a node or topic to highlight what it connects to. A switch shows or hides the system topics.

![The Graph page](screenshots/graph.png)

## Top bar and Settings

- **Health pill** (opens Health), **connection pill** (address, link delay), **Connect / Disconnect**.
- **Settings:** robot address, *keep checking health on every page*, safety guard distances.
- Opened from the robot (`http://ROBOT-IP:8080`, see the README), Studio connects to that robot by itself.
- Links: `studio.html?demo=1` starts the demo robot, `studio.html?robot=ws://IP:9090` connects to that address, `studio.html#topics` (and so on) opens a page. The logo goes back to the home page.
