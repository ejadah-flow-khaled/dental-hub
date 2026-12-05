<#
.SYNOPSIS
  Dental Hub on Windows: install, update or remove, with one double click (install-windows.cmd, update-windows.cmd, uninstall-windows.cmd).

.DESCRIPTION
  This file is a thin wrapper. Everything that does not have to be PowerShell lives in scripts\install.mjs, the same code that is
  run and tested on Linux. What is done here: administrator check, Node.js through winget when it is missing, the startup task in
  Windows Task Scheduler, and calling install.mjs.

  The service is a Task Scheduler task "at startup" run by the built in low rights account Local Service (S-1-5-19).
  It must NOT run as SYSTEM or as an administrator: the built in PostgreSQL database refuses to start with administrator rights.

  Keep this file plain ASCII: Windows PowerShell 5.1 reads a script without a byte order mark in the local code page.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Unattended -SampleData -NoFirewall
#>
[CmdletBinding()]
param(
  [ValidateSet('install', 'update', 'uninstall')][string]$Action = 'install',
  [switch]$Unattended,      # no questions (needs -SampleData or -Empty on a first install; default is empty)
  [switch]$SampleData,      # first install: load the invented sample data
  [switch]$Empty,           # first install: start with an empty system
  [switch]$Lan,             # other computers in the clinic may connect (opens the firewall for private and domain networks)
  [switch]$NoFirewall,      # this computer only, the firewall is not touched
  [int]$Port = 0,
  [string]$ProgramDir = '',
  [string]$DataDir = '',
  [ValidateSet('', 'en', 'ar')][string]$Lang = '',
  [switch]$DeleteData       # uninstall only: also delete the data folder, without asking
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$MinNode = 22
$Source = Split-Path -Parent $PSScriptRoot
$InstallerScript = Join-Path $Source 'scripts\install.mjs'
if (-not $ProgramDir) { $ProgramDir = Join-Path $env:ProgramFiles 'DentalHub' }
if (-not $DataDir) { $DataDir = Join-Path $env:ProgramData 'DentalHub' }
$TaskName = 'DentalHub'
$LogFile = Join-Path $env:TEMP ('dental-hub-' + $Action + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')

function Write-Step([string]$Text) { Write-Host ('== ' + $Text) -ForegroundColor Cyan }

function Test-Administrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal $identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Find-Node {
  $candidates = @()
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($command) { $candidates += $command.Source }
  $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe')
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path $candidate)) {
      $major = 0
      try { $major = [int](& $candidate -p "process.versions.node.split('.')[0]") } catch { $major = 0 }
      if ($major -ge $MinNode) { return $candidate }
    }
  }
  return $null
}

function Install-Node {
  # Node.js LTS for all users, through winget (part of Windows 10 and 11). Nothing is bought: Node.js is free.
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if (-not $winget) {
    Write-Host ''
    Write-Host 'Node.js is missing and this Windows has no winget to fetch it.' -ForegroundColor Yellow
    Write-Host ('Install "Node.js LTS" (version ' + $MinNode + ' or newer, the normal installer for all users) from https://nodejs.org and run this again.')
    return $false
  }
  Write-Step 'Installing Node.js LTS with winget (a few minutes)'
  & $winget.Source install --exact --id OpenJS.NodeJS.LTS --silent --scope machine --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { Write-Host ('winget ended with code ' + $LASTEXITCODE + '. Install Node.js LTS from https://nodejs.org and run this again.') -ForegroundColor Yellow; return $false }
  return $true
}

function Invoke-Installer([string[]]$Arguments) {
  & $script:Node $InstallerScript @Arguments
  if ($LASTEXITCODE -ne 0) { throw ('install.mjs ' + $Arguments[0] + ' ended with code ' + $LASTEXITCODE) }
}

