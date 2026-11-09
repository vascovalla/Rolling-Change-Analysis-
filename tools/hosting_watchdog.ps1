param(
    [Parameter(Mandatory=$true)][string]$ProjectPath,
    [Parameter(Mandatory=$true)][string]$PythonPath,
    [string]$RuntimePath = '',
    [ValidateRange(5,300)][int]$PollSeconds = 15,
    [switch]$Once
)
$ErrorActionPreference = 'Stop'
if (-not $RuntimePath) { $RuntimePath = Join-Path $ProjectPath 'logs\hosting' }

function Write-HostingLog([string]$Message) {
    try {
        Add-Content -LiteralPath (Join-Path $RuntimePath 'watchdog.log') -Value "[$([DateTimeOffset]::Now.ToString('o'))] $Message" -Encoding UTF8
    } catch { Write-Warning 'Could not write the hosting log; recovery continues.' }
}

function Test-RollingProcess([string]$CommandLine) {
    return $CommandLine -match '(?i)-m\s+uvicorn\s+app:create_app(?:\s|$)' -and
        $CommandLine -match '--port\s+8798(?:\s|$)'
}

function Test-HostingHttp([string]$Path) {
    try {
        return (Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:8798' + $Path) -TimeoutSec 5).StatusCode -eq 200
    } catch { return $false }
}

function Ensure-RollingApp {
    if ($script:appProcess -and $script:appProcess.HasExited) {
        $exitCode = $script:appProcess.ExitCode
        if ($null -eq $exitCode) { $exitCode = 'unavailable' }
        Write-HostingLog "app exited pid=$($script:appProcess.Id) exit_code=$exitCode"
        $script:appProcess.Dispose(); $script:appProcess = $null
    }
    $listener = Get-NetTCPConnection -LocalPort 8798 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener) {
        if (Test-HostingHttp '/') {
            $script:badChecks = 0
            if (-not $script:lastHeartbeat -or ((Get-Date) - $script:lastHeartbeat).TotalSeconds -ge 300) {
                $databaseHealthy = Test-HostingHttp '/health'
                Write-HostingLog "app responding pid=$($listener.OwningProcess) database_healthy=$databaseHealthy"
                $script:lastHeartbeat = Get-Date
            }
            return
        }
        $script:badChecks++
        Write-HostingLog "app HTTP failed check=$script:badChecks/4 pid=$($listener.OwningProcess)"
        if ($script:badChecks -lt 4) { return }
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        if (-not (Test-RollingProcess ([string]$owner.CommandLine))) {
            Write-HostingLog 'port 8798 belongs to another application; leaving it untouched'
            return
        }
        Write-HostingLog "restarting unresponsive Rolling Analysis pid=$($owner.ProcessId)"
        Stop-Process -Id $owner.ProcessId -Force
        return
    }
    if ($script:appProcess -and -not $script:appProcess.HasExited) {
        # Give an initial database connection time to finish before taking action.
        if (((Get-Date) - $script:startedAt).TotalSeconds -lt 90) { return }
        Write-HostingLog "startup exceeded 90 seconds pid=$($script:appProcess.Id); restarting"
        Stop-Process -Id $script:appProcess.Id -Force
        return
    }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    $script:appProcess = Start-Process -FilePath $PythonPath -ArgumentList '-u','-m','uvicorn','app:create_app','--factory','--host','127.0.0.1','--port','8798','--workers','1','--env-file','.env' -WorkingDirectory $ProjectPath -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $RuntimePath "app-$stamp.stdout.log") -RedirectStandardError (Join-Path $RuntimePath "app-$stamp.stderr.log")
    # Retain the native handle: Windows PowerShell otherwise can lose ExitCode.
    $null = $script:appProcess.Handle
    $script:startedAt = Get-Date
    $script:badChecks = 0
    $script:lastHeartbeat = $null
    Write-HostingLog "started app pid=$($script:appProcess.Id); logs=app-$stamp.*.log"
}

function Ensure-RollingTunnel {
    try {
        $tunnels = (Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 5).tunnels
        $existing = $tunnels | Where-Object { $_.public_url -eq 'https://jcaprollinganalysis.ngrok.app' }
        if ($existing) { return }
        $body = @{name='rolling_analysis';addr='http://127.0.0.1:8798';proto='http';domain='jcaprollinganalysis.ngrok.app';inspect=$false} | ConvertTo-Json
        Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null
        Write-HostingLog 'restored Rolling Analysis ngrok tunnel'
    } catch {
        Write-HostingLog 'ngrok tunnel check failed; retrying next cycle (shared agent is managed by the master watchdog)'
    }
}

function Start-HostingWatchdog {
    if (-not (Test-Path -LiteralPath (Join-Path $ProjectPath 'app.py'))) { throw 'Rolling Analysis project is missing' }
    if (-not (Test-Path -LiteralPath $PythonPath)) { throw 'Configured Python is missing' }
    New-Item -ItemType Directory -Path $RuntimePath -Force | Out-Null
    $created = $false
    $mutex = New-Object System.Threading.Mutex($true, 'Local\JCAP-RollingAnalysis-8798', [ref]$created)
    if (-not $created) { $mutex.Dispose(); return }
    try {
        $script:badChecks = 0
        Write-HostingLog "watchdog started pid=$PID poll_seconds=$PollSeconds"
        do {
            try { Ensure-RollingApp } catch { Write-HostingLog "app recovery failed: $($_.Exception.GetType().Name) (check app logs)" }
            Ensure-RollingTunnel
            if (-not $Once) { Start-Sleep -Seconds $PollSeconds }
        } while (-not $Once)
    } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
}

if ($MyInvocation.InvocationName -ne '.') { Start-HostingWatchdog }
