cmake_minimum_required(VERSION 3.24)
project(OrcaSelfHostedRelay LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(MSVC)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

set(DIFFTOOL_AUTH_MODULE_DIR "E:/Project/CMakeProject/DiffTool/AuthModule" CACHE PATH
    "Path to the reusable DiffTool AuthModule")
if(NOT EXISTS "${DIFFTOOL_AUTH_MODULE_DIR}/CMakeLists.txt")
    message(FATAL_ERROR "Set DIFFTOOL_AUTH_MODULE_DIR to DiffTool/AuthModule")
endif()

find_package(httplib CONFIG REQUIRED)
find_package(nlohmann_json CONFIG REQUIRED)
find_package(boost_beast CONFIG REQUIRED)
find_package(unofficial-sqlite3 CONFIG REQUIRED)

add_subdirectory("${DIFFTOOL_AUTH_MODULE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/reusable-auth")

add_executable(orca-self-hosted-relay
    src/main.cpp
    src/admin-page.h
    src/relay-websocket-server.cpp
    src/relay-websocket-server.h
    src/sqlite-auth-storage.cpp
    src/sqlite-auth-storage.h)
set_target_properties(orca-self-hosted-relay PROPERTIES OUTPUT_NAME "orca-relay-server")
target_link_libraries(orca-self-hosted-relay PRIVATE
    ReusableAuth
    httplib::httplib
    Boost::beast
    nlohmann_json::nlohmann_json
    unofficial::sqlite3::sqlite3)
if(MSVC)
    target_compile_options(orca-self-hosted-relay PRIVATE /utf-8)
endif()

install(TARGETS orca-self-hosted-relay RUNTIME DESTINATION .)
install(FILES README.md TESTING.md direct-transport.md DESTINATION .)
foreach(launcher IN ITEMS start-orca.cmd register-local.cmd)
    configure_file("deploy/${launcher}" "${CMAKE_CURRENT_BINARY_DIR}/${launcher}"
        @ONLY NEWLINE_STYLE CRLF)
    install(FILES "${CMAKE_CURRENT_BINARY_DIR}/${launcher}" DESTINATION .)
endforeach()
install(FILES deploy/nginx-relay-websocket-location.conf
    deploy/start-orca.ps1 deploy/register-local.ps1 DESTINATION deploy)

option(ORCA_RELAY_INCLUDE_IP_HTTPS "Bundle DiffTool's Windows IP HTTPS setup" OFF)
if(ORCA_RELAY_INCLUDE_IP_HTTPS)
    include(deploy/bundle-ip-https.cmake)
endif()
