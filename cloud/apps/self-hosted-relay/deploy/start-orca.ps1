param([string]$PublicIp)
$ErrorActionPreference = 'Stop'
if (!$PSBoundParameters.ContainsKey('PublicIp')) {
    $PublicIp = (Read-Host 'Public IPv4 (no scheme or port, blank for local testing only)').Trim()
}
$env:ORCA_RELAY_BIND = '127.0.0.1'
$env:ORCA_RELAY_WS_BIND = '127.0.0.1'
$env:ORCA_RELAY_HTTP_PORT = '8080'
$env:ORCA_RELAY_WS_PORT = '8081'
$env:ORCA_RELAY_PUBLIC_URL = 'http://127.0.0.1:8080'
$env:ORCA_RELAY_WEBSOCKET_URL = 'ws://127.0.0.1:8081'
if ($PublicIp) {
    $address = $null
    if ($PublicIp -notmatch '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' -or
        ![Net.IPAddress]::TryParse($PublicIp, [ref]$address) -or
        $address.ToString() -ne $PublicIp -or [Net.IPAddress]::IsLoopback($address)) {
        throw 'Enter a canonical public IPv4 address, without scheme or port.'
    }
    $env:ORCA_RELAY_PUBLIC_URL = "https://$PublicIp"
    $env:ORCA_RELAY_WEBSOCKET_URL = "wss://$PublicIp"
}
$root = Split-Path -Parent $PSScriptRoot
$env:ORCA_RELAY_DATA_DIR = Join-Path $root 'data'
Write-Host "Client address: $env:ORCA_RELAY_PUBLIC_URL (HTTPS requires Nginx)"
Write-Host 'Direct only. No session data relay. Press Ctrl+C to stop.'
& (Join-Path $root 'orca-relay-server.exe')
exit $LASTEXITCODE
