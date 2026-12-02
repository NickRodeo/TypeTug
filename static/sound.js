// Sound effects made with the Web Audio API, so no audio files are needed.
// The player can pick one of several typing sound packs (see `keyPacks`) and set the volume in the settings.
import { settings } from "./settings.js";

let context = null;
let master = null;     // every sound goes through this node, so the volume slider affects all of them
let noise = null;

function audio() {
  if (!context) {
    context = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });   // lowest delay between key and sound
    master = context.createGain();
    master.connect(context.destination);
    noise = context.createBuffer(1, context.sampleRate * 1.5, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;   // white noise
  }
  if (context.state === "suspended") context.resume();
  master.gain.value = settings.volume;
  return context;
}

const randomBetween = (min, max) => min + Math.random() * (max - min);

// A sound that starts at `peak` volume and fades out over `seconds`.
function envelope(a, peak, seconds, delay = 0) {
  const gain = a.createGain();
  gain.gain.setValueAtTime(peak, a.currentTime + delay);
  gain.gain.exponentialRampToValueAtTime(0.001, a.currentTime + delay + seconds);
  gain.connect(master);
  return gain;
}

// A pitched sound that glides from one frequency to another.
function tone(type, from, to, seconds, peak, delay = 0) {
  const a = audio();
  const oscillator = a.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, a.currentTime + delay);
  oscillator.frequency.exponentialRampToValueAtTime(to, a.currentTime + delay + seconds);
  oscillator.connect(envelope(a, peak, seconds, delay));
  oscillator.start(a.currentTime + delay);
  oscillator.stop(a.currentTime + delay + seconds + 0.05);
}

// A short burst of filtered noise: the base of every click, clack and thump.
function clickNoise({ type = "bandpass", frequency, q = 1, peak = 0.5, seconds = 0.045, rate = 1, delay = 0 }) {
  const a = audio();
  const source = a.createBufferSource();
  const filter = a.createBiquadFilter();
  source.buffer = noise;
  source.playbackRate.value = rate;
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  source.connect(filter).connect(envelope(a, peak, seconds, delay));
  source.start(a.currentTime + delay);
}

// Notes of a pentatonic scale never sound wrong together, so typing quickly sounds like playing.
const PENTATONIC_STEPS = [0, 2, 4, 7, 9];
function pentatonicNote(index, rootFrequency = 523.25) {
  const octave = Math.floor(index / PENTATONIC_STEPS.length) % 3;
  const semitones = PENTATONIC_STEPS[index % PENTATONIC_STEPS.length] + 12 * octave;
  return rootFrequency * 2 ** (semitones / 12);
}

// ---- Typing sound packs --------------------------------------------------------------------------------------------
// key(letterIndex): played for every correct letter. word(combo): played when a word is confirmed with space.

const classicWord = (combo) => {
  const pitch = 1 + Math.min(combo, 20) * 0.03;         // the pitch climbs a little with the combo
  tone("triangle", 210 * pitch, 110 * pitch, 0.14, 0.3);
  tone("sine", 480 * pitch, 640 * pitch, 0.05, 0.07);
};

