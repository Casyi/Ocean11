# run_server.ps1
# Starts the memories server in its own window, then a Cloudflare quick tunnel to it.
# The tunnel prints an https address like https://some-words.trycloudflare.com: that address
# goes into the Lens config (Assets/Local/memory-server.json on the machine that sends to SPECS).
# The address changes every time the tunnel restarts, so keep this window open during the demo.
#
# Usage, from this folder:   .\run_server.ps1
# Options:                   -MlSharp "C:\path\to\ml-sharp"   -Port 8787   -NoTunnel   -Count 150000   -Grow 0.65
# Restart only the server (the tunnel and its address stay):   .\run_server.ps1 -NoTunnel -Count 100000

param(
  [string]$MlSharp = "$env:USERPROFILE\Documents\TOOLS_vibecode\SPECS\ml-sharp",
  [int]$Port = 8787,
  [int]$Count = 150000,
  [double]$Grow = 0.65,
  [switch]$NoTunnel
)

$python = Join-Path $MlSharp ".venv\Scripts\python.exe"
$checkpoint = Join-Path $MlSharp "models\sharp_2572gikvuh.pt"
if (-not (Test-Path $python)) { Write-Error "ML Sharp's Python was not found at $python"; exit 1 }
if (-not (Test-Path $checkpoint)) { Write-Error "ML Sharp's model was not found at $checkpoint"; exit 1 }

$server = Start-Process -FilePath $python -WorkingDirectory $PSScriptRoot -PassThru `
  -ArgumentList @("server.py", "--checkpoint", "`"$checkpoint`"", "--port", "$Port", "--count", "$Count", "--grow", "$Grow")
Write-Host "Memories server starting in its own window (process $($server.Id)). Loading the model takes about a minute."
Write-Host "Tip: close Lens Studio during the demo; sharing the graphics card makes each photo slower."

if ($NoTunnel) { return }
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { Write-Error "cloudflared is not installed"; exit 1 }
Write-Host "Starting the Cloudflare tunnel. Look for the https://...trycloudflare.com address below."
& cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$Port"
