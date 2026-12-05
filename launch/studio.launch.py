"""TB3 Studio on the robot: one command starts rosbridge and the Studio page.

    ros2 launch tb3_studio studio.launch.py

Then open the address it prints (http://ROBOT-IP:8080) in a browser on any
computer or phone on the same network. Studio connects to the robot by itself.

Options (name:=value):
    gazebo:=true      also start the TurtleBot3 world in Gazebo (simulation)
    bringup:=true     also start the real robot (run this on the robot)
    rosbridge:=false  do not start rosbridge (it is already running)
    port:=8080        port of the Studio page
    rosbridge_port:=9090
"""
import os

from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, GroupAction, IncludeLaunchDescription
from launch.conditions import IfCondition
from launch.launch_description_sources import AnyLaunchDescriptionSource, PythonLaunchDescriptionSource
from launch.substitutions import LaunchConfiguration, PathJoinSubstitution
from launch_ros.actions import Node
from launch_ros.substitutions import FindPackageShare


def generate_launch_description():
    # The TurtleBot3 launch files read this. Keep the user's choice if it is set.
    os.environ.setdefault('TURTLEBOT3_MODEL', 'burger')

    port = LaunchConfiguration('port')
    rosbridge_port = LaunchConfiguration('rosbridge_port')

    def included(package, launch_file, condition, source=PythonLaunchDescriptionSource, arguments=None):
        # Scoped group: an included file's arguments stay inside it. Without this,
        # rosbridge's own "port" (9090) would replace our "port" (8080).
        return GroupAction([IncludeLaunchDescription(
            source(PathJoinSubstitution([FindPackageShare(package), 'launch', launch_file])),
            launch_arguments=(arguments or {}).items())], scoped=True, condition=condition)

    return LaunchDescription([
        DeclareLaunchArgument('gazebo', default_value='false',
                              description='Also start the TurtleBot3 world in Gazebo'),
        DeclareLaunchArgument('bringup', default_value='false',
                              description='Also start the real TurtleBot3 (run this on the robot)'),
        DeclareLaunchArgument('rosbridge', default_value='true',
                              description='Start rosbridge (set false if it already runs)'),
        DeclareLaunchArgument('port', default_value='8080',
                              description='Port of the Studio page'),
        DeclareLaunchArgument('rosbridge_port', default_value='9090',
                              description='Port of rosbridge'),

        # The robot: simulation or the real one (both optional)
        included('turtlebot3_gazebo', 'turtlebot3_world.launch.py',
                 IfCondition(LaunchConfiguration('gazebo'))),
        included('turtlebot3_bringup', 'robot.launch.py',
                 IfCondition(LaunchConfiguration('bringup'))),

        # rosbridge: lets the browser talk to ROS 2
        included('rosbridge_server', 'rosbridge_websocket_launch.xml',
                 IfCondition(LaunchConfiguration('rosbridge')),
                 source=AnyLaunchDescriptionSource, arguments={'port': rosbridge_port}),

        # The Studio page
        Node(package='tb3_studio', executable='tb3_studio_web', name='tb3_studio_web', output='screen',
             arguments=['--port', port, '--rosbridge-port', rosbridge_port]),
    ])
