# 1. Overview

## What TB3 Studio is

TB3 Studio is a **live studio for a ROS 2 robot**, running in a web browser. For now it is made for the **TurtleBot3 Burger** on **ROS 2 Jazzy**.

It answers the questions you normally answer by typing commands in several terminals:

- What is my robot publishing? (topics)
- What can I ask it to do? (services; actions are listed with them)
- Which programs are running, and how are they connected? (nodes, graph)
- Is something wrong? (health)
- What does the LiDAR see, and can I drive it? (live)

You see all of it in one window, and you can click instead of type.

## The big picture

![How TB3 Studio is connected](diagrams/architecture.svg)

- The **robot** (or the Gazebo simulation) runs the official ROBOTIS TurtleBot3 packages. Studio does not change them.
- **rosbridge** is one extra program on the robot. It turns ROS 2 messages into JSON on a WebSocket, which a browser can read.
- **TB3 Studio** is plain HTML, CSS and JavaScript. It runs in your browser and connects to rosbridge directly.
- TB3 Studio is a **ROS 2 package** (`tb3_studio`). `ros2 launch tb3_studio studio.launch.py` on the robot starts rosbridge and a small web server that hands out the page; you open `http://ROBOT-IP:8080`, and the page talks to rosbridge directly. Without the package, double-clicking `studio.html` works too.

## Who it is for

- A student or developer who has a TurtleBot3 (real or simulated) and wants to **see** how ROS 2 works while it runs.
- Someone who wants a quick **health check** of a robot before a test.
- Later: anyone with another ROS 2 robot (see the roadmap).

## What is in scope (now)

| In | Why |
|---|---|
| Topics: list, group, watch live, publish | The core of ROS 2 |
| Services: list, call (actions listed in their own group) | The second core idea |
| A home page | Explains Studio and how to connect before you open it |
| Nodes, parameters, graph | Shows the architecture of the running system |
| Live view and driving with safety guard | The "feel" of the robot |
| Health checks | Tells you when something is wrong |
| Built-in demo robot | Try it, develop it, test it without ROS |

## What is out of scope (now)

| Out | Why |
|---|---|
| Navigation, maps, SLAM, Nav2 goals | Removed on purpose to keep Studio simple. May come back as a separate page later |
| AI chat and MCP | Removed on purpose (decision log, D6) |
| Recording and replaying data | Later |
| Cameras and 3D robot model | Later (the Burger has no camera) |
| Other robots | Later. The pages read standard ROS 2 data, but are only tested on TurtleBot3 |
| A cloud or website version | A website cannot reach a robot on a private network (decision D21). The robot hands out the page itself |

## Words used in this project

| Word | Meaning |
|---|---|
| **Topic** | A named stream of messages. `/scan` carries LiDAR data. Many nodes can listen |
| **Service** | A question with one answer. You ask, a node replies once |
| **Action** | A long task with feedback and a result, such as "drive to this point" |
| **Node** | One running ROS 2 program |
| **Parameter** | A setting of a node that can be read and changed while it runs |
| **rosbridge** | The program that lets a browser talk to ROS 2 |
| **rosapi** | Part of rosbridge: it can list topics, services and nodes |
