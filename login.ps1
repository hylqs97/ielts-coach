param([Parameter(Mandatory,Position=0)][string]$Origin, [switch]$ReadStored)
$ErrorActionPreference = 'Stop'
if ($Origin -cnotmatch '^https://[a-z0-9.-]+$' -or ([uri]$Origin).GetLeftPart('Authority') -cne $Origin) { throw 'Invalid blog origin' }
$folder = Join-Path $env:LOCALAPPDATA 'IELTS-Coach'
$file = Join-Path $folder (([uri]$Origin).Host + '.xml')
if ($ReadStored) {
    if (![Console]::IsOutputRedirected) { throw 'Use the local MCP client' }
    $account = Import-Clixml -LiteralPath $file
} else {
    Write-Host "Connect to $Origin. Windows will save the login using DPAPI for this user."
    $email = Read-Host 'Blog email'
    $password = Read-Host 'Blog password' -AsSecureString
    $account = [pscredential]::new($email, $password)
}
$body = @{email=$account.UserName; password=$account.GetNetworkCredential().Password} | ConvertTo-Json -Compress
try {
    $login = Invoke-RestMethod -Method Post -Uri "$Origin/api/users/login" -MaximumRedirection 0 -TimeoutSec 20 -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    if (!$login.token) { throw 'Login failed' }
    $me = Invoke-RestMethod -Uri "$Origin/api/users/me" -Headers @{Authorization="JWT $($login.token)"} -TimeoutSec 20 -MaximumRedirection 0
    if (!$me.user.id -or $me.user.id -ne $login.user.id) { throw 'Session verification failed' }
    $null = Invoke-RestMethod -Uri "$Origin/api/posts?draft=true&depth=0&limit=1&where%5B_status%5D%5Bequals%5D=draft" -Headers @{Authorization="JWT $($login.token)"} -TimeoutSec 20 -MaximumRedirection 0
} catch { throw 'Could not sign in or read Posts. Check the blog address and credentials.' }
if ($ReadStored) {
    [Console]::Write($login.token)
} else {
    $null = New-Item -ItemType Directory -Force -Path $folder
    $account | Export-Clixml -LiteralPath $file
    Write-Host "Connected to $Origin/admin/collections/posts"
}