function Register-DentalHubTask([string]$SpecFile) {
  # The definition (program, arguments, account, restart rule) is worked out by install.mjs and read here.
  $spec = Get-Content -Raw -Path $SpecFile | ConvertFrom-Json
  if ($spec.kind -ne 'scheduled-task') { throw 'The service definition is not a scheduled task.' }
  # The account name of Local Service differs between Windows languages, so it is looked up from its fixed number.
  $account = (New-Object Security.Principal.SecurityIdentifier $spec.user).Translate([Security.Principal.NTAccount]).Value
  $taskAction = New-ScheduledTaskAction -Execute $spec.command -Argument $spec.arguments -WorkingDirectory $spec.workdir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType ServiceAccount -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew `
    -RestartCount ([int]$spec.restartCount) -RestartInterval (New-TimeSpan -Minutes ([int]$spec.restartMinutes)) -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName $spec.name -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'Dental Hub clinic web app. Starts with the computer and restarts if it stops. Data: see config.json in the data folder.' -Force | Out-Null
  Write-Host ('Task "' + $spec.name + '" registered, run by ' + $account + '.')
}

function Stop-WithMessage([string]$Text, [int]$Code) {
  Write-Host ''
  Write-Host $Text -ForegroundColor Red
  Write-Host ('Log: ' + $LogFile)
  try { Stop-Transcript | Out-Null } catch { Write-Verbose 'no transcript' }
  if (-not $Unattended) { Read-Host 'Press Enter to close' | Out-Null }
  exit $Code
}

# ---------------------------------------------------------------------------------------------------------------------------
try { Start-Transcript -Path $LogFile | Out-Null } catch { Write-Verbose 'transcript not available' }
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { Write-Verbose 'console encoding unchanged' }
Write-Host ''
Write-Host ('Dental Hub: ' + $Action) -ForegroundColor Green
Write-Host ('Folder: ' + $Source)

if (-not (Test-Administrator)) { Stop-WithMessage 'Administrator rights are needed. Start install-windows.cmd with a double click and answer Yes, or open PowerShell "as administrator".' 5 }
if ([Environment]::OSVersion.Version.Major -lt 10 -or -not [Environment]::Is64BitOperatingSystem) { Stop-WithMessage 'Dental Hub needs 64 bit Windows 10, Windows 11 or Windows Server 2016 or newer.' 4 }

$script:Node = Find-Node
if (-not $script:Node -and $Action -ne 'uninstall') {
  if (-not (Install-Node)) { Stop-WithMessage 'Node.js could not be installed automatically.' 3 }
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $script:Node = Find-Node
}
if (-not $script:Node) { Stop-WithMessage ('Node.js ' + $MinNode + ' or newer was not found.') 3 }
Write-Host ('Node.js: ' + $script:Node)

try {
  if ($Action -eq 'install') {
    $installArgs = @('install', '--source', $Source, '--program-dir', $ProgramDir, '--data-dir', $DataDir, '--node', $script:Node)
    if ($Unattended) { $installArgs += '--unattended' }
    if ($SampleData) { $installArgs += '--sample' }
    if ($Empty) { $installArgs += '--empty' }
    if ($Lan) { $installArgs += '--lan' }
    if ($NoFirewall) { $installArgs += '--local' }
    if ($Port -gt 0) { $installArgs += @('--port', [string]$Port) }
    if ($Lang) { $installArgs += @('--lang', $Lang) }
    Invoke-Installer $installArgs
    Write-Step 'Registering the task that starts Dental Hub with the computer'
    Register-DentalHubTask (Join-Path $DataDir 'run\service-spec.json')
    Invoke-Installer @('finish', '--data-dir', $DataDir)
  }
  elseif ($Action -eq 'update') {
    Invoke-Installer @('update', '--source', $Source, '--data-dir', $DataDir)
  }
  else {
    # The program folder is about to be deleted, so the script is run from a copy outside it.
    $copy = Join-Path $env:TEMP 'dental-hub-uninstall.mjs'
    Copy-Item -Path $InstallerScript -Destination $copy -Force
    $uninstallArgs = @('uninstall', '--data-dir', $DataDir)
    if ($DeleteData) { $uninstallArgs += @('--delete-data', 'DELETE') }
    elseif ($Unattended) { $uninstallArgs += '--unattended' }
    Push-Location $env:TEMP
    try {
      & $script:Node $copy @uninstallArgs
      if ($LASTEXITCODE -ne 0) { throw ('uninstall ended with code ' + $LASTEXITCODE) }
    } finally { Pop-Location }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  }
}
catch {
  Stop-WithMessage ('Stopped: ' + $_.Exception.Message) 1
}

try { Stop-Transcript | Out-Null } catch { Write-Verbose 'no transcript' }
try { if (Test-Path (Join-Path $DataDir 'logs')) { Copy-Item -Path $LogFile -Destination (Join-Path $DataDir 'logs') -Force } } catch { Write-Verbose 'log not copied' }
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
if (-not $Unattended) { Read-Host 'Press Enter to close' | Out-Null }
exit 0
