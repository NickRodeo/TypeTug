// Draws the tug of war. It only displays what the server reports, plus instant local reactions.
import { drawCharacter, drawCloud, drawStar } from "./character.js";

const W = 1120, H = 320, GROUND = 250, ROPE_Y = 195;
const SHIFT = 150;                       // how far the rope can move from the center, in pixels
const TEAM_COLORS = { A: "#D6452D", B: "#2F6FD1" };
const CHALK = "#F2F5F0", TURF = "#27583F", ROPE = "#B98B4A";

// What flies off a character when it pulls. Index = the "effect" part of the avatar.
const EFFECTS = [
  { kind: "dot",   colors: ["#F2F5F0"], count: 4, gravity: 0.15 },
  { kind: "spark", colors: ["#FFE066", "#FFB703"], count: 9, gravity: 0.15 },
  { kind: "flame", colors: ["#FF7A18", "#FFB703", "#E63946"], count: 9, gravity: -0.05 },
  { kind: "star",  colors: ["#FFD60A", "#FFF3B0"], count: 6, gravity: -0.03 },
  { kind: "heart", colors: ["#FF6B9D", "#FF99C0"], count: 6, gravity: -0.03 },
];
const CONFETTI = ["#D6452D", "#2F6FD1", "#F5C518", "#F2F5F0", "#7BC043", "#E86A9A"];
const random = (min, max) => min + Math.random() * (max - min);

