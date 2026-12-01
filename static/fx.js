// Screen-space effects that sit on top of the whole page: particle bursts, rings, the zoom-and-vanish of a
// finished word, combo pop-ups and a colored glow around the screen edge.
// The arena has its own effects inside its canvas (arena.js). These ones belong to the typing area.
import { settings } from "./settings.js";

// What a streak is called, from the lowest streak that earns the name. `color` tints the effects.
export const COMBO_TIERS = [
  { at: 5, label: "NICE", color: "#F0B429" },
  { at: 10, label: "GREAT!", color: "#F2811D" },
  { at: 20, label: "AWESOME!!", color: "#E8452C" },
  { at: 30, label: "UNSTOPPABLE", color: "#B14FE0" },
  { at: 50, label: "LEGENDARY", color: "#1FA6D6" },
];

// Returns the highest tier a streak has reached, with its position in COMBO_TIERS (1 = lowest), or null.
export function comboTierFor(combo) {
  let found = null;
  COMBO_TIERS.forEach((tier, index) => {
    if (combo >= tier.at) found = { ...tier, number: index + 1 };
  });
  return found;
}

const INTENSITY = { off: 0, normal: 1, max: 2 };
const WORD_GREEN = "#2F7D50";
const randomBetween = (min, max) => min + Math.random() * (max - min);

export class Effects {
  constructor(canvas, layer, edgeGlow) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.layer = layer;                 // holds the elements that animate with CSS (word ghosts, pop-ups)
    this.edgeGlow = edgeGlow;
    this.particles = [];
    this.rings = [];
    this.storm = 0;
    this.running = false;
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  // 0 = no effects, 1 = normal, 2 = a lot more of everything
  get intensity() {
    return INTENSITY[settings.effects] ?? 1;
  }

