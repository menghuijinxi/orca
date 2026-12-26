get_filename_component(difftool_root "${DIFFTOOL_AUTH_MODULE_DIR}" DIRECTORY)
set(windows_scripts "${difftool_root}/scripts/windows")
set(https_installer "enable-nginx-ip-https-server2012.bat")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${windows_scripts}/${https_installer}"
    "${CMAKE_CURRENT_LIST_DIR}/nginx-relay-websocket-location.conf")
file(READ "${windows_scripts}/${https_installer}" https_template)
file(READ "${CMAKE_CURRENT_LIST_DIR}/nginx-relay-websocket-location.conf" websocket_location)
foreach(required IN ITEMS "NGINX_HTTPS_IP=\"" "NGINX_HTTPS_EMAIL=\"" "NGINX_HTTPS_PORT=\""
                          "client_max_body_size 0;" "proxy_pass http://127.0.0.1:__PORT__;" "map $http_upgrade $ip_proxy_upgrade")
    string(FIND "${https_template}" "${required}" position)
    if(position EQUAL -1)
        message(FATAL_ERROR "Expected the generic DiffTool installer: missing ${required}")
    endif()
endforeach()
string(REPLACE "NGINX_HTTPS_PORT=\"" "NGINX_HTTPS_PORT=8080\"" https_template "${https_template}")
string(REPLACE "client_max_body_size 0;" "client_max_body_size 16k;\n${websocket_location}"
    https_template "${https_template}")
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/${https_installer}"
    CONTENT "${https_template}" @ONLY NEWLINE_STYLE CRLF)
install(FILES "${windows_scripts}/install-nginx-server2012.bat"
    "${CMAKE_CURRENT_BINARY_DIR}/${https_installer}" DESTINATION deploy)
