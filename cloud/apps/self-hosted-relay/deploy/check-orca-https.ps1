function Get-OrcaPages {
    $origin = 'http://127.0.0.1:' + $backendPort
    $health = Invoke-LocalHttp ($origin + '/health') $publicIp
    $status = $health | ConvertFrom-Json
    if ($status.service -ne 'orca-self-hosted-relay' -or $status.ok -ne $true -or
        $status.transport -ne 'direct-only' -or $status.serverDataRelay -ne $false) {
        throw 'Expected the Orca direct-only service on the local API port.'
    }
    $admin = Invoke-LocalHttp ($origin + '/admin') $publicIp
    if ($admin -notmatch '<!doctype html>') { throw 'Missing local Orca admin page.' }
    return [ordered]@{ '/health' = $health; '/admin' = $admin }
}

function Get-OrcaCertificate {
    param([string]$Path, [string]$Ip)
    $leaf = Read-IpCertificate $Path
    try {
        Write-HttpsLog ('PEM SHA1=' + $leaf.Thumbprint + '; expires UTC=' + $leaf.NotAfter.ToUniversalTime().ToString('s'))
        if ($leaf.NotBefore.ToUniversalTime() -gt [DateTime]::UtcNow -or
            $leaf.NotAfter.ToUniversalTime() -le [DateTime]::UtcNow) {
            throw 'The IP certificate is not currently valid. Check time and certificate renewal.'
        }
        $san = $leaf.Extensions['2.5.29.17']
        $ipBytes = [Net.IPAddress]::Parse($Ip).GetAddressBytes()
        $singleIpSan = '30-06-87-04-' + [BitConverter]::ToString($ipBytes)
        if (-not $san -or [BitConverter]::ToString($san.RawData) -cne $singleIpSan) {
            throw ('Expected a single IPv4 subjectAltName matching ' + $Ip + ' in the IP certificate.')
        }
        return @{ VerifiedIp = $Ip; Der = $leaf.GetRawCertDataString() }
    } finally { $leaf.Dispose() }
}

function Test-OrcaHttpsPage {
    param([string]$Path, [string]$ExpectedBody)
    $probe = @{ Details = 'TLS certificate not received'; Verified = $false }
    $validate = [Net.Security.RemoteCertificateValidationCallback]{
        param($sender, $peer, $chain, $errors)
        $probe.Details = 'Policy=' + $errors
        if (-not $peer -or -not $chain) { return $false }
        $probe.Details += '; served SHA1=' + $peer.GetCertHashString()
        foreach ($entry in $chain.ChainStatus) { $probe.Details += '; ' + $entry.Status }
        if ($peer.GetRawCertDataString() -cne $expectedLeaf.Der) {
            $probe.Details += '; certificate differs from PEM'
            return $false
        }
        $probe.Verified = $expectedLeaf.VerifiedIp -ceq $publicIp -and
            ($errors -eq [Net.Security.SslPolicyErrors]::None -or
             $errors -eq [Net.Security.SslPolicyErrors]::RemoteCertificateNameMismatch)
        return $probe.Verified
    }
    $client = New-Object Net.Sockets.TcpClient
    $stream = $null
    $reader = $null
    try {
        if (-not $client.ConnectAsync('127.0.0.1', 443).Wait(5000)) { throw 'Local Nginx connection timed out.' }
        $stream = New-Object Net.Security.SslStream -ArgumentList $client.GetStream(), $false, $validate
        $stream.ReadTimeout = 5000
        $stream.WriteTimeout = 5000
        $stream.AuthenticateAsClient($publicIp, $null, [Security.Authentication.SslProtocols]::Tls12, $true)
        if (-not $probe.Verified) { throw 'TLS certificate check did not run.' }
        $request = [Text.Encoding]::ASCII.GetBytes("GET $Path HTTP/1.0`r`nHost: $publicIp`r`nConnection: close`r`n`r`n")
        $stream.Write($request, 0, $request.Length)
        $reader = New-Object IO.StreamReader -ArgumentList $stream
        $parts = $reader.ReadToEnd() -split "`r`n`r`n", 2
        if ($parts.Count -ne 2 -or $parts[0] -notmatch '^HTTP/1\.[01] 200 ') {
            throw ('Unexpected response: ' + ($parts[0] -split "`r`n")[0])
        }
        if ($parts[0] -notmatch ('(?im)^X-Nginx-IP-Proxy: ' + [regex]::Escape($publicIp) + '\r?$')) {
            throw 'Missing Orca proxy header.'
        }
        if ($parts[1] -cne $ExpectedBody) { throw 'HTTPS body differs from the local Orca response.' }
        Write-HttpsLog ('HTTPS ' + $Path + ' 200; verified IP SAN, PEM and chain; ' + $probe.Details)
    } catch {
        throw ($Path + ': ' + $_.Exception.GetBaseException().Message + '; ' + $probe.Details)
    } finally {
        if ($reader) { $reader.Dispose() }
        if ($stream) { $stream.Dispose() }
        $client.Close()
    }
}

function Test-HttpsProxy {
    param([int]$WaitSeconds = 20)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $lastFailure = ''
    do {
        try {
            foreach ($path in '/health', '/admin') { Test-OrcaHttpsPage $path $orcaPages[$path] }
            return
        } catch {
            if ($lastFailure -ne $_.Exception.Message) {
                $lastFailure = $_.Exception.Message
                Write-HttpsLog ('Waiting for local HTTPS proxy: ' + $lastFailure)
            }
            Start-Sleep -Milliseconds 500
        }
    } while ($timer.Elapsed.TotalSeconds -lt $WaitSeconds)
    throw ('Orca HTTPS check failed: ' + $lastFailure)
}
