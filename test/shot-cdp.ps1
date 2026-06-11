# Headless-Edge screenshot over CDP (Edge 149 dropped --screenshot). Loads
# index.html, runs a setup JS expression, then Page.captureScreenshot -> PNG.
# Usage: pwsh test/shot-cdp.ps1 <out.png> <setupExpr> [waitMs]
param([string]$Out = "$env:TEMP\bq-shot.png", [string]$Setup = 'true', [int]$WaitMs = 1500)
$ErrorActionPreference = 'Stop'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'remote-debugging-port' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 600
$port = Get-Random -Minimum 9400 -Maximum 9799
$url  = "http://localhost:8851/bashquest/index.html"
$srv = $null
try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2 | Out-Null }
catch { $srv = Start-Process -FilePath 'python' -ArgumentList @('-m','http.server','8851') -WorkingDirectory 'w:\tools' -PassThru -WindowStyle Hidden; Start-Sleep -Seconds 2 }
Remove-Item "$env:TEMP\bq-shot-run" -Recurse -Force -ErrorAction SilentlyContinue
$p = Start-Process -FilePath $edge -ArgumentList @('--headless=new','--disable-gpu','--window-size=1280,860',"--remote-debugging-port=$port","--user-data-dir=$env:TEMP\bq-shot-run",$url) -PassThru -NoNewWindow
Start-Sleep -Seconds 4
$raw = (Invoke-WebRequest "http://localhost:$port/json" -UseBasicParsing -TimeoutSec 5).Content
$page = ($raw | ConvertFrom-Json) | Where-Object { $_.type -eq 'page' -and $_.url -like '*index.html*' } | Select-Object -First 1
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
function Send-Cdp($ws,$id,$method,$params){ $obj=@{id=$id;method=$method;params=$params}; $b=[Text.Encoding]::UTF8.GetBytes(($obj|ConvertTo-Json -Compress -Depth 10)); $ws.SendAsync([ArraySegment[byte]]::new($b),[Net.WebSockets.WebSocketMessageType]::Text,$true,[Threading.CancellationToken]::None).Wait() }
function Recv-Cdp($ws){ $buf=[byte[]]::new(8388608); $sb=New-Object Text.StringBuilder; do{ $r=$ws.ReceiveAsync([ArraySegment[byte]]::new($buf),[Threading.CancellationToken]::None).GetAwaiter().GetResult(); [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf,0,$r.Count)) }while(-not $r.EndOfMessage); $sb.ToString() }
# wait for boot, then run the setup expression
Send-Cdp $ws 1 'Runtime.evaluate' @{expression='(async()=>{for(var i=0;i<200;i++){if(window.bashquest&&window.bashquest.ready)break;await new Promise(r=>setTimeout(r,50));}return true;})()';awaitPromise=$true}; Recv-Cdp $ws | Out-Null
# base64 the setup JS so any quotes survive the PowerShell -> CDP hop intact
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Setup))
Send-Cdp $ws 2 'Runtime.evaluate' @{expression="Promise.resolve(eval(atob('$b64')))";awaitPromise=$true;returnByValue=$true}; Recv-Cdp $ws | Out-Null
Start-Sleep -Milliseconds $WaitMs
Send-Cdp $ws 3 'Page.captureScreenshot' @{format='png'}
$resp = Recv-Cdp $ws | ConvertFrom-Json
$ws.Dispose(); Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
if ($srv) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
if ($resp.result.data) { [IO.File]::WriteAllBytes($Out, [Convert]::FromBase64String($resp.result.data)); "SHOT: $Out" } else { "no screenshot captured" }
