# Headless AoS test runner (tools/emu/aos-runner.c) linked against libmgba built from the OFFICIAL mGBA source.
# Driven by tools/emu/build.mjs; see docs/EMULATOR-TESTS.md. Never builds a frontend, so nothing can open a window.
#
# Two modes:
#   -DAOS_MGBA_SOURCE_DIR=<verified mGBA 0.10.5 tree>  full build: libmgba in mGBA's LIBMGBA_ONLY configuration
#                                                       (GBA core only; no frontend, GL or optional dependency) + runner
#   -DAOS_MGBA_SDK_DIR=<.tools/mgba/0.10.5/sdk>         runner-only rebuild against the static libs kept by build.mjs
#                                                       (<.tools/mgba/0.10.5/<platform>/sdk> outside Windows)
cmake_minimum_required(VERSION 3.15)
project(aos_runner C)

set(AOS_MGBA_SOURCE_DIR "" CACHE PATH "Verified official mGBA source tree (full build)")
set(AOS_MGBA_SDK_DIR "" CACHE PATH "Prebuilt headless libmgba SDK kept by tools/emu/build.mjs (runner-only build)")

if(AOS_MGBA_SOURCE_DIR)
	# mGBA's own "library only" configuration (LIBMGBA_ONLY): no frontends, no OpenGL, DISABLE_DEPS (no zlib, libpng,
	# SQLite, Lua, FFmpeg, ...), static library. Only the GBA core is compiled.
	set(LIBMGBA_ONLY ON)
	set(M_CORE_GBA ON)
	set(M_CORE_GB OFF)
	add_subdirectory(${AOS_MGBA_SOURCE_DIR} mgba EXCLUDE_FROM_ALL)
	set(AOS_MGBA_FLAGS_DIR ${CMAKE_CURRENT_BINARY_DIR}/mgba/include)
elseif(AOS_MGBA_SDK_DIR)
	if(WIN32)
		set(AOS_SDK_LIB "${AOS_MGBA_SDK_DIR}/lib/mgba.lib")
		file(GLOB AOS_SDK_LIBS "${AOS_MGBA_SDK_DIR}/lib/*.lib")
		list(FILTER AOS_SDK_LIBS EXCLUDE REGEX "/mgba\\.lib$")
		set(AOS_SDK_OS_LIBS ws2_32 shlwapi)
	else()
		# libmgba.a needs what mGBA's own build links on Unix (its OS_LIB): libm and pthreads
		set(AOS_SDK_LIB "${AOS_MGBA_SDK_DIR}/lib/libmgba.a")
		set(AOS_SDK_LIBS "")
		find_package(Threads REQUIRED)
		set(AOS_SDK_OS_LIBS m Threads::Threads)
	endif()
	add_library(mgba STATIC IMPORTED)
	set_target_properties(mgba PROPERTIES
		IMPORTED_LOCATION "${AOS_SDK_LIB}"
		INTERFACE_INCLUDE_DIRECTORIES "${AOS_MGBA_SDK_DIR}/include"
		INTERFACE_LINK_LIBRARIES "${AOS_SDK_LIBS};${AOS_SDK_OS_LIBS}")
	set(AOS_MGBA_FLAGS_DIR ${AOS_MGBA_SDK_DIR}/include)
else()
	message(FATAL_ERROR "Pass -DAOS_MGBA_SOURCE_DIR=<mGBA source> or -DAOS_MGBA_SDK_DIR=<sdk>; use tools/emu/build.mjs")
endif()

add_executable(aos-runner aos-runner.c)
target_include_directories(aos-runner PRIVATE ${AOS_MGBA_FLAGS_DIR})
target_compile_definitions(aos-runner PRIVATE BUILD_STATIC _CRT_SECURE_NO_WARNINGS)
target_link_libraries(aos-runner PRIVATE mgba)
if(MSVC)
	target_compile_options(aos-runner PRIVATE /W3 /wd4996 /utf-8)
	# console subsystem: the runner has no window, no message loop and links no GUI library
	set_target_properties(aos-runner PROPERTIES LINK_FLAGS "/SUBSYSTEM:CONSOLE")
endif()
