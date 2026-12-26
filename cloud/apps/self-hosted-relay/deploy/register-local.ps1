param(
    [string]$Username = (Read-Host 'Username'),
    [string]$Email = (Read-Host 'Email'),
    [string]$Phone = (Read-Host 'Phone'),
    [Security.SecureString]$Password = (Read-Host 'Password' -AsSecureString)
)
$ErrorActionPreference = 'Stop'
if (!$Username.Trim() -or !$Email.Trim() -or !$Phone.Trim() -or !$Password.Length) {
    throw 'All fields are required.'
}
function Get-AccountDigest([string]$Value) {
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = $hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value))
        return [BitConverter]::ToString($digest).Replace('-', '')
    } finally {
        $hash.Dispose()
    }
}
$base = 'http://127.0.0.1:8080/v1'
$config = Invoke-RestMethod "$base/config" -MaximumRedirection 0 -TimeoutSec 10
if (!$config.clientPasswordSalt) {
    throw 'Start the Orca server first.'
}
$secret = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
try {
    $first = Get-AccountDigest ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($secret))
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secret)
}
$body = @{
    username = $Username.Trim()
    email = $Email.Trim()
    phone = $Phone.Trim()
    passwordHash = Get-AccountDigest ($first + $config.clientPasswordSalt)
} | ConvertTo-Json -Compress
$result = Invoke-RestMethod "$base/auth/register" -Method Post -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($body)) -MaximumRedirection 0 -TimeoutSec 15
Write-Host "Registered user ID: $($result.user.id)"
if ($result.user.id -ne 1) {
    Write-Warning 'Not the first user. If you expected a new database, verify the administrator before exposing the service.'
}