const keyPacks = {
  classic: {
    label: "Classic click",
    key: () => clickNoise({ frequency: randomBetween(2200, 2900), q: 1.2, peak: 0.6, rate: randomBetween(0.9, 1.2) }),
    word: classicWord,
  },
  soft: {
    label: "Soft laptop",
    key: () => clickNoise({ type: "lowpass", frequency: randomBetween(1000, 1500), peak: 0.4, seconds: 0.06, rate: randomBetween(0.6, 0.8) }),
    word: (combo) => tone("sine", 260 + combo * 4, 170, 0.13, 0.22),
  },
  mechanical: {
    label: "Mechanical keyboard",
    key: () => {
      clickNoise({ type: "highpass", frequency: randomBetween(3000, 3800), peak: 0.45, seconds: 0.03 });
      tone("square", randomBetween(150, 190), 80, 0.05, 0.09);
    },
    word: () => {
      clickNoise({ type: "lowpass", frequency: 1000, peak: 0.7, seconds: 0.08, rate: 0.7 });
      tone("triangle", 140, 65, 0.14, 0.3);
      tone("sine", 3200, 2600, 0.05, 0.04);              // the little spring "ching" of a big key
    },
  },
  typewriter: {
    label: "Typewriter",
    key: () => {
      clickNoise({ frequency: randomBetween(1500, 1800), q: 2, peak: 0.7, seconds: 0.03 });
      tone("sawtooth", 2600, 1900, 0.02, 0.05);
    },
    word: () => {                                       // the bell at the end of a line
      tone("sine", 1568, 1560, 0.55, 0.16);
      tone("sine", 2352, 2340, 0.4, 0.06);
      clickNoise({ type: "lowpass", frequency: 800, peak: 0.5, seconds: 0.07, rate: 0.6 });
    },
  },
  bubble: {
    label: "Bubble pop",
    key: (index = 0) => {
      const base = randomBetween(380, 540) + index * 18;
      tone("sine", base, base * 1.7, 0.06, 0.25);
    },
    word: (combo) => {
      const base = 480 + Math.min(combo, 20) * 10;
      tone("sine", base, base * 2.2, 0.12, 0.3);
      tone("sine", base * 1.4, base * 3, 0.1, 0.14);
    },
  },
  musical: {
    label: "Musical notes",
    key: (index = 0) => {
      const frequency = pentatonicNote(index);
      tone("triangle", frequency, frequency, 0.1, 0.2);          // short, so fast typing stays crisp
      tone("sine", frequency * 2, frequency * 2, 0.06, 0.05);
    },
    word: (combo) => {                                  // a small chord, a little higher with every combo
      const root = pentatonicNote(Math.min(combo, 12), 261.63);
      [1, 1.25, 1.5].forEach((ratio) => tone("triangle", root * ratio, root * ratio, 0.3, 0.1));
    },
  },
  arcade: {
    label: "Arcade blips",
    key: (index = 0) => {
      const frequency = 520 + index * 45;
      tone("square", frequency, frequency * 1.05, 0.05, 0.08);
    },
    word: () => tone("square", 988, 1319, 0.14, 0.1),     // a coin: one quick rising blip
  },
  gun: {
    label: "Gunshots + reload (funny)",
    // Every letter is a shot: a blast, a sharp crack, a low thump and a tiny cartoon "pew" on top.
    key: (index = 0) => {
      clickNoise({ type: "lowpass", frequency: randomBetween(1800, 2600), peak: 0.8, seconds: 0.09, rate: randomBetween(0.8, 1.1) });
      clickNoise({ type: "highpass", frequency: 4000, peak: 0.45, seconds: 0.025 });
      tone("sine", randomBetween(170, 210), 45, 0.09, 0.45);
      tone("square", 1500 + Math.min(index, 10) * 70, 350, 0.05, 0.035);
    },
    // A word is a reload: shotgun pump "chk-CHAK" and a happy "ding" when the gun is ready again.
    word: () => {
      clickNoise({ frequency: 1800, q: 3, peak: 0.6, seconds: 0.035 });
      tone("square", 220, 120, 0.035, 0.1);
      clickNoise({ frequency: 1200, q: 3, peak: 0.85, seconds: 0.045, delay: 0.07 });
      tone("square", 160, 80, 0.05, 0.14, 0.07);
      tone("sine", 1760, 1760, 0.12, 0.06, 0.07);
    },
    // A typo is an empty gun: a dry "click".
    typoExtra: () => {
      clickNoise({ type: "highpass", frequency: 3000, peak: 0.6, seconds: 0.02 });
      tone("square", 900, 600, 0.02, 0.06);
    },
  },
  silent: {
    label: "No key sound (word sound only)",
    key: () => {},
    word: classicWord,
  },
};

const currentPack = () => keyPacks[settings.keySound] ?? keyPacks.classic;

