# 4. Development lifecycle and roadmap

## The loop

Every feature, small or big, goes round the same loop. A feature is only **verified** after the real-robot step.

![Development lifecycle](diagrams/lifecycle.svg)

| Step | What happens | Done when |
|---|---|---|
| **Plan** | Write what the feature shows and which ROS 2 data it needs | One sentence of "what it is for" and the topics / services involved |
| **Build** | Make the smallest version. Keep it plain: no framework, no packages | It works on the demo robot |
| **Test on the demo robot** | `npm test`. Add a check for the new feature | All checks pass, no console errors |
| **Test on the real robot** | Follow [the test plan](05-test-plan.md) on the VM or robot | Every line is Pass, or the failure is written down |
| **Works?** | Yes: release. No: fix and build again | |
| **Release** | Update the docs and screenshots, write the version in `package.json`, tag it in git | The README matches what the app does |

## The phases

| Phase | What | State |
|---|---|---|
| **0 Learn** | ROS 2 Jazzy, Gazebo, TurtleBot3 on a Mac with an Ubuntu VM | Done |
| **1 Live view** | LiDAR scene, pose, drive pad with guard, battery, robot log, health checks | Done |
| **2 Channels and system** | Topics (grouped), Publish, Services (with actions), Nodes, Graph, Speed. Home page. Clean project layout, docs, tests | **Built.** Tested on the demo robot only |
| **3 Real-robot test** | You run the test plan. We fix what the robot shows us (response formats, rates, thresholds) | **Next** |
| **4 Publish** | GitHub repository, screenshots from the real robot, choose a licence, first release tag | Planned |
| **5 Grow** | See the ideas below | Later |

## Definition of done for a release

- [ ] `npm test` passes
- [ ] The test plan is filled in on the real robot (or the failures are listed)
- [ ] README, docs and screenshots match the app
- [ ] No leftovers: no file that the app does not use (older files go to `_archive/`)
- [ ] Version number raised in `package.json`, release tagged

## Versions

`MAJOR.MINOR.PATCH`. **2.0.0** is the first clean release (Nav2, maps, AI chat and MCP removed; new pages; new layout). A fix is a patch (2.0.1), a new page is a minor (2.1.0). 2.1 (a 3D robot model) and 2.2 (an AI assistant page and MCP server) were built and removed again; both are kept in `_archive/`. **2.3.0** adds the home page and folds Actions into Services. **2.4.0** needs no server (open `studio.html` directly), removes the Speed page, and makes Connect and Nodes simpler. **2.5.0** makes TB3 Studio a ROS 2 package: one launch starts rosbridge and the Studio page.

## Ideas for phase 5 (in the order they are likely to help)

| Idea | Why |
|---|---|
| **TF tree page** | Shows how the robot's frames (`odom`, `base_footprint`, `base_scan` ...) connect. A classic ROS 2 beginner problem |
| **Plot any number** | Pick a field of any topic and draw it over time (like a `rqt_plot`) |
| **Interface browser** | Look up the fields of any message, service or action type |
| **Send action goals** | From the Actions group on the Services page |
| **Record and replay** | Save a few seconds of data in the browser and play it back |
| **Other robots** | Make the health checks and topic groups configurable so other ROS 2 robots fit. Test the TurtleBot3 Waffle Pi (it has a camera) first |
| **Camera and 3D model** | Image topics and the URDF model |
| **Hosted version** | Possible later (for example GitHub Pages). A secure page needs `wss://` or the browser's local-network permission, so it needs a real test first. See decision D2 |
