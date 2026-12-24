# Prueft auf echtem Windows, ob der PC nach einem Absturz von Fox Proxy sein Internet zurueckbekommt.
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path 'windows/dist/win-unpacked/Fox Proxy.exe').Path
$reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$once = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$bad = 0
function Lage { $p = Get-ItemProperty $reg; "an=$($p.ProxyEnable) server=$($p.ProxyServer) ausnahmen=$($p.ProxyOverride) pac=$($p.AutoConfigURL)" }
function Einmal { (Get-ItemProperty $once -ErrorAction SilentlyContinue).FoxProxyRestore }
function T($n, $ok, $x) { Write-Host ($(if ($ok) { 'ok    ' } else { 'FEHLT ' }) + $n + '  | ' + $x); if (-not $ok) { $script:bad++ } }
function Start-Fox {
  $f = "$env:RUNNER_TEMP\halt.json"; Remove-Item $f -ErrorAction SilentlyContinue
  $env:FOX_SMOKE = $f; $env:FOX_SMOKE_HOLD = '1'
  Start-Process $exe | Out-Null
  for ($i = 0; $i -lt 120 -and -not (Test-Path $f); $i++) { Start-Sleep -Milliseconds 500 }
  Start-Sleep 3
  Get-Content $f | ConvertFrom-Json
}
function Bis($f, $s) { for ($i = 0; $i -lt $s * 4; $i++) { if (& $f) { return $true }; Start-Sleep -Milliseconds 250 }; return $false }
# So sah es vorher aus: ein Firmen-Proxy ist eingetragen, aber aus
Set-ItemProperty $reg ProxyEnable 0 -Type DWord; Set-ItemProperty $reg ProxyServer 'alt.example:3128'; Set-ItemProperty $reg ProxyOverride 'intern'; Set-ItemProperty $reg AutoConfigURL 'http://alt.example/proxy.pac'
$vorher = Lage

$j = Start-Fox
T 'Windows-Proxy ist gesetzt' ((Lage) -like "an=1 server=$($j.server) *") (Lage)
T 'Aufraeumen nach Neustart ist vorgemerkt' ((Einmal) -like '*Fox Proxy.exe" --restore-proxy') (Einmal)
taskkill /F /T /PID $j.pid | Out-Null
$t = Get-Date; $ok = Bis { (Lage) -eq $vorher } 20
T 'Absturz (ganzer Prozessbaum hart beendet): alles wie vorher' $ok ("nach {0:n1} s: {1}" -f ((Get-Date) - $t).TotalSeconds, (Lage))
$ok = Bis { -not (Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue) } 15
T 'Aufpasser ist danach auch weg' $ok ''
T 'Vormerkung ist geloescht' (-not (Einmal)) (Einmal)

$j = Start-Fox
taskkill /F /IM 'Fox Proxy.exe' | Out-Null; Start-Sleep 3
T 'Stromausfall (auch der Aufpasser ist weg): Proxy steht noch' ((Lage) -like "an=1 server=$($j.server) *") (Lage)
$cmd = Einmal; Remove-Item Env:FOX_SMOKE, Env:FOX_SMOKE_HOLD
cmd /c "$cmd"
$ok = Bis { (Lage) -eq $vorher } 20
T 'Naechstes Anmelden (RunOnce) raeumt auf' $ok (Lage)
$ok = Bis { -not (Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue) } 15
T 'und beendet sich wieder' $ok ''

# Laeuft Fox Proxy noch, darf das Aufraeumen nichts anfassen
$j = Start-Fox
Start-Process $exe -ArgumentList '--restore-proxy' -Wait
T 'Waehrend Fox Proxy laeuft, bleibt der Proxy an' ((Lage) -like "an=1 server=$($j.server) *") (Lage)
taskkill /F /T /PID $j.pid | Out-Null; $null = Bis { (Lage) -eq $vorher } 20
exit $bad
