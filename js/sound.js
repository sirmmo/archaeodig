// Sounds, made with WebAudio: no recordings. A scrape for each stroke (filtered noise: deeper and
// rougher for the mattock, light for the brush), a chime for a find, a rattle for the sieve.
let ctx = null;
let on = true;
const audio = () => {
  if (!on) return null;
  try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch { ctx = null; }
  return ctx;
};
function noise(a, dur, freq, q, gain) {
  const n = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 1.5;
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = a.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination);
  src.start();
}
function tone(a, freq, t0, dur, gain, type = 'sine') {
  const o = a.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = a.createGain();
  g.gain.setValueAtTime(0, a.currentTime + t0);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + t0); o.stop(a.currentTime + t0 + dur + 0.05);
}
export const sound = {
  set(v) { on = !!v; },
  dig(tool) {
    const a = audio(); if (!a) return;
    const p = { mattock: [260, 1.2, 0.55, 0.16], shovel: [420, 1.0, 0.4, 0.14], trowel: [1500, 2.5, 0.25, 0.09], brush: [3200, 0.8, 0.12, 0.08] }[tool] || [800, 1, 0.3, 0.1];
    noise(a, p[3], p[0] * (0.9 + Math.random() * 0.2), p[1], p[2]);
    if (tool === 'mattock') tone(a, 90, 0, 0.12, 0.25, 'triangle');
  },
  find() { const a = audio(); if (!a) return; [880, 1175, 1568].forEach((f, i) => tone(a, f, i * 0.09, 0.5, 0.12)); },
  sieve() { const a = audio(); if (!a) return; for (let i = 0; i < 6; i++) setTimeout(() => noise(a, 0.07, 2400, 1.5, 0.12), i * 70); },
  warn() { const a = audio(); if (!a) return; tone(a, 220, 0, 0.25, 0.12, 'square'); },
};
