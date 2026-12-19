# Optional C module for Lua runtimes WITHOUT the LuaJIT FFI (PUC Lua 5.1-5.4), or LuaJIT as a
# plain module. LuaJIT users normally do not need it: controller_plus/ffi_backend.lua is enough.
#
#   cmake -S integrations/lua -B build/lua -DCMAKE_BUILD_TYPE=Release \
#     -DLUA_INCLUDE_DIR=/path/to/lua/include \
#     -DCONTROLLER_PLUS_SESSION_INCLUDE=/path/to/native-session/include \
#     -DCONTROLLER_PLUS_CORE_INCLUDE=/path/to/native/include \
#     -DCONTROLLER_PLUS_SESSION_LIBRARY=/path/to/libcontroller_plus_session.(dylib|so|dll)
#   cmake --build build/lua -j1
cmake_minimum_required(VERSION 3.16)
project(controller_plus_lua C)
set(CMAKE_C_STANDARD 99)
set(LUA_INCLUDE_DIR "" CACHE PATH "Folder with lua.h and lauxlib.h")
set(CONTROLLER_PLUS_SESSION_INCLUDE "${CMAKE_CURRENT_SOURCE_DIR}/../native-session/include" CACHE PATH "controller_plus_session.h")
set(CONTROLLER_PLUS_CORE_INCLUDE "${CMAKE_CURRENT_SOURCE_DIR}/../native/include" CACHE PATH "controller_plus.h")
set(LUA_LIBRARY "" CACHE FILEPATH "Windows only: the Lua import library")
set(CONTROLLER_PLUS_SESSION_LIBRARY "" CACHE FILEPATH "The built native session shared library")
if(NOT LUA_INCLUDE_DIR OR NOT EXISTS "${LUA_INCLUDE_DIR}/lua.h")
  message(FATAL_ERROR "Set LUA_INCLUDE_DIR to the folder holding lua.h")
endif()
if(NOT CONTROLLER_PLUS_SESSION_LIBRARY OR NOT EXISTS "${CONTROLLER_PLUS_SESSION_LIBRARY}")
  message(FATAL_ERROR "Set CONTROLLER_PLUS_SESSION_LIBRARY to the built native session shared library")
endif()
add_library(controller_plus_core MODULE csrc/controller_plus_lua.c)
set_target_properties(controller_plus_core PROPERTIES PREFIX "" OUTPUT_NAME "controller_plus_core")
if(APPLE)
  # Lua symbols come from the host program.
  target_link_options(controller_plus_core PRIVATE -undefined dynamic_lookup)
  set_target_properties(controller_plus_core PROPERTIES SUFFIX ".so")
endif()
target_include_directories(controller_plus_core PRIVATE "${LUA_INCLUDE_DIR}" "${CONTROLLER_PLUS_SESSION_INCLUDE}" "${CONTROLLER_PLUS_CORE_INCLUDE}")
target_link_libraries(controller_plus_core PRIVATE "${CONTROLLER_PLUS_SESSION_LIBRARY}")
set_target_properties(controller_plus_core PROPERTIES BUILD_RPATH "$<TARGET_FILE_DIR:controller_plus_core>;" INSTALL_RPATH "\$ORIGIN")
if(MSVC)
  target_link_libraries(controller_plus_core PRIVATE "${LUA_LIBRARY}")
endif()