  resize() {
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = window.innerWidth * ratio;
    this.canvas.height = window.innerHeight * ratio;
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  // ---- Things the game calls -----------------------------------------------------------------------------------

  // A tiny spark at the letter that was just typed correctly.
  keySpark(letterRect) {
    if (!this.intensity || !letterRect) return;
    this.burst(letterRect.right, letterRect.top + letterRect.height / 2, {
      count: 2 + this.intensity, colors: ["#2F7D50", "#F0B429"], speed: 2.6, size: 2.6, life: 380, gravity: 0.12,
    });
  }

  // A confirmed word: it zooms toward you and vanishes, with a puff of confetti where it was.
  wordCompleted(wordRect, text, combo) {
    if (!this.intensity || !wordRect) return;
    const tier = comboTierFor(combo);
    const color = tier ? tier.color : WORD_GREEN;
    this.wordGhost(wordRect, text, color, 1);
    if (this.intensity > 1) this.wordGhost(wordRect, text, color, 1.6);     // a slower echo behind the first one
    const centerX = wordRect.left + wordRect.width / 2;
    const centerY = wordRect.top + wordRect.height / 2;
    this.burst(centerX, centerY, {
      count: Math.min(8 + text.length * 2 + combo, 40) * this.intensity,
      colors: tier ? [tier.color, "#FFFFFF", "#F0B429"] : ["#2F7D50", "#7DAE87", "#F0B429"],
      speed: 5 + Math.min(combo, 20) * 0.15,
    });
  }

  // Every fifth word of a streak: a pop-up, a ring, a glow around the screen and, for big streaks, confetti.
  comboMilestone(combo, anchorRect) {
    const tier = comboTierFor(combo);
    if (!this.intensity || !tier || !anchorRect) return;
    const centerX = anchorRect.left + anchorRect.width / 2;
    this.popup(`x${combo}`, tier.label, centerX, anchorRect.top, tier.color);
    this.ring(centerX, anchorRect.top + anchorRect.height / 2, tier.color, 120 + tier.number * 40);
    this.glowEdge(tier.color);
    this.burst(centerX, anchorRect.top + anchorRect.height / 2, {
      count: (24 + tier.number * 10) * this.intensity, colors: [tier.color, "#FFFFFF", "#F0B429"], speed: 9, size: 6, life: 900,
    });
    if (tier.number >= 3) this.confettiRain(tier.color);
  }

  comboBroken(anchorRect) {
    if (!this.intensity || !anchorRect) return;
    this.popup("combo lost", "", anchorRect.left + anchorRect.width / 2, anchorRect.top, "#C9352B", "lost");
  }

  // A typo. `trouble` is how many typos the player made recently: the flash turns stormy as it grows.
  typoFlash(trouble = 1, anchorRect = null) {
    if (!this.intensity) return;
    this.glowEdge(trouble >= 4 ? "#3B5C9E" : "#C9352B", 0.5 + Math.min(trouble, 6) * 0.1);
    if (anchorRect) {
      const words = trouble >= 6 ? ["STORM!", "THUNDER!"] : trouble >= 3 ? ["Slippery!", "Careful!"] : ["Oops!", "Slipped!", "Whoops!"];
      this.popup(words[Math.floor(Math.random() * words.length)], "", anchorRect.left + anchorRect.width / 2, anchorRect.top, "#C9352B", "lost");
    }
  }

  // A lightning strike in the arena lights up the whole screen for a moment.
  lightning() {
    if (!this.intensity) return;
    this.glowEdge("#E6F0FF", 1.6);
  }

  // How stormy the player's sky is (0 to 10). From 3 up, rain streaks fall over the whole screen.
  setStorm(level) {
    this.storm = this.intensity ? level : 0;
    if (this.storm >= 3) this.start();
  }

  // ---- Building blocks -----------------------------------------------------------------------------------------

  burst(x, y, { count = 12, colors = ["#F0B429"], speed = 6, gravity = 0.25, size = 5, life = 700 } = {}) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const strength = randomBetween(0.3, 1) * speed;
      this.particles.push({
        x, y, vx: Math.cos(angle) * strength, vy: Math.sin(angle) * strength - speed * 0.25,
        gravity, size: randomBetween(size * 0.5, size), color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * Math.PI, spin: randomBetween(-0.3, 0.3), age: 0, life: randomBetween(life * 0.6, life),
      });
    }
    this.start();
  }

  confettiRain(color) {
    const count = 30 * this.intensity;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: Math.random() * window.innerWidth, y: -10 - Math.random() * 80, vx: randomBetween(-1, 1), vy: randomBetween(2, 5),
        gravity: 0.05, size: randomBetween(4, 8), color: [color, "#FFFFFF", "#F0B429", "#2A62B8"][i % 4],
        rotation: Math.random() * Math.PI, spin: randomBetween(-0.2, 0.2), age: 0, life: randomBetween(1100, 1800),
      });
    }
    this.start();
  }

  spawnRain(steps) {
    const drops = Math.round((this.storm - 2) * 1.6 * steps);   // storm 3: a few drops, storm 10: a downpour
    for (let i = 0; i < drops; i++) {
      this.particles.push({ rain: true, x: Math.random() * (window.innerWidth + 60), y: -20, vx: -3, vy: randomBetween(16, 24),
        color: "#9CC3E8", age: 0, life: window.innerHeight / 18 * 16.7 });
    }
  }

  ring(x, y, color, maxRadius = 100) {
    this.rings.push({ x, y, color, maxRadius, age: 0, life: 520 });
    this.start();
  }

  // The finished word as a floating copy that grows and fades away. `slowness` stretches the animation.
  wordGhost(rect, text, color, slowness) {
    const original = document.querySelector("#wall .w.current");
    const ghost = document.createElement("span");
    ghost.className = "word-ghost";
    ghost.textContent = text;
    ghost.style.cssText = `left:${rect.left}px; top:${rect.top}px; width:${rect.width}px; height:${rect.height}px;` +
      `--ghost-color:${color}; animation-duration:${0.55 * slowness}s; opacity:${slowness > 1 ? 0.45 : 1};`;
    if (original) ghost.style.font = getComputedStyle(original).font;
    this.layer.append(ghost);
    ghost.addEventListener("animationend", () => ghost.remove());
  }

  popup(big, small, x, y, color, extraClass = "") {
    const popup = document.createElement("div");
    popup.className = `combo-pop ${extraClass}`;
    popup.style.cssText = `left:${x}px; top:${y}px; --pop-color:${color};`;
    const bigText = document.createElement("b");
    bigText.textContent = big;
    popup.append(bigText);
    if (small) {
      const smallText = document.createElement("span");
      smallText.textContent = small;
      popup.append(smallText);
    }
    this.layer.append(popup);
    popup.addEventListener("animationend", () => popup.remove());
  }

  glowEdge(color, strength = 1) {
    this.edgeGlow.style.setProperty("--glow", color);
    this.edgeGlow.style.setProperty("--glow-strength", strength);
    this.edgeGlow.classList.remove("on");
    void this.edgeGlow.offsetWidth;          // restart the animation
    this.edgeGlow.classList.add("on");
  }

  // ---- Drawing loop: only runs while there is something to draw --------------------------------------------------

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    requestAnimationFrame((time) => this.frame(time));
  }

  frame(time) {
    const elapsed = Math.min(time - this.lastTime, 50);        // milliseconds; capped so a background tab does not jump
    this.lastTime = time;
    const steps = elapsed / 16.7;                               // 1 step = one frame at 60 fps
    const { context } = this;
    context.clearRect(0, 0, window.innerWidth, window.innerHeight);

    if (this.storm >= 3) this.spawnRain(steps);
    this.particles = this.particles.filter((p) => (p.age += elapsed) < p.life);
    for (const p of this.particles) {
      if (p.rain) {                                             // a falling streak of rain
        p.x += p.vx * steps;
        p.y += p.vy * steps;
        context.save();
        context.globalAlpha = 0.55;
        context.strokeStyle = p.color;
        context.lineWidth = 1.6;
        context.beginPath();
        context.moveTo(p.x, p.y);
        context.lineTo(p.x + p.vx * 1.4, p.y + p.vy * 1.4);
        context.stroke();
        context.restore();
        continue;
      }
      p.vy += p.gravity * steps;
      p.vx *= 0.985 ** steps;
      p.x += p.vx * steps;
      p.y += p.vy * steps;
      p.rotation += p.spin * steps;
      context.save();
      context.globalAlpha = Math.max(0, 1 - p.age / p.life);
      context.translate(p.x, p.y);
      context.rotate(p.rotation);
      context.fillStyle = p.color;
      context.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 + 1);
      context.restore();
    }

    this.rings = this.rings.filter((ring) => (ring.age += elapsed) < ring.life);
    for (const ring of this.rings) {
      const progress = ring.age / ring.life;
      context.save();
      context.globalAlpha = 1 - progress;
      context.strokeStyle = ring.color;
      context.lineWidth = 6 * (1 - progress) + 1;
      context.beginPath();
      context.arc(ring.x, ring.y, ring.maxRadius * (1 - (1 - progress) ** 3), 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }

    if (this.particles.length || this.rings.length || this.storm >= 3) {
      requestAnimationFrame((next) => this.frame(next));
    } else {
      this.running = false;
      context.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }
}

// An effect problem must never stop typing, so every public effect is guarded.
for (const name of ["keySpark", "wordCompleted", "comboMilestone", "comboBroken", "typoFlash", "lightning", "setStorm"]) {
  const method = Effects.prototype[name];
  Effects.prototype[name] = function guarded(...args) {
    try {
      return method.apply(this, args);
    } catch (error) {
      console.warn(`effects.${name} failed`, error);
    }
  };
}
