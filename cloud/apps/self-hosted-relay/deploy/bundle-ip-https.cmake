get_filename_component(difftool_root "${DIFFTOOL_AUTH_MODULE_DIR}" DIRECTORY)
set(windows_scripts "${difftool_root}/scripts/windows")
set(https_installer "enable-nginx-ip-https-server2012.bat")
set(https_repair "repair-orca-https-server2012.bat")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${windows_scripts}/${https_installer}"
    "${CMAKE_CURRENT_LIST_DIR}/check-orca-https.ps1"
    "${CMAKE_CURRENT_LIST_DIR}/nginx-relay-websocket-location.conf")
file(READ "${windows_scripts}/${https_installer}" https_template)
file(READ "${CMAKE_CURRENT_LIST_DIR}/check-orca-https.ps1" https_check)
file(READ "${CMAKE_CURRENT_LIST_DIR}/nginx-relay-websocket-location.conf" websocket_location)

function(replace_https_block first after replacement)
    string(FIND "${https_template}" "${first}" start)
    string(FIND "${https_template}" "${after}" end)
    if(start LESS 0 OR end LESS_EQUAL start)
        message(FATAL_ERROR "Unexpected DiffTool HTTPS installer layout: ${first} ... ${after}")
    endif()
    string(SUBSTRING "${https_template}" 0 ${start} prefix)
    string(SUBSTRING "${https_template}" ${end} -1 suffix)
    set(https_template "${prefix}${replacement}${suffix}" PARENT_SCOPE)
endfunction()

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
replace_https_block("function Test-HttpsProxy {" "function Read-IpCertificate {" "${https_check}\n\n")
replace_https_block("            $null = Invoke-LocalHttp ('http://127.0.0.1:' + $backendPort"
    "            Write-HttpsLog ('本机 HTTP 应用检查通过" "            $orcaPages = Get-OrcaPages\n")
replace_https_block("        $certificate = Read-IpCertificate $chainPath" "    $httpsConfig = @'"
    "        $expectedLeaf = Get-OrcaCertificate $chainPath $publicIp\n    }\n\n")
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/${https_installer}"
    CONTENT "${https_template}" @ONLY NEWLINE_STYLE CRLF)

replace_https_block("function Test-AcmePath {" "function Get-ProxyLocation {" "")
replace_https_block("function Get-AcmePackage {" "try {\n    Write-HttpsLog ('=====" "")
replace_https_block("    $offlinePackagePath = $null" "    if ($PSVersionTable.PSVersion.Major" "")
replace_https_block("    if (-not $email)" "    $backendPort = 0" "")
replace_https_block("    $mailAddress = New-Object" "    $installRoot = [IO.Path]" "")
replace_https_block("    $acmeDirectory = Join-Path $httpsRoot" "    $chainPath = Join-Path $certRoot"
    "    Write-HttpsLog 'Orca repair: reusing existing certificate. No ACME, firewall or task changes.'\n")
replace_https_block("    Write-HttpsLog 'simple-acme 已创建" "    exit 0\n} catch {"
    "    Write-HttpsLog ('Orca repair complete: https://' + $publicIp + '/admin')\n")
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/${https_repair}"
    CONTENT "${https_template}" @ONLY NEWLINE_STYLE CRLF)
install(FILES "${windows_scripts}/install-nginx-server2012.bat"
    "${CMAKE_CURRENT_BINARY_DIR}/${https_installer}"
    "${CMAKE_CURRENT_BINARY_DIR}/${https_repair}" DESTINATION deploy)