export class Arena {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    canvas.width = W;
    canvas.height = H;
    this.reset([], null);
    requestAnimationFrame((time) => this.frame(time));
  }

  reset(players, me) {
    this.players = players;
    this.me = me;
    this.target = 0;       // rope position from the server (-1 .. 1)
    this.shown = 0;        // smoothed position that is actually drawn
    this.mvp = null;
    this.result = null;    // "A", "B" or "draw" after the match
    this.words = {};       // words completed per player
    this.mistakes = {};    // typos per player
    this.particles = [];
    this.pos = {};         // last drawn x of each player, used to spawn effects
    this.fx = Object.fromEntries(players.map((p) => [p.id, { pull: 0, stumble: 0, gloom: 0 }]));
  }

  // kind: "pull" (correct word) or "stumble" (typo). `label` is a floating text such as "+5".
  react(id, kind, label = "") {
    const fx = this.fx[id];
    if (!fx) return;
    fx[kind] = 1;
    const player = this.players.find((p) => p.id === id);
    const x = this.pos[id];
    if (!player || x === undefined) return;
    const away = player.team === "A" ? -1 : 1;
    if (kind === "pull") {
      const style = EFFECTS[player.avatar.effect] ?? EFFECTS[0];
      for (let i = 0; i < style.count; i++) {
        this.particles.push({
          kind: style.kind, color: style.colors[i % style.colors.length], gravity: style.gravity,
          x: x + away * random(10, 30), y: GROUND - random(5, 60),
          vx: away * random(0.5, 3.5), vy: style.gravity < 0 ? random(-3, -1) : random(-3.5, -1),
          life: 40, max: 40, size: random(3, 6), rot: random(0, 6), spin: random(-0.2, 0.2),
        });
      }
    } else {
      for (let i = 0; i < 5; i++) {                                        // red puffs when tripping
        this.particles.push({ kind: "dot", color: "#E63946", gravity: 0.1, x: x - away * 10, y: GROUND - 10,
          vx: random(-1.5, 1.5), vy: random(-2.5, -0.5), life: 25, max: 25, size: random(2, 4), rot: 0, spin: 0 });
      }
    }
    if (label) {
      this.particles.push({ kind: "text", text: label, color: kind === "pull" ? "#FFD60A" : "#FF8A80",
        x, y: GROUND - 110, vx: 0, vy: -1.1, gravity: 0, life: 50, max: 50, size: label.length > 4 ? 22 : 18, rot: 0, spin: 0 });
    }
  }

  update(snapshot) {
    this.target = snapshot.rope;
    for (const [id, count] of Object.entries(snapshot.words_done)) {
      if (id !== this.me && count > (this.words[id] ?? 0)) this.react(id, "pull");   // my own reactions are instant
      this.words[id] = count;
    }
    for (const [id, count] of Object.entries(snapshot.mistakes)) {
      if (id !== this.me && count > (this.mistakes[id] ?? 0)) this.react(id, "stumble");
      this.mistakes[id] = count;
    }
  }

  // The match is over: winners jump, losers collapse, confetti falls.
  finish(winner) {
    this.result = winner;
    for (let i = 0; i < 150; i++) {
      this.particles.push({ kind: "confetti", color: CONFETTI[i % CONFETTI.length], gravity: 0.06,
        x: random(0, W), y: random(-200, 0), vx: random(-1, 1), vy: random(1, 3),
        life: 160, max: 160, size: random(5, 9), rot: random(0, 6), spin: random(-0.2, 0.2) });
    }
  }

  // Many typos compared to words typed: a rain cloud appears over the character.
  isGloomy(id) {
    const typos = this.mistakes[id] ?? 0;
    return typos >= 3 && typos / (typos + (this.words[id] ?? 0) * 5) > 0.15;
  }

  frame(time) {
    if (this.canvas.offsetParent !== null) {   // skip drawing while the arena is hidden
      this.shown += (this.target - this.shown) * 0.12;
      for (const [id, fx] of Object.entries(this.fx)) {
        fx.pull *= 0.9;
        fx.stumble *= 0.92;
        fx.gloom += ((this.isGloomy(id) ? 1 : 0) - fx.gloom) * 0.05;
      }
      for (const p of this.particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.rot += p.spin;
        p.life -= 1;
      }
      this.particles = this.particles.filter((p) => p.life > 0);
      this.draw(time / 1000);
    }
    requestAnimationFrame((next) => this.frame(next));
  }

  draw(seconds) {
    const ctx = this.ctx;
    ctx.fillStyle = TURF;
    ctx.fillRect(0, 0, W, H);
    this.drawField();

    const offset = -this.shown * SHIFT;       // rope toward A (+1) moves everything left
    const figures = [];
    for (const team of ["A", "B"]) {
      const side = team === "A" ? -1 : 1;
      this.players.filter((p) => p.team === team).forEach((player, i) => {
        figures.push({ player, team, away: side, x: W / 2 + offset + side * (110 + i * 56), i });
      });
    }

    if (figures.length) {
      const xs = figures.map((f) => f.x);
      this.drawRope(Math.min(...xs), Math.max(...xs), seconds);
    }
    for (const f of figures) this.drawPlayer(f, seconds);
    this.drawFlag(W / 2 + offset);
    this.drawParticles();
  }

  drawPlayer({ player, team, away, x, i }, seconds) {
    const ctx = this.ctx;
    const fx = this.fx[player.id];
    this.pos[player.id] = x;
    const lead = team === "A" ? this.shown : -this.shown;
    const won = this.result === team;
    const lost = this.result && this.result !== "draw" && !won;
    const stumble = fx.stumble;

    drawCharacter(ctx, {
      x, y: GROUND, ropeY: ROPE_Y, away, avatar: player.avatar, band: TEAM_COLORS[team],
      lean: lost ? 0 : won ? 0.1 : 0.35 + 0.25 * lead + 0.3 * fx.pull + Math.sin(seconds * 12 + i) * 0.02,
      pull: fx.pull,
      tilt: lost ? 1.0 : stumble * (0.35 + Math.sin(seconds * 35) * 0.12),   // forward, toward the rope
      hop: won ? Math.abs(Math.sin(seconds * 8 + i)) * 18 : stumble * Math.abs(Math.sin(seconds * 20)) * 8,
      mood: lost || stumble > 0.3 ? "oops" : won || fx.pull > 0.3 ? "strain" : "ok",
    });

    const headX = x + away * 10;
    drawCloud(ctx, headX, 125, fx.gloom, seconds);
    if (player.id === this.mvp) {
      ctx.fillStyle = "#F5C518";
      ctx.strokeStyle = "#16241D";
      ctx.lineWidth = 2;
      drawStar(ctx, headX, 125 - Math.abs(Math.sin(seconds * 4)) * 6, 13, seconds);
      ctx.fill();
      ctx.stroke();
    }

    // name tag under the feet, in the team color
    const name = player.name.length > 8 ? player.name.slice(0, 7) + "…" : player.name;
    ctx.font = `${player.id === this.me ? 700 : 500} 12px 'Bricolage Grotesque', sans-serif`;
    ctx.textAlign = "center";
    const width = ctx.measureText(name).width + 12;
    ctx.fillStyle = TEAM_COLORS[team];
    ctx.fillRect(x - width / 2, GROUND + 10, width, 18);
    ctx.fillStyle = CHALK;
    ctx.fillText(name, x, GROUND + 23);
  }

  drawParticles() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (p.life / p.max) * 1.6);
      ctx.fillStyle = ctx.strokeStyle = p.color;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.kind === "text") {
        ctx.rotate(-p.rot);
        ctx.font = `700 ${p.size}px 'IBM Plex Mono', monospace`;
        ctx.textAlign = "center";
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#16241D";
        ctx.strokeText(p.text, 0, 0);
        ctx.fillText(p.text, 0, 0);
      } else if (p.kind === "spark") {
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-p.size, 0);
        ctx.lineTo(p.size, 0);
        ctx.stroke();
      } else if (p.kind === "star") {
        drawStar(ctx, 0, 0, p.size * 1.6);
        ctx.fill();
      } else if (p.kind === "heart") {
        const s = p.size;
        ctx.beginPath();
        ctx.moveTo(0, s * 0.6);
        ctx.bezierCurveTo(-s * 1.4, -s * 0.4, -s * 0.5, -s * 1.3, 0, -s * 0.4);
        ctx.bezierCurveTo(s * 0.5, -s * 1.3, s * 1.4, -s * 0.4, 0, s * 0.6);
        ctx.fill();
      } else if (p.kind === "confetti") {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else {                                            // "dot" and "flame"
        ctx.beginPath();
        ctx.arc(0, 0, p.kind === "flame" ? p.size * (p.life / p.max) * 1.4 : p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawField() {
    const ctx = this.ctx;
    ctx.strokeStyle = CHALK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, GROUND);
    ctx.lineTo(W, GROUND);
    ctx.stroke();
    ctx.setLineDash([8, 8]);                   // win lines
    for (const x of [W / 2 - SHIFT, W / 2 + SHIFT]) {
      ctx.beginPath();
      ctx.moveTo(x, 30);
      ctx.lineTo(x, GROUND);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = CHALK;
    ctx.font = "600 13px 'Bricolage Grotesque', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Red wins", W / 2 - SHIFT, 22);
    ctx.fillText("Blue wins", W / 2 + SHIFT, 22);
  }

  // The rope ripples more when many players are pulling at the same moment.
  drawRope(left, right, seconds) {
    const ctx = this.ctx;
    const energy = Math.min(3, Object.values(this.fx).reduce((sum, fx) => sum + fx.pull, 0));
    ctx.strokeStyle = ROPE;
    ctx.lineWidth = 5;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    const steps = 30;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = left + (right - left) * t;
      const sag = 8 * Math.sin(Math.PI * t);
      const ripple = Math.sin(t * 24 - seconds * 16) * energy * 2.2 * Math.sin(Math.PI * t);
      s ? ctx.lineTo(x, ROPE_Y + sag + ripple) : ctx.moveTo(x, ROPE_Y + sag + ripple);
    }
    ctx.stroke();
  }

  drawFlag(x) {
    const ctx = this.ctx;
    ctx.fillStyle = CHALK;
    ctx.fillRect(x - 1.5, ROPE_Y - 50, 3, 50);
    ctx.beginPath();
    ctx.moveTo(x + 1.5, ROPE_Y - 50);
    ctx.lineTo(x + 26, ROPE_Y - 42);
    ctx.lineTo(x + 1.5, ROPE_Y - 34);
    ctx.fill();
  }
}
