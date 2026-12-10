# run_server.ps1
# Starts the memories server in the background, then a tunnel that gives it an https address.
# That address goes into the Lens config (Assets/Local/memory-server.json on the machine that sends to SPECS).
#
# Two kinds of tunnel:
#   -NgrokDomain something.ngrok-free.app   ngrok on your free fixed domain: the address never changes.
#                                           Needs ngrok (-Ngrok path) with your authtoken added once:
#                                           ngrok config add-authtoken <token>   (in your own terminal)
#   (no option)                             a Cloudflare quick tunnel: a new trycloudflare.com address
#                                           every time it starts, so the Lens config must change with it.
#
# Usage, from this folder:   .\run_server.ps1 -NgrokDomain something.ngrok-free.app
# Options:                   -MlSharp "C:\path\to\ml-sharp"   -Port 8787   -Count 100000   -Grow 0.65
# Restart only the server:   .\run_server.ps1 -NoTunnel -Count 75000   (stop the old server process first)
# Restart only the tunnel:   .\run_server.ps1 -NoServer -NgrokDomain something.ngrok-free.app
# The server prints to local\server.out.log and local\server.err.log; watch it with
#   Get-Content .\local\server.out.log -Wait

param(
  [string]$MlSharp = "$env:USERPROFILE\Documents\TOOLS_vibecode\SPECS\ml-sharp",
  [string]$Ngrok = "$env:USERPROFILE\Documents\TOOLS_vibecode\ngrok\ngrok.exe",
  [string]$NgrokDomain = "",
  [int]$Port = 8787,
  [int]$Count = 100000,
  [double]$Grow = 0.65,
  [switch]$NoTunnel,
  [switch]$NoServer
)

if (-not $NoServer) {
  $python = Join-Path $MlSharp ".venv\Scripts\python.exe"
  $checkpoint = Join-Path $MlSharp "models\sharp_2572gikvuh.pt"
  if (-not (Test-Path $python)) { Write-Error "ML Sharp's Python was not found at $python"; exit 1 }
  if (-not (Test-Path $checkpoint)) { Write-Error "ML Sharp's model was not found at $checkpoint"; exit 1 }
  $logDir = Join-Path $PSScriptRoot "local"
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $server = Start-Process -FilePath $python -WorkingDirectory $PSScriptRoot -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logDir "server.out.log") -RedirectStandardError (Join-Path $logDir "server.err.log") `
    -ArgumentList @("-u", "server.py", "--checkpoint", "`"$checkpoint`"", "--port", "$Port", "--count", "$Count", "--grow", "$Grow")
  Write-Host "Memories server starting in the background (process $($server.Id)). Loading the model takes about a minute."
  Write-Host "Stop it with: Stop-Process -Id $($server.Id)"
  Write-Host "Tip: close Lens Studio during the demo; sharing the graphics card makes each photo slower."
}

if ($NoTunnel) { return }
if ($NgrokDomain) {
  if (-not (Test-Path $Ngrok)) { Write-Error "ngrok was not found at $Ngrok"; exit 1 }
  Write-Host "Starting ngrok on https://$NgrokDomain (the address stays the same every time)."
  & $Ngrok http --url "$NgrokDomain" "$Port"
} else {
  if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { Write-Error "cloudflared is not installed"; exit 1 }
  Write-Host "Starting the Cloudflare tunnel. Look for the https://...trycloudflare.com address below."
  & cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$Port"
}
