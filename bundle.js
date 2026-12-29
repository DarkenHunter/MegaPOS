/* MegaPOS — the program itself as one file, so main computers get their updates from the cloud and a new computer can be installed.
   Every version is known by a fingerprint of its files. start.js on the main computer checks it before using it. */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { print } = require('./start');

/* what a main computer runs: no cloud storage, no console, no pages of organisations */
const FILES = ['server.js', 'api.js', 'access.js', 'roles.js', 'plan.js', 'core.js', 'bookings.js', 'rows.js', 'pace.js', 'store.js', 'store-common.js', 'sync.js', 'start.js', 'qr.js', 'package.json'];
const NOT = /^public\/(console|org)\./;
/* the Node program the installer puts on a computer that has none: from nodejs.org, checked before it is used */
const NODE = { url: 'https://nodejs.org/dist/v22.24.0/win-x64/node.exe', sha: 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825' };

const under = d => fs.readdirSync(path.join(__dirname, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? under(d + '/' + e.name) : [d + '/' + e.name]);
let made = null;
function make() {
  if (made) return made;
  const files = {}; [...FILES, ...under('public').filter(f => !NOT.test(f)).sort()].forEach(f => { files[f] = fs.readFileSync(path.join(__dirname, f)).toString('base64'); });
  return made = { id: print(files), files };
}
const id = () => { try { return make().id; } catch (e) { console.error('No updates to offer:', e.message); return ''; } }; // a missing file must never stop syncing
const pack = () => zlib.gzipSync(JSON.stringify(make()));
const starter = () => fs.readFileSync(path.join(__dirname, 'start.js'));

/* one file to double-click: Windows runs the first lines, PowerShell the rest. Everything goes into the user's own folder. Only the
   question about tablets needs an administrator, and it may be answered with no. Without address or code it asks for them, so the same
   file works for every restaurant. Running it again repairs MegaPOS; the records are never touched.
   MEGAPOS_INSTALL_DIR: for tests. Nothing outside that folder is changed */
const quote = s => `'${String(s).replace(/'/g, "''")}'`;
const wrap = (title, script) => `@echo off
title ${title}
set "MEGAPOS_FILE=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:MEGAPOS_FILE); & ([scriptblock]::Create($t.Substring($t.IndexOf('#'+'PS#'))))"
echo.
pause
exit /b
#PS#
${script}`.replace(/\n/g, '\r\n');
/* removes the program, never the records: they move to Documents. Two questions first */
const REMOVE = `$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$quiet = [bool]$env:MEGAPOS_INSTALL_DIR
Write-Host ''
Write-Host '  Remove MegaPOS from this computer?' -ForegroundColor Yellow
Write-Host '  New orders can no longer be taken here. Your records are kept in your Documents folder.'
Write-Host '  Tip: first look at Settings, Internet in MegaPOS. It should say that everything is backed up.'
if ((Read-Host '  Type YES to go on') -cne 'YES') { Write-Host '  Nothing was changed.'; Start-Sleep 2; exit }
if ((Read-Host '  Are you sure? Type REMOVE') -cne 'REMOVE') { Write-Host '  Nothing was changed.'; Start-Sleep 2; exit }
try {
  $node = Join-Path $dir 'node.exe'
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | Stop-Process -Force
  Start-Sleep 2
  $docs = if ($quiet) { Join-Path (Split-Path -Parent $dir) 'documents' } else { [Environment]::GetFolderPath('MyDocuments') }
  $keep = Join-Path $docs ('MegaPOS records ' + (Get-Date -Format 'yyyy-MM-dd HH-mm'))
  if (Test-Path (Join-Path $dir 'data')) {
    New-Item -ItemType Directory -Force -Path $keep | Out-Null
    Copy-Item (Join-Path $dir 'data\\*') $keep -Recurse -Force
    $a = @(Get-ChildItem (Join-Path $dir 'data') -Recurse -File); $b = @(Get-ChildItem $keep -Recurse -File)
    if ($a.Count -ne $b.Count) { throw 'The records could not be copied, so nothing was removed.' }
  }
  $links = Join-Path $dir 'shortcuts.json'
  if (Test-Path $links) { foreach ($f in (Get-Content $links -Raw | ConvertFrom-Json)) { if ($f -like '*MegaPOS*') { Remove-Item $f -Force -Recurse -ErrorAction SilentlyContinue } } }
  if (-not $quiet) {
    Remove-Item 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MegaPOS' -Recurse -Force -ErrorAction SilentlyContinue
    if (Get-NetFirewallRule -DisplayName 'MegaPOS' -ErrorAction SilentlyContinue) { try { Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile -Command "Remove-NetFirewallRule -DisplayName MegaPOS"' } catch {} }
  }
  Set-Location $env:TEMP
  foreach ($f in 'versions', 'data', 'node.exe', 'start.js', 'current.json', 'next.json', 'bad.json', 'port.json', 'icons.json', 'setup.json', 'shortcuts.json', 'megapos.log', 'megapos.log.old', 'remove.ps1') { Remove-Item (Join-Path $dir $f) -Recurse -Force -ErrorAction SilentlyContinue }
  if (-not (Get-ChildItem $dir -Force)) { Remove-Item $dir -Force -ErrorAction SilentlyContinue }
  Write-Host ''
  Write-Host ('  MegaPOS is removed. Your records are in ' + $keep)
} catch { Write-Host ('  It did not work: ' + $_.Exception.Message) -ForegroundColor Red }
if (-not $quiet) { Read-Host '  Press Enter to close' | Out-Null }
`;
function installer(address = '', code = '') {
  if ((address && !/^https?:\/\/[\w.:-]+$/.test(address)) || (code && !/^[A-Z0-9-]+$/i.test(code))) throw Object.assign(new Error('Unknown address'), { status: 400 });
  return wrap('MegaPOS', `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$from = ${quote(address)}
$code = ${quote(code.toUpperCase())}
$quiet = [bool]$env:MEGAPOS_INSTALL_DIR
$dir = if ($quiet) { $env:MEGAPOS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'MegaPOS' }
$node = Join-Path $dir 'node.exe'
function Say($t) { Write-Host ('  ' + $t) }
function Place($name) { if ($quiet) { $p = Join-Path $dir ('test-' + $name); New-Item -ItemType Directory -Force -Path $p | Out-Null; $p } else { [Environment]::GetFolderPath($name) } }
try {
  Write-Host ''
  Say 'Installing MegaPOS on this computer. Please keep this window open.'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $linked = Test-Path (Join-Path $dir 'data\\link.json')
  if ($linked) { Say 'MegaPOS is already on this computer. It is repaired now, your records stay as they are.' }
  # the address and the code, when this file does not know them
  if (-not $from) {
    if ($linked) { $from = (Get-Content (Join-Path $dir 'data\\link.json') -Raw | ConvertFrom-Json).url }
    while (-not $from) {
      $t = (Read-Host '  MegaPOS address (for example megapos.vercel.app)').Trim().TrimEnd('/')
      if ($t -and $t -notmatch '^https?://') { $t = $(if ($t -match '^(localhost|127\\.|192\\.168\\.|10\\.)') { 'http://' } else { 'https://' }) + $t }
      try { $u = [Uri]$t; $t = $u.GetLeftPart('Authority'); Invoke-WebRequest -UseBasicParsing "$t/api/auth" -TimeoutSec 20 | Out-Null; $from = $t } catch { $c = 0; if ($_.Exception.Response) { $c = [int]$_.Exception.Response.StatusCode }; if ($c -and $c -ne 404) { $from = $t } else { Say 'MegaPOS was not found there. Check the address and the internet.' } }
    }
  }
  $starter = Join-Path $dir 'start.js.new'
  while ($true) {
    if (-not $code -and -not $linked) { Say 'The code is in MegaPOS online: Settings, Internet, Connect a computer.'; $code = (Read-Host '  Code').Trim().ToUpper() }
    if (-not $code) { break }
    try { Invoke-WebRequest -UseBasicParsing -Uri ("$from/api/sync/start.js?code=" + [Uri]::EscapeDataString($code)) -OutFile $starter; if ((Get-Content $starter -Raw) -notmatch 'MegaPOS') { throw 'This address is not MegaPOS.' }; break } catch {
      $c = 0; if ($_.Exception.Response) { $c = [int]$_.Exception.Response.StatusCode }
      if ($c -eq 403) { if ($linked) { break }; Say 'This code is not right, was already used, or is older than 24 hours.'; $code = ''; continue }
      if ($c -eq 429) { throw 'Too many wrong codes. Wait 10 minutes and run this file again.' }
      throw
    }
  }
  $good = '${NODE.sha}'
  if (-not (Test-Path $node) -or (Get-FileHash $node -Algorithm SHA256).Hash -ne $good) {
    Say '1 of 3  Downloading (about 80 MB)...'
    Invoke-WebRequest -UseBasicParsing -Uri '${NODE.url}' -OutFile "$node.new"
    if ((Get-FileHash "$node.new" -Algorithm SHA256).Hash -ne $good) { Remove-Item "$node.new"; throw 'The download was damaged. Please run this file again.' }
  }
  Say '2 of 3  Putting MegaPOS in its place...'
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | Stop-Process -Force
  Start-Sleep 1
  if (Test-Path "$node.new") { Move-Item -Force "$node.new" $node }
  if (Test-Path $starter) { Move-Item -Force $starter (Join-Path $dir 'start.js') }
  if (-not $linked) { [IO.File]::WriteAllText((Join-Path $dir 'setup.json'), (@{ url = $from; code = $code; name = $env:COMPUTERNAME } | ConvertTo-Json)) }
  [IO.File]::WriteAllText((Join-Path $dir 'remove.ps1'), @'
${REMOVE}'@)
  # icons: they start MegaPOS without a window, open it, and remove it
  $icon = Join-Path (Place 'Desktop') 'MegaPOS.url'
  $menu = Join-Path (Place 'Programs') 'MegaPOS'
  New-Item -ItemType Directory -Force -Path $menu | Out-Null
  $auto = Join-Path (Place 'Startup') 'MegaPOS.lnk'
  $shell = New-Object -ComObject WScript.Shell
  foreach ($f in $auto, (Join-Path $menu 'Start MegaPOS.lnk')) { $s = $shell.CreateShortcut($f); $s.TargetPath = $node; $s.Arguments = '"' + (Join-Path $dir 'start.js') + '" --hidden'; $s.WorkingDirectory = $dir; $s.WindowStyle = 7; $s.Description = 'Starts MegaPOS'; $s.Save() }
  $s = $shell.CreateShortcut((Join-Path $menu 'Remove MegaPOS.lnk')); $s.TargetPath = 'powershell.exe'; $s.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $dir 'remove.ps1') + '"'; $s.WorkingDirectory = $env:TEMP; $s.Save()
  [IO.File]::WriteAllText((Join-Path $dir 'icons.json'), (ConvertTo-Json -InputObject @($icon, (Join-Path $menu 'MegaPOS.url'))))
  [IO.File]::WriteAllText((Join-Path $dir 'shortcuts.json'), (ConvertTo-Json -InputObject @($icon, $auto, $menu)))
  if (-not $quiet) {
    $old = Join-Path $dir 'MegaPOS.vbs'; if (Test-Path $old) { Remove-Item $old }
    $k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MegaPOS'; New-Item $k -Force | Out-Null
    Set-ItemProperty $k DisplayName 'MegaPOS'; Set-ItemProperty $k Publisher 'MegaPOS'; Set-ItemProperty $k NoModify 1 -Type DWord; Set-ItemProperty $k NoRepair 1 -Type DWord
    Set-ItemProperty $k UninstallString ('powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $dir 'remove.ps1') + '"')
    # tablets on the same network may connect, nobody from outside
    if (-not (Get-NetFirewallRule -DisplayName 'MegaPOS' -ErrorAction SilentlyContinue)) {
      Say 'Windows asks once for permission, so tablets on your Wi-Fi can connect. Please choose Yes.'
      $rule = "Get-NetFirewallApplicationFilter -Program '" + $node.Replace("'", "''") + "' -ErrorAction SilentlyContinue | Get-NetFirewallRule | Remove-NetFirewallRule; New-NetFirewallRule -DisplayName MegaPOS -Direction Inbound -Program '" + $node.Replace("'", "''") + "' -Protocol TCP -Action Allow -RemoteAddress LocalSubnet -Profile Any"
      try { Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList ('-NoProfile -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($rule))) } catch { Say 'Without this permission MegaPOS works on this computer, but tablets cannot connect. Run this file again to change it.' }
    }
  }
  if (-not $quiet -or $env:MEGAPOS_INSTALL_RUN) {
    Say '3 of 3  Starting...'
    Start-Process $node -ArgumentList ('"' + (Join-Path $dir 'start.js') + '" --hidden') -WorkingDirectory $dir -WindowStyle Hidden
    $up = ''
    foreach ($i in 1..90) { Start-Sleep 1; try { $p = (Get-Content (Join-Path $dir 'port.json') -Raw | ConvertFrom-Json).port; Invoke-WebRequest -UseBasicParsing "http://localhost:$p/api/auth" -TimeoutSec 5 | Out-Null; $up = "http://localhost:$p"; break } catch {} }
    if (-not $up) { throw 'MegaPOS did not start. Restart the computer and open MegaPOS on the desktop.' }
    if (-not $quiet) { Start-Process $up }
    Say ('MegaPOS runs at ' + $up)
  }
  Write-Host ''
  Say 'Done. MegaPOS starts by itself with Windows. Open it with the MegaPOS icon on the desktop.'
  Say 'The address for tablets is in MegaPOS: Settings, Internet.'
} catch {
  Write-Host ''
  Write-Host ('  It did not work: ' + $_.Exception.Message) -ForegroundColor Red
  Say 'Check the internet connection and run this file again. A code works for 24 hours.'
}
`);
}

module.exports = { id, pack, starter, installer, NODE };
