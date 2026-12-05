# 5. Test plan for the real robot

The automatic tests (`npm test`) prove the pages work against the **demo robot**. This plan is for **you**, on **Gazebo or the real robot**, because only the real robot can show whether the data looks the same.

**How to use it:** go through the steps in order. For each one write **Pass**, **Fail** or **Not sure**, and a short note. Copy the table into a file or print it. Do **not** fix things yourself: write down what you saw (screenshot if you can) and we improve it together.

> Safety: test driving in an open space, in Gazebo, or with the real robot where it cannot fall. Keep your hand near the Stop button / Space bar.

## Before you start

| # | Step | Expect |
|---|---|---|
| S1 | Once: clone TB3 Studio and build it (Connect steps 1 and 2, or the README) | `Summary: 1 package finished` |
| S2 | `ros2 launch tb3_studio studio.launch.py gazebo:=true` (real robot: `bringup:=true`, on the robot) | Gazebo / the bringup starts, and it prints `TB3 Studio is ready … http://IP:8080` |
| S3 | On your computer, open that address | Studio opens and says it connects to the robot the page came from |
| S4 | Wait a moment | Top bar turns green and shows a delay in ms |

If S4 fails, use the troubleshooting table in the README and write down what you tried. Without the package: start rosbridge, double-click `studio.html`, type the IP.

## The tests

Fill the last two columns.

| # | Page | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 1 | Live | Look at the LiDAR scene | Dots form the shape of the room. They move when the robot moves | | |
| 2 | Live | Hold **Up arrow** for 2 seconds, then **Space** | Robot moves forward and stops. Pose x changes | | |
| 3 | Live | Drive toward a wall | Slows down, then stops before the wall (guard on) | | |
| 4 | Live | Look at Battery and Robot log | A percentage (or a note that `/battery_state` is missing). Log lines appear | | |
| 5 | Topics | Open the page | Topics are grouped (Sensors, Motion, Frames, System ...). Count matches `ros2 topic list` | | |
| 6 | Topics | Click `/scan`, then `/odom`, `/tf`, `/robot_description` | A live JSON message for each (`/robot_description` may take a moment) | | |
| 7 | Topics | Click Sensors, then Motion | Only that group is shown | | |
| 8 | Publish | Topic `/cmd_vel`, Fill with an example, Publish (all zeros) | "Published once". Nothing moves | | |
| 9 | Publish | Put `0.05` in `linear.x`, Publish | Blocked by the safety guard | | |
| 10 | Services | Open, click **Robot** | The services of your robot (compare with `ros2 service list`) | | |
| 11 | Services | Click `/rosapi/get_time`, Call | A reply with a time | | |
| 12 | Services | Click the **Parameters** group | Many rows with a type (`rcl_interfaces/srv/...`) | | |
| 13 | Services | Call any other robot service that is safe (for example one that only reads) | A reply or a clear error text | | |
| 14 | Services | Look for the **Actions** group | Present only if the robot offers actions. Compare with `ros2 action list` | | |
| 15 | Nodes | Open, pick `/turtlebot3_node` (or the node your robot has) | Publishes / subscribes / services and the parameters are shown | | |
| 16 | Nodes | Compare with `ros2 node info /turtlebot3_node` in a terminal | Same publishers and subscribers | | |
| 17 | Nodes | Change a harmless parameter and change it back | "Applied". `ros2 param get` shows the same value | | |
| 18 | Graph | Open the page, click a node | Its topics highlight. Compare with `rqt_graph` if you like | | |
| 19 | Health | Open with the robot healthy | "All checks passing" (or a real problem, written down) | | |
| 20 | Health | Pause the simulation (Gazebo play/pause), wait 10 s | A fault such as "No data from the robot" or "No odometry" appears. Unpause: it clears | | |
| 21 | Robot check | On your computer: `npm run robot -- ROBOT-IP` | A report with the round trip, the rates and the LiDAR check, saved in `tests/reports/`. Write the `/scan` and `/odom` rates down | | |
| 22 | Link | Stop the launch (Ctrl+C), wait, start it again. Do not reload the page | Studio shows it lost the robot, then reconnects by itself | | |
| 23 | Console | Press F12, open **Console**, use every page once | No red errors. If any: copy the text | | |
| 24 | Phone (optional, real robot) | Open `http://ROBOT-IP:8080` on your phone (same network). A robot in a virtual machine can only be reached from that computer | The robot address is filled in; the bottom bar works; no page scrolls sideways | | |

## Numbers to write down

Useful for the thesis and for tuning Studio.

| What | Value |
|---|---|
| Round trip (top bar, or `npm run robot`) | ms |
| `/scan` rate (Hz) | |
| `/odom` rate (Hz) | |
| `/imu` rate (Hz) | |
| Number of topics / nodes / services | / / |
| Computer, browser and version | |
| Robot: real or Gazebo; ROS 2 version | |

## What to send back

1. The filled table (a photo or a copy is fine).
2. A screenshot of **Topics**, **Services**, **Nodes** and **Health** on the real robot.
3. Any red text from the Console (test 23).

## Results on Gazebo (5 Dec 2026)

Ubuntu 24.04 in UTM on a Mac (M5 Pro), ROS 2 Jazzy, Gazebo Sim 8, TurtleBot3 Burger, Studio in Chrome on the Mac.

| What | Result |
|---|---|
| Install as a client (S1) | Cloned from GitHub into `~/turtlebot3_ws/src`, `colcon build --packages-select tb3_studio`: 1 package finished (0.6 s) |
| Start (S2–S4) | One launch, page at `http://192.168.64.2:8080`, Studio connected by itself |
| Robot check (21) | **41 pass, 2 warn, 0 fail** (warnings: no `/battery_state` in Gazebo) |
| Round trip | median 3 ms (2–15 ms); 4–6 ms in the Studio top bar |
| Rates | `/scan` 4.7 Hz, `/odom` 47.5 Hz, `/imu` 188 Hz, `/joint_states` 691 Hz, `/clock` 698 Hz |
| Robot | 13 topics, 4 nodes, 57 services, 105 parameters, 0 actions |
| LiDAR | 360 points, 91 % with a distance, 0 stuck at the minimum range |
| Driving | 0.05 m/s for 2 s (10 cm asked): 9.4 cm, then stopped. Studio arrow key: 12.8 cm, Space: 0.00 m/s |
| Pages in Chrome (robot check, part 7) | Live, Health, Topics, Services, Nodes, Graph pass; no console errors |
| Fault (20) | Gazebo paused: after about 12 s "No data from the robot", with the advice to check Gazebo's play button. Play: all checks passing again; the fault stays in Recent faults with its time and length |
| Reconnect (22) | Launch stopped: "Reconnecting", Health "Not monitoring" (no false faults). Started again: connected and healthy without a click |
| Phone (24) | Not possible here: the VM's shared network is only reachable from the Mac |

The same robot check on the night before gave the same drive result (9.4 cm) and a round trip of a few ms, so the numbers repeat.

## Known unknowns (we expect to learn these)

| Question | Where it shows |
|---|---|
| Are `…/_action/send_goal` services listed by `/rosapi/services`? | Test 14 |
| Does the Gazebo model publish `/battery_state`? | Test 4 |
| Are the Health thresholds right for your LiDAR and robot? | Tests 19, 20 |
| Does each node get the right one-line description (for example the real LiDAR driver's name)? | Test 15 |
