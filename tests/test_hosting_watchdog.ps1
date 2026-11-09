$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
. (Join-Path $project 'tools\hosting_watchdog.ps1') -ProjectPath $project -PythonPath 'test-python'

function Assert($Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
Assert (Test-RollingProcess 'python -m uvicorn app:create_app --factory --port 8798') 'Recognize the Rolling Analysis app'
Assert (-not (Test-RollingProcess 'python -m uvicorn api.server:app --port 8080')) 'Do not stop another app'
Assert (-not (Test-RollingProcess 'python -m uvicorn app:create_app --port 87980')) 'Match the exact port'

# Replace operating-system boundaries: these checks never stop or start real services.
$script:messages = @(); $script:launches = 0; $script:stops = 0
$script:listener = [pscustomobject]@{OwningProcess=77}
$script:http = $true; $script:badChecks = 0
$script:ownerCommand = 'python -m uvicorn app:create_app --port 8798'
function Write-HostingLog([string]$Message) { $script:messages += $Message }
function Get-NetTCPConnection { param($LocalPort,$State,$ErrorAction) return $script:listener }
function Test-HostingHttp { param($Path) return $script:http }
function Get-CimInstance { param($ClassName,$Filter) return [pscustomobject]@{ProcessId=77;CommandLine=$script:ownerCommand} }
function Stop-Process { param($Id,[switch]$Force) $script:stops++ }
function Start-Process {
    param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,[switch]$PassThru,$RedirectStandardOutput,$RedirectStandardError)
    Assert ($WindowStyle -eq 'Hidden') 'Launch background apps without visible windows'
    Assert ($ArgumentList -contains '8798') 'Launch only the configured app port'
    $script:launches++
    return [pscustomobject]@{Id=88;HasExited=$false}
}
Ensure-RollingApp
Assert ($script:launches -eq 0 -and $script:stops -eq 0) 'Healthy app is left untouched'
$script:http = $false
1..3 | ForEach-Object { Ensure-RollingApp }
Assert ($script:stops -eq 0) 'Allow transient failures before restarting'
Ensure-RollingApp
Assert ($script:stops -eq 1) 'Restart the known app after four failed checks'
$script:ownerCommand = 'another application'
Ensure-RollingApp
Assert ($script:stops -eq 1) 'Never stop an unrelated port owner'
$script:listener = $null
Ensure-RollingApp
Assert ($script:launches -eq 1) 'Missing app is started automatically'
Ensure-RollingApp
Assert ($script:launches -eq 1) 'Do not duplicate an app still starting'
$script:startedAt = (Get-Date).AddSeconds(-91)
Ensure-RollingApp
Assert ($script:stops -eq 2) 'Recover a startup that exceeds its grace period'

$script:tunnels = @([pscustomobject]@{public_url='https://jcaprollinganalysis.ngrok.app'})
$script:tunnelPosts = 0
function Invoke-RestMethod {
    param($Uri,$TimeoutSec,$Method,$ContentType,$Body)
    if ($Method -eq 'Post') {
        $bodyObject = $Body | ConvertFrom-Json
        Assert ($bodyObject.addr -eq 'http://127.0.0.1:8798') 'Restore only the Rolling Analysis tunnel'
        $script:tunnelPosts++; return @{}
    }
    return [pscustomobject]@{tunnels=$script:tunnels}
}
Ensure-RollingTunnel
Assert ($script:tunnelPosts -eq 0) 'Existing tunnel is left untouched'
$script:tunnels = @()
Ensure-RollingTunnel
Assert ($script:tunnelPosts -eq 1) 'Restore a missing tunnel without restarting the shared agent'
Write-Output 'PASS: app recovery, startup grace, transient HTTP failures, exact owner guard, and isolated tunnel restoration.'
