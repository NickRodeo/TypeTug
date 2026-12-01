// Sound effects made with the Web Audio API, so no audio files are needed.
let context = null;
let noise = null;

function audio() {
  if (!context) {
    context = new AudioContext();
    noise = context.createBuffer(1, context.sampleRate * 0.05, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;   // white noise
  }
  if (context.state === "suspended") context.resume();
  return context;
}

function envelope(a, peak, seconds, delay = 0) {
  const gain = a.createGain();
  gain.gain.setValueAtTime(peak, a.currentTime + delay);
  gain.gain.exponentialRampToValueAtTime(0.001, a.currentTime + delay + seconds);
  gain.connect(a.destination);
  return gain;
}

function tone(type, from, to, seconds, peak, delay = 0) {
  const a = audio();
  const osc = a.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, a.currentTime + delay);
  osc.frequency.exponentialRampToValueAtTime(to, a.currentTime + delay + seconds);
  osc.connect(envelope(a, peak, seconds, delay));
  osc.start(a.currentTime + delay);
  osc.stop(a.currentTime + delay + seconds + 0.05);
}

export const sound = {
  muted: localStorage.getItem("muted") === "1",

  setMuted(value) {
    this.muted = value;
    localStorage.setItem("muted", value ? "1" : "0");
  },

  // "kck": a very short click of filtered noise, slightly different every time
  key() {
    if (this.muted) return;
    const a = audio();
    const source = a.createBufferSource();
    const filter = a.createBiquadFilter();
    source.buffer = noise;
    source.playbackRate.value = 0.9 + Math.random() * 0.3;
    filter.type = "bandpass";
    filter.frequency.value = 2200 + Math.random() * 700;
    filter.Q.value = 1.2;
    source.connect(filter).connect(envelope(a, 0.6, 0.045));
    source.start();
  },

  // "pyuu": a rising sweep when a word is completed. The pitch climbs with the combo.
  word(combo = 0) {
    if (this.muted) return;
    const pitch = 1 + Math.min(combo, 20) * 0.04;
    tone("sine", 450 * pitch, 1500 * pitch, 0.2, 0.25);
    if (combo >= 5) tone("triangle", 900 * pitch, 2400 * pitch, 0.12, 0.08, 0.04);   // extra sparkle on a streak
  },

  typo() {
    if (this.muted) return;
    tone("sawtooth", 140, 100, 0.12, 0.12);
  },

  beep(final = false) {                                // countdown: 3, 2, 1 and a higher "go"
    if (this.muted) return;
    tone("square", final ? 880 : 440, final ? 880 : 440, 0.18, 0.1);
  },

  tick() {
    if (this.muted) return;
    tone("square", 1200, 1200, 0.04, 0.05);
  },

  win() {
    if (this.muted) return;
    [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, f, 0.22, 0.2, i * 0.12));
  },

  lose() {
    if (this.muted) return;
    [392, 330, 262].forEach((f, i) => tone("triangle", f, f * 0.97, 0.3, 0.18, i * 0.18));
  },
};
