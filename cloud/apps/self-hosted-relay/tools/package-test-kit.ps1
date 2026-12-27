param(
    [Parameter(Mandatory)][string]$ServerDir,
    [Parameter(Mandatory)][string]$ToolsDir,
    [Parameter(Mandatory)][string]$WindowsSetup,
    [Parameter(Mandatory)][string]$AndroidApk,
    [Parameter(Mandatory)][string]$Destination
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $Destination) {
    throw "Choose a new output directory: $Destination"
}
$sources = [ordered]@{}
foreach ($name in @(
    'orca-relay-server.exe', 'start-orca.cmd', 'register-local.cmd',
    'README.md', 'TESTING.md', 'direct-transport.md',
    'deploy/start-orca.ps1', 'deploy/register-local.ps1',
    'deploy/nginx-relay-websocket-location.conf',
    'deploy/install-nginx-server2012.bat', 'deploy/enable-nginx-ip-https-server2012.bat',
    'deploy/repair-orca-https-server2012.bat'
)) {
    $sources[$name] = (Get-Item -LiteralPath (Join-Path $ServerDir $name)).FullName
}
$tools = @{
    'nginx-1.31.6.zip' = 'BB65EDCFC22A2214A4AFAAC59F038F560C02B98D4B49C5DCA1206D3CC5D631C9'
    'simple-acme.v2.4.0.2350.win-x64.trimmed.zip' = 'B0DEC0443D8C4FE37621D5922C1E8C5AFF58BA2C99BB11A116EF8AE86DB3882E'
}
foreach ($name in $tools.Keys) {
    $path = (Get-Item -LiteralPath (Join-Path $ToolsDir $name)).FullName
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $tools[$name]) {
        throw "Unexpected tool checksum: $name"
    }
    $sources["deploy/$name"] = $path
}
$copies = [ordered]@{
    'orca-windows-setup.exe' = (Get-Item -LiteralPath $WindowsSetup).FullName
    'Orca-P2P-android-arm64-v8a.apk' = (Get-Item -LiteralPath $AndroidApk).FullName
    'TESTING.md' = $sources['TESTING.md']
}
$output = (New-Item -ItemType Directory -Path $Destination).FullName
$archiveName = 'Orca-P2P-server-windows-x64.zip'
$archivePath = Join-Path $output $archiveName
$archive = [IO.Compression.ZipFile]::Open($archivePath, 'Create')
try {
    foreach ($name in $sources.Keys) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $sources[$name], $name)
    }
} finally {
    $archive.Dispose()
}
$server = Join-Path $output 'server'
[IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $server)
foreach ($name in $sources.Keys) {
    $expected = (Get-FileHash -LiteralPath $sources[$name] -Algorithm SHA256).Hash
    if ((Get-FileHash -LiteralPath (Join-Path $server $name) -Algorithm SHA256).Hash -ne $expected) {
        throw "Server archive verification failed: $name"
    }
}
foreach ($name in $copies.Keys) {
    Copy-Item -LiteralPath $copies[$name] -Destination (Join-Path $output $name)
}
$checksums = foreach ($name in @($archiveName) + @($copies.Keys)) {
    $digest = (Get-FileHash -LiteralPath (Join-Path $output $name) -Algorithm SHA256).Hash
    "$digest  $name"
}
Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Value $checksums -Encoding Ascii
Write-Output "Verified $($sources.Count) server files. Test kit: $output"
