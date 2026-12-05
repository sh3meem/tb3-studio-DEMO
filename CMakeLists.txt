# tb3_studio - nothing to compile. The build only copies the Studio pages,
# the launch file and the small web server into the install folder.
cmake_minimum_required(VERSION 3.8)
project(tb3_studio)

find_package(ament_cmake REQUIRED)

# The pages: install/tb3_studio/share/tb3_studio/web/
install(FILES index.html studio.html DESTINATION share/${PROJECT_NAME}/web)
install(DIRECTORY css js DESTINATION share/${PROJECT_NAME}/web)

# ros2 launch tb3_studio studio.launch.py
install(DIRECTORY launch DESTINATION share/${PROJECT_NAME})

# ros2 run tb3_studio tb3_studio_web
install(PROGRAMS scripts/tb3_studio_web DESTINATION lib/${PROJECT_NAME})

ament_package()
