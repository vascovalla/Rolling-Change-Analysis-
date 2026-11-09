param([string]$PythonPath = (Get-Command python -ErrorAction Stop).Source)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $project 'logs\hosting'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -ProjectPath "{1}" -PythonPath "{2}" -RuntimePath "{3}"' -f (Join-Path $PSScriptRoot 'hosting_watchdog.ps1'), $project, $PythonPath, $runtime
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments
$logon = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
$recovery = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'JCAP-RollingAnalysis-Hosting' -Action $action -Trigger @($logon,$recovery) -Settings $settings -Principal $principal -Description 'Keep Rolling Analysis available; check every 15 seconds and recover app/tunnel. Logs under project logs\hosting.' -Force | Out-Null
Start-ScheduledTask -TaskName 'JCAP-RollingAnalysis-Hosting'
Write-Output 'Installed and started JCAP-RollingAnalysis-Hosting. App checks every 15 seconds; watchdog recovery every minute and at sign-in.'
