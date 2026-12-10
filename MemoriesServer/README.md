# Memories (area D)

Owner: Justin. Branch: `justin-memories`.

Area D turns a photo into a Gaussian splat (a 3D scene made of soft coloured blobs), sends it to the glasses and shows it in the air.

## Two local files, never in git

On a fresh pull, Lens Studio logs `Failed to resolve dependency ../../Local/memory-server.json` and `../../Local/rsg-token.json`. These two files hold secrets, so git ignores the whole `Assets/Local/` folder: each machine has its own copy, or none. The Lens runs fine without them; only the live memory loop and the 3D Spatial Image need the real ones.

| File | Holds | Who needs the real one |
| --- | --- | --- |
| `Assets/Local/memory-server.json` | `{"url": "<tunnel address>", "key": "<access key>"}` for the memories server | Whoever tests **Make a memory** on SPECS. Get it from Justin once, offline (see "The Lens side" below). |
| `Assets/Local/rsg-token.json` | `{"snapToken": "<your Snap token>"}` | Whoever wants **D Spatial Image** in 3D. Generate your own: Window > Remote Service Gateway Token. |

**Everyone else: create placeholders** so the red errors go away. Close Lens Studio, then in the project folder run one of:

    # macOS / Linux
    mkdir -p Assets/Local && echo '{}' > Assets/Local/memory-server.json && echo '{}' > Assets/Local/rsg-token.json

    # Windows PowerShell
    New-Item -ItemType Directory -Force Assets\Local; Set-Content Assets\Local\memory-server.json '{}'; Set-Content Assets\Local\rsg-token.json '{}'

Reopen Lens Studio. The log then says the files are placeholders, and the Lens keeps its prepared memory and the flat photo. To use the real thing later, replace a placeholder's content; the file stays out of git either way.

**About `.meta` files.** Lens Studio rewrites some `.meta` files in `Assets/Memories/` (and elsewhere) when a project is opened on a different computer or Lens Studio build. A fresh clone opened and saved on Justin's Windows laptop stays clean, so it comes from the machine, not the project. Don't commit `.meta` changes for files you didn't edit; before committing, `git restore Assets/Memories` puts them back.

## Where things live

| Path | What | Who edits it |
| --- | --- | --- |
| `Assets/Memories/Memories.prefab` | The Memories area, slot 3 (D) of the test menu. Child `MemorySplat` has a Gaussian Splatting component; for now it shows the test splat, about 1.1 m to the wearer's left. Scripts will replace it at runtime. | Area D only |
| `Assets/Memories/Scripts/` | Lens scripts for sending, receiving and showing memories | Area D only |
| `Assets/Memories/Splats/` | Imported `.ply` splats, including the fallback memory (stored in Git LFS) | Area D only |
| `MemoriesServer/` | The laptop server that turns a photo into a memory (`server.py`, `splat_pack.py`, `run_server.ps1`, `test_client.py`). Outside `Assets/`, so Lens Studio ignores it. | Area D only |

The scene holds no copy of `Memories.prefab`: the test menu (`Assets/TestMenu/`) spawns a fresh one when D or All together is picked.

`Assets/Memories/Splats/test_cherry_50k.ply` is a stand-in made on 9 December from a public-domain photo. Replace it with a memory made at the event before the demo.

**Budget: at most 3 MB per memory.** A thinned `.ply` stores 56 bytes per splat, so a memory bundled in the Lens has at most 50,000 splats (2.8 MB). **Lag comes from overlap, not only from the count.** What the glasses pay for is how many splats stack over each point of the memory. The cherry stand-in stacks about 18 deep and runs smoothly; Le Greenwich at 39 lagged. Keep a prepared memory under about 20 (Docs/PLACES.md has the fix: shrink its splats). The server sends MSP1, 17 bytes per splat, so a live memory has 100,000 splats in 1.70 MB (150,000 fit in 2.55 MB but lagged on SPECS).

## Moving and resizing a memory

