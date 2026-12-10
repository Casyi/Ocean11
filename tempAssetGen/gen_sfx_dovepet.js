const fs = require('fs');
const path = require('path');
const ENGINE = '/Users/blackpanther/Library/Application Support/LS Collab/default/ls-extensions/plugins/ls-clad/skills/build-sfx/tools';
const audio = require(ENGINE);
const p = audio.sfx_presets;
const SR = audio.SAMPLE_RATE;
const PROJECT_ASSETS_SFX = '/Users/blackpanther/Documents/LS Collab/Ocean11/Assets/DovePet/Audio';
fs.mkdirSync(PROJECT_ASSETS_SFX, { recursive: true });

function toStereo(b) { return (b && b.left) ? b : audio.audio_primitives.stereoFromMono(b); }
function len(b) { return b.left ? b.left.length : b.length; }
// Layer list of [buf, offsetSec, gain] into a stereo buffer of durSec.
function layer(durSec, parts) {
  const n = Math.floor(durSec * SR);
  const out = { left: new Float32Array(n), right: new Float32Array(n) };
  for (const [buf, off, g] of parts) {
    const s = toStereo(buf); const o = Math.floor(off * SR);
    for (let i = 0; i < s.left.length && o + i < n; i++) { out.left[o + i] += s.left[i] * g; out.right[o + i] += s.right[i] * g; }
  }
  return out;
}
function fadeTail(b, sec) {
  const n = len(b); const f = Math.floor(sec * SR);
  for (const ch of (b.left ? [b.left, b.right] : [b])) for (let i = 0; i < f; i++) ch[n - 1 - i] *= i / f;
  return b;
}

function eggSelect() {
  const click = p.uiClick({ character: 'soft', pitch: 4 });
  const bellA = audio.synth_voices.bell(88, 0.3, 100, 240);
  const bellB = audio.synth_voices.bell(95, 0.25, 70, 240);
  const out = layer(0.32, [[click, 0, 0.6], [bellA, 0.005, 0.45], [bellB, 0.04, 0.3]]);
  return fadeTail(audio.mix_bus.applyFx(out, { hpf: 200, reverb: 'smallRoom', gain: 0.9 }), 0.01);
}

function eggPlace() {
  const thud = p.impact({ material: 'wood', size: 0.3 });
  const soft = p.impact({ material: 'soft', size: 0.25 });
  const sp = p.sparkle({ duration: 0.4 });
  const out = layer(0.55, [[thud, 0, 0.7], [soft, 0, 0.45], [sp, 0.06, 0.18]]);
  return fadeTail(audio.mix_bus.applyFx(out, { hpf: 80, lpf: 9000, gain: 0.9 }), 0.01);
}

function crackle(gain, centerHz) {
  const a = audio.transient_designer.designImpact({
    attack: { kind: 'snap', durationMs: 6, centerHz, lpHz: 10000, gain: 0.8 },
    body:   { kind: 'noise', decay: 0.05, hpHz: 2500, lpHz: 9000, gain: 0.4 },
  });
  const g = audio.granular.grainCloud({
    source: 'white', duration: 0.06, grainSizeMs: 3, density: 400, pitchSpread: 6,
    filter: { type: 'hp', freq: 3500, Q: 0.7 }, panSpread: 0.4,
  });
  return layer(0.12, [[a, 0, gain], [g, 0.002, gain * 0.5]]);
}
function eggCrack() {
  const breakSnap = audio.transient_designer.designImpact({
    attack: { kind: 'snap', durationMs: 12, centerHz: 4200, lpHz: 10000, gain: 0.9 },
    body:   { kind: 'tonal', freq: 1400, partials: 4, decay: 0.12, hpHz: 600, lpHz: 8000, gain: 0.35 },
  });
  const debris = audio.granular.grainCloud({
    source: 'white', duration: 0.35, grainSizeMs: 4, density: 260, pitchSpread: 8, ampJitter: 0.7,
    filter: { type: 'hp', freq: 3000, Q: 0.7 }, panSpread: 0.5,
  });
  audio.adsrExp(debris.left, 0.002, 0.08, 0.3, 0.25, 3);
  audio.adsrExp(debris.right, 0.002, 0.08, 0.3, 0.25, 3);
  const out = layer(1.0, [
    [crackle(0.45, 5200), 0.0, 1],
    [crackle(0.6, 4600), 0.22, 1],
    [crackle(0.75, 5000), 0.40, 1],
    [breakSnap, 0.58, 1.0],
    [debris, 0.60, 0.5],
  ]);
  return fadeTail(audio.mix_bus.applyFx(out, { hpf: 300, reverb: 'smallRoom', gain: 0.9 }), 0.01);
}

function peep(f0, f1, dur) {
  const b = audio.sweep(f0, f1, dur, 'sine', 'exponential');
  audio.adsrExp(b, 0.004, dur * 0.3, 0.6, dur * 0.5, 3);
  audio.fadeOut(b, 0.004);
  return b;
}
function hatchChirp() {
  const out = layer(0.85, [
    [peep(2600, 3800, 0.07), 0.00, 0.6],
    [peep(3000, 4200, 0.06), 0.10, 0.55],
    [peep(3600, 2800, 0.12), 0.19, 0.6],
    [peep(2800, 4000, 0.08), 0.36, 0.45],
    [p.sparkle({ duration: 0.7 }), 0.03, 0.3],
    [p.magicChime(), 0.0, 0.18],
  ]);
  return fadeTail(audio.mix_bus.applyFx(out, { hpf: 250, reverb: 'smallRoom', gain: 0.9 }), 0.015);
}

const jobs = { EggSelect: eggSelect, EggPlace: eggPlace, EggCrack: eggCrack, HatchChirp: hatchChirp };
const report = [];
for (const [name, fn] of Object.entries(jobs)) {
  try {
    const buf = fn();
    audio.mix_bus.masterChain(buf, { normalize: 'peak' });
    const file = path.join(PROJECT_ASSETS_SFX, name + '.wav');
    audio.WavBuilder.write(buf, file);
    let peak = 0;
    for (const ch of (buf.left ? [buf.left, buf.right] : [buf])) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    report.push({ name, path: 'Assets/DovePet/Audio/' + name + '.wav', duration_s: +(len(buf) / SR).toFixed(3), peak_db: +(20 * Math.log10(peak || 1e-9)).toFixed(2), bytes: fs.statSync(file).size });
  } catch (e) {
    report.push({ name, error: String(e && e.stack || e) });
  }
}
console.log(JSON.stringify(report, null, 1));