export const sound = {
  muted: localStorage.getItem("muted") === "1",
  packs: Object.entries(keyPacks).map(([id, pack]) => ({ id, label: pack.label })),

  setMuted(value) {
    this.muted = value;
    localStorage.setItem("muted", value ? "1" : "0");
  },

  // Plays the selected pack once, so the player can hear a choice in the settings.
  preview() {
    const wasMuted = this.muted;
    this.muted = false;
    [0, 1, 2].forEach((letter) => setTimeout(() => this.key(letter), letter * 110));
    setTimeout(() => this.word(3), 420);
    this.muted = wasMuted;
  },

  key(letterIndex = 0) {
    if (this.muted) return;
    currentPack().key(letterIndex);
  },

  // The word sound of the pack, plus a faint shimmer that grows as the streak grows.
  word(combo = 0) {
    if (this.muted) return;
    currentPack().word(combo);
    if (combo >= 3) {
      const shimmer = 1200 + Math.min(combo, 30) * 40;
      tone("sine", shimmer, shimmer * 1.5, 0.12, 0.05);
    }
  },

  // Every fifth word of a streak: a rising arpeggio that gets longer and higher with the streak.
  combo(level) {
    if (this.muted) return;
    const root = 392 * 2 ** (Math.min(level, 8) / 12);
    const steps = [0, 4, 7, 12, 16, 19, 24].slice(0, 3 + Math.min(level, 4));
    steps.forEach((semitones, i) => {
      const frequency = root * 2 ** (semitones / 12);
      tone("triangle", frequency, frequency, 0.22, 0.17, i * 0.04);
      tone("sine", frequency * 2, frequency * 2, 0.15, 0.04, i * 0.04);
    });
  },

  comboBreak() {                                         // a long streak ended: a short sad slide down
    if (this.muted) return;
    tone("sawtooth", 320, 80, 0.3, 0.12);
    tone("triangle", 230, 60, 0.35, 0.16);
  },

  chat() {                                               // a message from someone else arrived
    if (this.muted) return;
    tone("sine", 700, 1100, 0.07, 0.1);
    tone("sine", 1100, 1500, 0.07, 0.07);
  },

  back() {                                               // went back to fix a skipped word
    if (this.muted) return;
    tone("sine", 420, 300, 0.06, 0.08);
  },

  // A typo: a thud and a cartoon slide whistle falling down. With more trouble the thud gets heavier.
  typo(trouble = 1) {
    if (this.muted) return;
    currentPack().typoExtra?.();
    tone("sawtooth", 140, 100, 0.12, 0.12);
    tone("sine", 900, 220, 0.28, 0.1);
    if (trouble >= 4) clickNoise({ type: "lowpass", frequency: 500, peak: 0.45, seconds: 0.25, rate: 0.5 });
  },

  thunder() {                                            // lightning strike: a crack, then a long low rumble
    if (this.muted) return;
    clickNoise({ type: "highpass", frequency: 2500, peak: 0.5, seconds: 0.06 });
    clickNoise({ type: "lowpass", frequency: 220, q: 0.7, peak: 0.9, seconds: 1.1, rate: 0.45 });
    tone("sawtooth", 70, 38, 0.9, 0.18);
  },

  beep(final = false) {                                  // countdown: 3, 2, 1 and a higher "go"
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

// Browsers keep audio locked until the first tap or key. Opening it early means the first typing sound is not late.
for (const eventName of ["pointerdown", "keydown", "touchend"]) {
  window.addEventListener(eventName, () => { try { audio(); } catch { /* no audio on this device */ } }, { once: true, capture: true });
}

// A sound problem (a browser without audio, for example) must never stop the game, so every sound call is guarded.
for (const [name, method] of Object.entries(sound)) {
  if (typeof method !== "function" || name === "setMuted") continue;
  sound[name] = (...args) => {
    try {
      return method.apply(sound, args);
    } catch (error) {
      console.warn(`sound.${name} failed`, error);
    }
  };
}