In the prefab, `MemoryGrab` is the memory's handle, placed at its centre. It has a box collider (42 × 20 × 58 cm), Interaction Kit's Interactable and InteractableManipulation, and `Assets/Memories/Scripts/MemoryHandle.ts`. Pinch with one hand from a distance to move the memory anywhere (Interaction Kit does not rotate on a one-hand far pinch). Pinch with both hands, for example on two corners: pull apart or together to resize it from 0.25× to 20×, and turn your hands to rotate it in any direction. Four glowing corner markers show where to pinch; they keep their size while the memory grows and brighten while it is hovered or held. `MemorySplat` sits under `MemoryGrab`, offset so the splat is centred on it.

## Snap Spatial Image, for comparison

Test menu slot 5, **D Spatial Image**, shows the same cherry photo turned into a 3D image by Snap's Spatial Image service (through Remote Service Gateway). It stands about 1.2 m to the wearer's right; **All together** shows it next to the splat on the left. It only becomes 3D on SPECS with internet and a Snap token; otherwise the photo stays flat.

The Snap token must never be committed (Snap's own rule, and ours). The scene's `RemoteServiceGatewayCredentials` keeps its placeholder text. Instead, on the machine that sends the Lens to SPECS:

1. Sign in to Lens Studio, then open Window > Remote Service Gateway Token and generate a Snap token.
2. Create `Assets/Local/rsg-token.json` with `{"snapToken": "<the token>"}`. Git ignores `Assets/Local/`.
3. Send to SPECS and pick **D Spatial Image** or **All together**. The log says "LocalSnapToken: Snap token loaded".

Machines without that file log "Failed to resolve dependency ../../Local/rsg-token.json". That is expected and harmless. Without a token, Snap's package also logs a promise warning after its "Bad Request".

A published Lens carries the token and works for every user; revoking the token breaks every published Lens that uses it.

## Keeping close-ups light

Up close, a memory fills the view with many layers of see-through splats, and the Lens slows down. `MemorySplat` uses the material `Assets/Memories/Materials/SplatNearFade.mat`. Its shader shrinks splats as they near the eyes and leaves out any within 12 cm. Closer than 50 cm it draws only a share of the splats, falling with the square of the distance, so the approach stays light. It also stops any single splat from looking larger than 0.8° from the eyes. Far away nothing changes. The four values are on the material: Fade Start, Hidden Within, Max Splat Size and Thin Start. Every memory shown on `MemorySplat` gets this automatically, including the ones the server sends.

## The pipeline

1. Area C hands over the photo the dove took.
2. The Lens uploads it over https (`InternetModule.fetch`; plain http forces Experimental mode).
3. A tunnel forwards it to the server on the laptop: ngrok on Justin's fixed address, or a Cloudflare quick tunnel as a fallback.
4. The server runs Apple ML Sharp, thins the result to 100,000 splats and packs them into MSP1, about 1.70 MB.
5. The Lens downloads the memory, decodes it into the four buffers of `GaussianSplattingAsset.createFromBuffers`, and puts the asset on `MemorySplat`.
6. If anything fails or takes too long, the Lens shows the prepared fallback memory instead.

## The memories server

`server.py` runs on the laptop with ML Sharp loaded on the graphics card; `splat_pack.py` thins and packs the splats (same thinning as `sharp_to_specs.py`); `test_client.py` sends a photo and checks the memory that comes back.

**Start it** from this folder: `.\run_server.ps1 -NgrokDomain <Justin's ngrok dev domain>`. The server starts in the background (about a minute to load, output in `local\server.out.log`), then ngrok serves it at that fixed https address, which never changes, so the Lens config never has to either. ngrok (`TOOLS_vibecode\ngrok\ngrok.exe`) uses the authtoken in its own settings on this laptop; the token is in the ngrok dashboard under Identity & Access, and never goes into git or chat. Without `-NgrokDomain` the script starts a Cloudflare quick tunnel instead, whose `https://some-words.trycloudflare.com` address changes every time it restarts. Close Lens Studio during the demo if you can: sharing the graphics card makes each photo slower.

**Access key.** Every request except `/health` needs the header `X-Memory-Key`. The key is created on first start in `MemoriesServer/local/server-key.txt` (git ignores `local/`) or taken from the environment variable `MEMORY_SERVER_KEY`. It travels inside the Lens, so treat it as a door lock against strangers, not as a real secret; never put it in git, a URL or a chat. To change it, delete the file and restart.

| Request | Answer |
| --- | --- |
| `POST /memories` with a JPEG or PNG body (or JSON `{"image": "<base64>"}`), optional `?fov_deg=` | `202 {"id", "status", "position", "eta_seconds"}` |
| `GET /memories/<id>` | `{"id", "status": "queued" \| "working" \| "done" \| "failed", ...}` |
| `GET /memories/<id>/splat` | the memory in MSP1 (`application/octet-stream`) |
| `GET /health` | `{"ok", "ready", "queue"}`, no key needed |
| `GET /stats` | photos received, converted and failed, per day, with the average time |

Send the photo's horizontal field of view (`fov_deg`) from the glasses: a JPEG made in the Lens has no camera information, and without it ML Sharp guesses 30 mm and makes the memory several times too small.

**MSP1 format** (full layout in `splat_pack.py`): a 48-byte header (magic, count, position bounds, log-scale bounds), then per splat 17 bytes: positions as uint16, scales as log-quantised uint8, rotations as int8 quaternions, colour and opacity as uint8. Packing the cherry memory and unpacking it again moved positions at most 0.02 cm, sizes 0.9%, rotations under 1° and colours 0.2%.

**Measured on 10 December** (RTX 4070 laptop, Lens Studio open): first photo after start-up 25.6 s on the server, later photos about 36 s; through the tunnel from upload to downloaded memory 35 s. The server works on one photo at a time and accepts up to 6 waiting; more get "busy, try again in a minute".

## The Lens side

| Script (`Assets/Memories/Scripts/`) | What it does |
| --- | --- |
| `MemoryClient.ts` | One call for any area: `new MemoryClient(this).makeMemory(texture, fovDeg, onUpdate)` encodes the photo, uploads it, waits, downloads and decodes the memory, and resolves with `{asset, bounds, splats, seconds}`. Rejects on any failure or after 180 s, so the caller keeps its prepared memory. |
| `MemorySplatDecoder.ts` | Turns MSP1 into the four buffers of `GaussianSplattingAsset.createFromBuffers`, 4 ms per frame so the Lens never stalls. |
| `MemoryPhoto.ts` | Takes a still photo with the SPECS camera (capture session) and reports the camera's field of view. Device only. |
| `MemoryHandle.showMemory(asset, bounds)` | Shows a new memory on `MemoryGrab`: centred, 60 cm on its longest side, with the grab box and corners fitted to it. |
| `MemoryLoopTester.ts` | The **Make a memory** button in the Memories test area, low on the wearer's front-left. On SPECS it takes a photo; in the Preview it sends `cherry_photo`. Its label follows each step. |

The Lens only talks to **https**: Lens Studio refuses `http://` addresses ("URL is not secure"), even in the Preview, so always use the tunnel address.

**On the machine that sends the Lens to SPECS**, with the server and tunnel running on Justin's laptop:

1. Get `memory-server.json` from Justin, once. It holds `{"url": "<tunnel address>", "key": "<access key>"}`; Justin's copy is in `MemoriesServer/local/for-teammate/`. It does **not** come with `git pull`: git ignores it on purpose, because the key must never be in the repository or anywhere online. So it travels offline: a USB stick, a direct laptop-to-laptop transfer, or typing it in from his screen. Never by chat app or email.
2. Put it in the project as `Assets/Local/memory-server.json` (create the `Local` folder). Git ignores that folder, so it never gets committed.
3. Send to SPECS, pick **D Memories**, and pinch **Make a memory**. The first time, SPECS asks to allow the camera with internet; allow it.
4. Since 10 December the server has a fixed ngrok address, so the `url` no longer changes when the server or tunnel restarts. If Justin ever falls back to a Cloudflare quick tunnel, only the address changes; the key stays the same. The address is not a secret (it is useless without the key), so he can send it by any chat: replace the `url` value in `Assets/Local/memory-server.json` and send to SPECS again. The Lens sends a `ngrok-skip-browser-warning` header with every request, so ngrok's warning page for free addresses never gets in the way.

The key also ends up inside the Lens on the glasses. That is expected: it stays on the device, not online or in git.

Without the file the log says "MemoryClient: no Assets/Local/memory-server.json" (and Lens Studio logs "Failed to resolve dependency ../../Local/memory-server.json"); the button then reads "Server not set up" and the prepared memory stays.

**Tested on 10 December in the Preview** (cherry photo, through the tunnel): 26.9 s from the button to the new memory showing, of which 22.6 s on the server; the memory came out 40 × 17 × 60 cm and looked like the imported one. Not yet tested on SPECS: the camera photo, its field of view, and the venue Wi-Fi.

**Privacy and counting.** The photo and the 66 MB raw splats are deleted as soon as the memory is made; finished memories after an hour. `local/stats.jsonl` counts every photo received, converted and failed (no images, no personal data); read it at `GET /stats`.

## Tools already on this laptop

| Tool | Where |
| --- | --- |
| ML Sharp (`sharp.exe`) | `C:\Users\cavan\Documents\TOOLS_vibecode\SPECS\ml-sharp\.venv\Scripts\sharp.exe` |
| Thinning script | `C:\Users\cavan\Documents\TOOLS_vibecode\SPECS\ml-sharp\sharp_to_specs.py` |
| Viewer for a quick check | `C:\Users\cavan\Documents\TOOLS_vibecode\SPECS\ml-sharp\quick_view.py` |
| Fixed address | ngrok 3.39.13 (`TOOLS_vibecode\ngrok\ngrok.exe`, signed by ngrok, Inc.), free dev domain |
| Cloudflare tunnel (fallback) | `cloudflared` 2026.7.1, on the PATH |

## Detail of a live memory (10 Dec)

The first SPECS test (50,000 splats) looked too rough. ML Sharp makes about 1.07 million visible splats from a photo; thinning keeps a share and enlarges each kept splat by `sqrt(visible / kept) x grow` to close the gaps. At 50,000 every splat was 3.9 times its size, which smears everything.

Rendered side by side from the cherry photo (front, and 20 degrees to the side):

| Setting | Size | Enlarged | Result |
| --- | --- | --- | --- |
| 50,000 splats, grow 0.85 (first test) | 0.85 MB | x3.9 | smeared, people and branches lost |
| 150,000, grow 0.85 | 2.55 MB | x2.3 | people, branches and blossom back, still soft |
| 100,000, grow 0.65 (**now**) | 1.70 MB | x2.1 | between the two; the count that runs smoothly on SPECS |
| 150,000, grow 0.65 | 2.55 MB | x1.7 | sharper, no holes from the side, but lagged on SPECS (10 Dec evening) |
| 150,000, grow 0.5 | 2.55 MB | x1.3 | sharpest from the front, see-through holes from the side |

150,000 was never tested on SPECS (the lag reported on 10 Dec came from the Greenwich place splat, see Docs/PLACES.md); 100,000 ran smoothly on 9 Dec, so it is the default. To change the count, restart only the server; the tunnel address stays the same and the Lens needs no new deploy:

    .\run_server.ps1 -NoTunnel -Count 75000

Close the old server window first.

## Known from the proof of concept (9 Dec, Preview only)

- A Gaussian Splatting component created from a script draws nothing. Add it in the editor (done in the prefab) and let the script set its asset.
- An imported `.ply` has the import setting flipXY on by default, which turns it upside down and mirrored. Switch it off.
- `createFromBuffers` uses centimetres, colours from 0 to 1, and rotation as w, x, y, z.
- ML Sharp gives about 1.18 million splats per photo (66 MB). Thinned to `.ply`: 50,000 is about 2.8 MB, 100,000 about 5.6 MB (over budget).
- One photo took 79 to 230 seconds on this laptop. It is slower while Lens Studio shares the graphics card.
- A pale sky becomes haze through the whole scene. Use `--drop-sky`, or `--max-depth-m 30` when the photo has white things worth keeping.
- Rewriting all splats in one frame stalls the Lens. Spread the work over frames (about 4 ms per frame).
- `getRealTimeSeconds()` does not exist in Lens scripts. Use `Date.now()`.

## To agree with the other areas

- With C: what C hands over (a texture, or JPEG bytes), and which events D sends back (started, ready, failed).
- With E: how demo mode asks for the prepared memory, and where the wait is shown in the story.

## Open questions

- Organisers: may the team use Apple ML Sharp, whose model weights are licensed for non-commercial research only? Do splat files made on the laptop count as built at the event?
- Mentors: how many splats hold 45 fps on SPECS 27? Does a plain https upload from a Lens with camera access need anything beyond the permission prompt, and does the venue Wi-Fi allow it?
