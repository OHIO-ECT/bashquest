# Headless-Edge self-test runner over CDP (Edge 149 dropped --dump-dom/--screenshot).
# Serves w:\tools, opens /bashquest/test/selftest.html, reads window.__selftest.
# Usage: pwsh test/run-cdp.ps1
$ErrorActionPreference = 'Stop'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
# kill stale headless instances (a zombie holding the debug port serves an OLD
# selftest.js and silently returns a wrong count); then use a fresh-ish port.
Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'remote-debugging-port' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 800
$port = Get-Random -Minimum 9400 -Maximum 9799
$url  = "http://localhost:8851/bashquest/test/selftest.html"

# ensure a server is up on 8851 (serving w:\tools)
$srv = $null
try { Invoke-WebRequest "http://localhost:8851/bashquest/test/selftest.html" -UseBasicParsing -TimeoutSec 2 | Out-Null }
catch {
  $srv = Start-Process -FilePath 'python' -ArgumentList @('-m','http.server','8851') -WorkingDirectory 'w:\tools' -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 2
}

Remove-Item "$env:TEMP\bq-cdp-run" -Recurse -Force -ErrorAction SilentlyContinue
$p = Start-Process -FilePath $edge -ArgumentList @('--headless=new','--disable-gpu',"--remote-debugging-port=$port","--user-data-dir=$env:TEMP\bq-cdp-run",$url) -PassThru -NoNewWindow
Start-Sleep -Seconds 4
$raw = (Invoke-WebRequest "http://localhost:$port/json" -UseBasicParsing -TimeoutSec 5).Content
$page = ($raw | ConvertFrom-Json) | Where-Object { $_.type -eq 'page' -and $_.url -like '*selftest.html*' } | Select-Object -First 1
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
function Send-Cdp($ws,$id,$expr){ $obj=@{id=$id;method='Runtime.evaluate';params=@{expression=$expr;returnByValue=$true}}; $b=[Text.Encoding]::UTF8.GetBytes(($obj|ConvertTo-Json -Compress -Depth 8)); $ws.SendAsync([ArraySegment[byte]]::new($b),[Net.WebSockets.WebSocketMessageType]::Text,$true,[Threading.CancellationToken]::None).Wait() }
function Recv-Cdp($ws){ $buf=[byte[]]::new(2097152); $sb=New-Object Text.StringBuilder; do{ $r=$ws.ReceiveAsync([ArraySegment[byte]]::new($buf),[Threading.CancellationToken]::None).GetAwaiter().GetResult(); [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf,0,$r.Count)) }while(-not $r.EndOfMessage); $sb.ToString() }
$result = $null
foreach ($i in 1..60) {
  Send-Cdp $ws $i 'JSON.stringify(window.__selftest ? {pass:window.__selftest.pass, n:window.__selftest.log.length, fails:window.__selftest.log.filter(function(x){return !x[1]}).map(function(x){return x[0]})} : (window.bashquest && window.bashquest.bootError ? {boot:String(window.bashquest.bootError)} : null))'
  $m = Recv-Cdp $ws | ConvertFrom-Json
  $val = $m.result.result.value
  if ($val -and $val -ne 'null') { $result = $val; break }
  Start-Sleep -Milliseconds 700
}
$ws.Dispose(); Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
if ($srv) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
if ($result) { "SELFTEST: $result" } else { "no result captured (timeout)" }
