// Draws the tug of war. It only displays what the server reports, plus instant local reactions.
//
// The scene is a village field on Independence Day: bamboo fence, bunting, a worn patch of earth.
// Effects come from the world, not from a particle catalogue: feet kick up dust and clods, the rope
// throws friction sparks, grass tears loose, melati petals drift down for the stylish.
import { TEAM_COLORS, drawCharacter, shade } from "./character.js";

const W = 1120, H = 340, GROUND = 272, ROPE_Y = 200;
const MAX_TROUBLE = 10;                    // typo "heat": 2 brings a cloud, 4 heavy rain, 6 and up lightning
const SLIP_FRAMES = 55;                     // how long a banana-peel slip lasts, in frames
const SHIFT = 150;                         // how far the rope can move from the center, in pixels
const SIDE_GAP = 100, SPACING = 58;        // where the first player stands, and the space between players
const random = (min, max) => min + Math.random() * (max - min);
const NAMES = { A: "RED", B: "BLUE" };

// A tiny seeded generator so the trees and clouds are the same on every paint.
function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export class Arena {
  constructor(canvas, { createCanvas, autoStart = true } = {}) {
    this.canvas = canvas;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext("2d");
    this.makeCanvas = createCanvas ?? (() => document.createElement("canvas"));
    this.background = this.paintBackground();
    this.reset([], null);
    if (autoStart) requestAnimationFrame((time) => this.frame(time));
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
    this.shake = 0;
    this.tension = 0;
    // pull/stumble: quick reactions. slipAge: frames since the last slip on a banana peel (999 = not slipping).
    // trouble: recent typos, fading over time. It grows the rain cloud and brings lightning.
    this.fx = Object.fromEntries(players.map((p) => [p.id, { pull: 0, stumble: 0, gloom: 0, slipAge: 999, trouble: 0 }]));
    this.facing = {};      // which way each player faces (+1 = right), so bubbles lean away from the middle
    this.bubbles = {};     // chat speech bubbles above players: id -> { text, until } (until is a performance.now() time)
    this.bolts = [];       // lightning bolts that are currently flashing
    this.flash = 0;        // white flash over the whole arena after a lightning strike
    this.onThunder = null; // called with a player id when lightning strikes, so the page can play thunder
  }

  // Shows a chat message as a speech bubble above the player for a few seconds.
  say(id, text) {
    this.bubbles[id] = { text, until: performance.now() + 3500 };
  }

  // How much trouble (recent typos) a player has right now, from 0 up to MAX_TROUBLE.
  troubleOf(id) {
    return this.fx[id]?.trouble ?? 0;
  }

  // ---------- effects and reactions -------------------------------------------------------------

  // kind: "pull" (correct word) or "stumble" (typo). `label` is a floating text such as "+5".
  react(id, kind, label = "") {
    const fx = this.fx[id];
    if (!fx) return;
    fx[kind] = 1;
    const player = this.players.find((p) => p.id === id);
    const x = this.pos[id];
    if (!player || x === undefined) return;
    const face = player.team === "A" ? 1 : -1;
    const away = -face;
    if (kind === "pull") {
      this.spawnPull(player, x, face, away);
      this.tension = Math.min(1, this.tension + 0.35);
      fx.trouble *= 0.85;                                 // typing well clears the sky again
    } else {
      fx.slipAge = 0;                                     // slip on a banana peel
      fx.trouble = Math.min(MAX_TROUBLE, fx.trouble + 1);
      for (let i = 0; i < 6; i++) this.dust(x + face * random(10, 34), GROUND - 2, face * random(0.3, 1.8), 7);
      this.particles.push({ kind: "peel", color: "#F6D447", x: x + face * 28, y: GROUND - 4, vx: 0, vy: 0, gravity: 0,
        life: 70, max: 70, size: 11, rot: 0, spin: 0 });
    }
    if (label) {
      const big = label.length > 4;
      this.particles.push({ kind: "text", text: label, color: big ? "#FFD25A" : "#FFFFFF", x: x + face * 18, y: GROUND - 118,
        vx: face * 0.15, vy: -0.9, gravity: 0, life: big ? 62 : 44, max: big ? 62 : 44, size: big ? 22 : 17, rot: 0, spin: 0 });
    }
  }

  dust(x, y, vx, size) {
    this.particles.push({ kind: "dust", color: "#EBDDBA", x, y, vx, vy: random(-0.9, -0.2), gravity: -0.004,
      life: 34, max: 34, size, rot: 0, spin: 0 });
  }

  spawnPull(player, x, face, away) {
    const style = player.avatar?.effect ?? 0;
    const footX = x + face * 4;
    for (let i = 0; i < 3; i++) this.dust(footX + random(-6, 6), GROUND - 3, away * random(0.5, 1.7), random(5, 8));   // every pull scuffs the ground
    if (style === 1) {                                     // clods of earth fly back
      for (let i = 0; i < 4; i++) {
        this.particles.push({ kind: "clod", color: i % 2 ? "#6B4A2B" : "#8A6238", x: footX + random(-4, 6), y: GROUND - 4,
          vx: away * random(0.8, 2.6), vy: random(-4.2, -2.2), gravity: 0.3, life: 46, max: 46, size: random(2.6, 4.6), rot: random(0, 6), spin: random(-0.3, 0.3) });
      }
    } else if (style === 2) {                              // torn-up grass
      for (let i = 0; i < 7; i++) {
        this.particles.push({ kind: "grass", color: i % 2 ? "#5E9A3E" : "#7FBF4F", x: footX + random(-8, 8), y: GROUND - 3,
          vx: away * random(0.4, 2), vy: random(-3.4, -1.4), gravity: 0.14, life: 52, max: 52, size: random(4, 7), rot: random(0, 6), spin: random(-0.25, 0.25) });
      }
    } else if (style === 3) {                              // friction sparks where the hands slide on the rope
      for (let i = 0; i < 9; i++) {
        this.particles.push({ kind: "ember", color: i % 3 ? "#FFB347" : "#FF7A2F", x: x + face * random(24, 38), y: ROPE_Y + random(-4, 4),
          vx: away * random(0.6, 3.2), vy: random(-1.8, 0.8), gravity: 0.03, life: 24, max: 24, size: random(3, 6), rot: 0, spin: 0 });
      }
    } else if (style === 4) {                              // melati petals drift down
      for (let i = 0; i < 6; i++) {
        this.particles.push({ kind: "petal", color: "#FFFDF4", x: x + random(-18, 18), y: GROUND - random(95, 125),
          vx: random(-0.6, 0.6), vy: random(0.2, 0.7), gravity: 0.008, life: 80, max: 80, size: random(3.6, 5.4), rot: random(0, 6), spin: random(-0.08, 0.08), sway: random(0, 6) });
      }
    }
  }

  kick(strength) {                 // camera shake: 1 for every word, 2 for a combo milestone
    this.shake = Math.max(this.shake, strength === 2 ? 7 : 2.2);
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

  // The match is over: winners jump, losers are dragged off their feet, paper bits fall.
  finish(winner) {
    this.result = winner;
    const colors = [TEAM_COLORS[winner] ?? "#F0B429", "#F6F2E8", "#F0B429", TEAM_COLORS[winner] ?? "#C9352B"];
    for (let i = 0; i < 90; i++) {
      this.particles.push({ kind: "paper", color: colors[i % colors.length], gravity: 0.035,
        x: random(0, W), y: random(-260, -10), vx: random(-0.5, 0.5), vy: random(0.9, 2.1),
        life: 200, max: 200, size: random(6, 10), rot: random(0, 6), spin: random(-0.12, 0.12), sway: random(0, 6) });
    }
    this.shake = 8;
  }

  // Lightning from the player's cloud to the ground next to them.
  strike(id) {
    const x = this.pos[id];
    if (x === undefined) return;
    const points = [[x + random(-6, 6), GROUND - 140]];
    for (let y = GROUND - 140; y < GROUND; y += 24) points.push([points.at(-1)[0] + random(-16, 16), y + 24]);
    this.bolts.push({ points: points.map(([px, py]) => [px + (px < x ? -12 : 14), py]), life: 9 });
    this.flash = 1;
    this.shake = Math.max(this.shake, 6);
    this.onThunder?.(id);
  }

  // A looping fake match for the log-in screen.
  demo(players) {
    this.reset(players, null);
    clearInterval(this.demoTimer);
    let rope = 0, direction = 1, tick = 0;
    this.demoTimer = setInterval(() => {
      tick += 1;
      if (Math.abs(rope) > 0.55) direction = -Math.sign(rope);
      if (tick % 24 === 0) direction = -direction;
      rope = Math.max(-0.7, Math.min(0.7, rope + direction * 0.05 + random(-0.03, 0.03)));
      const team = direction > 0 ? "A" : "B";
      const pool = this.players.filter((p) => p.team === team);
      const who = pool[Math.floor(Math.random() * pool.length)];
      if (who) {
        this.words[who.id] = (this.words[who.id] ?? 0) + 1;
        this.react(who.id, "pull");
      }
      this.target = rope;
    }, 380);
  }

  // ---------- frame loop -----------------------------------------------------------------------------

  frame(time) {
    if (this.canvas.offsetParent !== null) {   // skip drawing while the arena is hidden
      this.step();
      this.draw(time / 1000);
    }
    requestAnimationFrame((next) => this.frame(next));
  }

  step() {
    this.shown += (this.target - this.shown) * 0.12;
    this.shake *= 0.86;
    this.tension *= 0.94;
    for (const [id, fx] of Object.entries(this.fx)) {
      fx.pull *= 0.9;
      fx.stumble *= 0.92;
      fx.slipAge += 1;
      fx.trouble *= 0.9985;                               // about 8 seconds to halve
      fx.gloom += ((fx.trouble >= 1.8 ? 1 : 0) - fx.gloom) * 0.06;
      if (fx.trouble >= 5.5 && Math.random() < 0.004 * fx.trouble) this.strike(id);
    }
    this.flash *= 0.84;
    this.bolts = this.bolts.filter((bolt) => (bolt.life -= 1) > 0);
    for (const p of this.particles) {
      p.x += p.vx + (p.sway !== undefined ? Math.sin(p.life * 0.15 + p.sway) * 0.5 : 0);
      p.y += p.vy;
      p.vy += p.gravity;
      p.rot += p.spin;
      p.life -= 1;
      if (p.kind === "clod" && p.y > GROUND + 4) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  draw(seconds) {
    const ctx = this.ctx;
    ctx.save();
    if (this.shake > 0.2) ctx.translate(random(-1, 1) * this.shake, random(-1, 1) * this.shake * 0.6);
    ctx.drawImage(this.background, 0, 0);
    this.drawBunting(seconds);

    const offset = -this.shown * SHIFT;       // rope toward A (+1) moves everything left
    this.drawWinPosts(seconds);
    const figures = [];
    for (const team of ["A", "B"]) {
      const side = team === "A" ? -1 : 1;
      this.players.filter((p) => p.team === team).forEach((player, i) => {
        figures.push({ player, team, face: -side, x: W / 2 + offset + side * (SIDE_GAP + i * SPACING), i });
      });
    }
    this.drawGroundMarks(offset);
    const xs = figures.map((f) => f.x + f.face * 31);
    this.drawRope(xs.length ? Math.min(...xs) - 34 : W / 2 - 160, xs.length ? Math.max(...xs) + 34 : W / 2 + 160, offset, seconds);
    for (const f of [...figures].sort((p, q) => Math.abs(q.x - W / 2 - offset) - Math.abs(p.x - W / 2 - offset))) this.drawPlayer(f, seconds);
    this.drawParticles();
    this.drawLightning();
    this.drawBubbles();
    this.drawDanger(seconds);
    ctx.restore();
  }

  drawPlayer({ player, team, face, x, i }, seconds) {
    const ctx = this.ctx;
    const fx = this.fx[player.id];
    this.pos[player.id] = x;
    this.facing[player.id] = face;
    const lead = team === "A" ? this.shown : -this.shown;
    const won = this.result === team;
    const lost = this.result && this.result !== "draw" && !won;
    const stumble = fx.stumble;
    const slip = fx.slipAge < SLIP_FRAMES ? fx.slipAge / SLIP_FRAMES : 1;      // 0..1 while slipping, 1 when done
    const slipping = slip < 1;
    const winProgress = won ? Math.abs(Math.sin(seconds * 7 + i * 0.9)) : 0;

    drawCharacter(ctx, {
      x, y: GROUND, ropeY: ROPE_Y, face, avatar: player.avatar, team, time: seconds + i * 0.7,
      lean: lost ? 0 : won ? 0.12 : Math.max(0.15, Math.min(1, 0.52 + 0.22 * lead + 0.28 * fx.pull)),
      pull: fx.pull,
      tilt: slipping ? -Math.sin(Math.min(slip * 1.5, 1) * Math.PI) * 0.95 : stumble * (0.34 + Math.sin(seconds * 35) * 0.1),
      hop: won ? winProgress * 16 : slipping ? Math.sin(slip * Math.PI) * 34 : stumble * Math.abs(Math.sin(seconds * 20)) * 5,
      cheer: won ? 1 : 0,
      fall: lost ? 1 : 0,
      scale: 0.96,
      mood: won ? "win" : lost ? "lose" : stumble > 0.3 || slipping ? "oops" : fx.pull > 0.3 || lead < -0.45 ? "strain" : "ok",
    });

    const headX = x + face * 2;
    if (slipping) this.drawDizzyStars(headX, GROUND - 132, seconds);
    if (fx.gloom > 0.05) this.drawCloud(headX, GROUND - 150, fx.gloom, seconds, fx.trouble);

    const name = player.name.length > 9 ? player.name.slice(0, 8) + "…" : player.name;      // name tag on the ground
    ctx.font = `${player.id === this.me ? 800 : 600} 12px 'Bricolage Grotesque', system-ui, sans-serif`;
    ctx.textAlign = "center";
    const width = ctx.measureText(name).width + 14;
    this.pill(x - width / 2, GROUND + 12, width, 19, TEAM_COLORS[team]);
    ctx.fillStyle = "#FFF9EA";
    ctx.fillText(name, x, GROUND + 25.5);
    if (player.id === this.mvp) {
      const bob = Math.sin(seconds * 4) * 2;
      this.pill(x - 19, GROUND - 156 + bob, 38, 17, "#F0B429");
      ctx.fillStyle = "#3A2A08";
      ctx.font = "800 11px 'Bricolage Grotesque', system-ui, sans-serif";
      ctx.fillText("MVP", x, GROUND - 143.5 + bob);
    }
    if (player.id === this.me && !this.result) {                               // a small arrow marks you
      ctx.fillStyle = "#FFF9EA";
      ctx.beginPath();
      ctx.moveTo(x - 5, GROUND + 38); ctx.lineTo(x + 5, GROUND + 38); ctx.lineTo(x, GROUND + 32);
      ctx.fill();
    }
  }

  pill(x, y, w, h, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + h / 2, y);
    ctx.arcTo(x + w, y, x + w, y + h, h / 2);
    ctx.arcTo(x + w, y + h, x, y + h, h / 2);
    ctx.arcTo(x, y + h, x, y, h / 2);
    ctx.arcTo(x, y, x + w, y, h / 2);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  // The cloud above a player who keeps making typos. The more trouble, the bigger, darker and rainier it gets.
  drawCloud(x, y, alpha, seconds, trouble = 2) {
    const ctx = this.ctx;
    const level = Math.min(trouble / MAX_TROUBLE, 1);
    const size = 1 + level * 1.3;
    const dark = Math.round(140 - level * 95);                         // light grey -> storm grey
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y - level * 12);
    ctx.scale(size, size);
    ctx.fillStyle = `rgb(${dark} ${dark + 8} ${dark + 18})`;
    for (const [dx, dy, r] of [[-17, 3, 10], [-6, -4, 13], [8, -5, 14], [19, 3, 10], [0, 6, 11]]) {
      ctx.beginPath();
      ctx.arc(dx + Math.sin(seconds * 2 + dx) * 0.8, dy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = "#9CC3E8";
    ctx.lineWidth = 2 / size;
    ctx.lineCap = "round";
    const drops = 3 + Math.round(level * 9);                           // 3 drops, up to 12 in a downpour
    const reach = 125;                                                 // how far a drop falls before it starts over
    for (let i = 0; i < drops; i++) {
      const lane = -22 + (i * 44) / Math.max(drops - 1, 1);
      const fall = (seconds * (60 + level * 50) + i * 17) % Math.max(reach / size, 30);
      ctx.beginPath();
      ctx.moveTo(lane, 16 + fall);
      ctx.lineTo(lane - 1.5, 22 + fall + level * 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Little stars circling the head of someone who just slipped.
  drawDizzyStars(x, y, seconds) {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = "#F6D447";
    ctx.strokeStyle = "#8A6A12";
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      const angle = seconds * 9 + (i * Math.PI * 2) / 3;
      const sx = x + Math.cos(angle) * 20;
      const sy = y + Math.sin(angle) * 6;
      ctx.beginPath();
      for (let point = 0; point < 10; point++) {
        const radius = point % 2 ? 2.4 : 5.4;
        const a = (point * Math.PI) / 5 - Math.PI / 2;
        ctx.lineTo(sx + Math.cos(a) * radius, sy + Math.sin(a) * radius);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  drawBubbles() {
    const ctx = this.ctx;
    const now = performance.now();
    for (const [id, bubble] of Object.entries(this.bubbles)) {
      const x = this.pos[id];
      const remaining = bubble.until - now;
      if (x === undefined || remaining <= 0) { delete this.bubbles[id]; continue; }
      const text = bubble.text.length > 28 ? `${bubble.text.slice(0, 27)}…` : bubble.text;
      ctx.save();
      ctx.globalAlpha = Math.min(1, remaining / 400);
      ctx.font = "700 22px Inter, system-ui, sans-serif";
      ctx.textAlign = "left";
      const width = ctx.measureText(text).width + 28;
      const leansLeft = (this.facing[id] ?? 1) > 0;                       // the left team's bubble opens to the left, the right team's to the right
      const left = Math.max(8, Math.min(W - width - 8, leansLeft ? x - width + 30 : x - 30));
      const top = GROUND - 232;
      ctx.fillStyle = "#FFFBF1";
      ctx.strokeStyle = "#241A12";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(left, top, width, 40, 14);
      ctx.moveTo(x - 8, top + 40); ctx.lineTo(x, top + 54); ctx.lineTo(x + 8, top + 40);      // the little tail pointing at the player
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#241A12";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, left + 14, top + 21);
      ctx.restore();
    }
  }

  drawLightning() {
    const ctx = this.ctx;
    for (const bolt of this.bolts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, bolt.life / 5);
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.beginPath();
      bolt.points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.strokeStyle = "rgb(160 200 255 / .55)";
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
    if (this.flash > 0.02) {
      ctx.save();
      ctx.fillStyle = `rgb(235 245 255 / ${this.flash * 0.6})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  drawParticles() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      const t = p.life / p.max;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.kind === "dust") {
        ctx.globalAlpha = 0.55 * t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (1.9 - t), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "peel") {                      // the banana peel everyone slips on
        ctx.globalAlpha = Math.min(1, t * 3);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = "#8A6A12";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();                                   // two peel strips curling out
        ctx.moveTo(-3, 0); ctx.quadraticCurveTo(-p.size, -p.size * 0.9, -p.size * 1.3, -p.size * 0.2);
        ctx.moveTo(3, 0); ctx.quadraticCurveTo(p.size, -p.size * 0.9, p.size * 1.3, -p.size * 0.2);
        ctx.stroke();
      } else if (p.kind === "clod") {
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(-p.size, -p.size * 0.4); ctx.lineTo(0, -p.size); ctx.lineTo(p.size, -p.size * 0.2);
        ctx.lineTo(p.size * 0.6, p.size * 0.8); ctx.lineTo(-p.size * 0.7, p.size * 0.7);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === "grass") {
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, t * 2);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(-1.2, 0); ctx.quadraticCurveTo(0, -p.size * 1.6, 1.2, 0); ctx.lineTo(0, p.size * 0.5);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === "ember") {
        ctx.globalAlpha = t;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-p.vx * 2.2, -p.vy * 2.2);
        ctx.stroke();
      } else if (p.kind === "petal") {
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, t * 2.5);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = "rgb(120 100 60 / .55)";
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.52, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === "paper") {
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.rot * 2.3));                 // the paper turns over as it falls
        ctx.globalAlpha = Math.min(1, t * 3);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      } else if (p.kind === "text") {
        ctx.globalAlpha = Math.min(1, t * 2.4);
        ctx.font = `800 ${p.size}px 'IBM Plex Mono', ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.lineJoin = "round";
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#241A12";
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
      }
      ctx.restore();
    }
  }

  // ---------- the scene --------------------------------------------------------------------------------

  paintBackground() {
    const canvas = this.makeCanvas();
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const rand = seeded(42);

    const sky = ctx.createLinearGradient(0, 0, 0, 215);
    sky.addColorStop(0, "#86C2EA");
    sky.addColorStop(1, "#FBE9C0");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#FFF3CC";                                           // sun
    ctx.beginPath(); ctx.arc(930, 78, 42, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#FFE7A0";
    ctx.beginPath(); ctx.arc(930, 78, 30, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "rgb(255 255 255 / .82)";                            // flat clouds
    for (const [cx, cy, s] of [[170, 70, 1], [470, 48, 0.8], [720, 92, 1.1]]) {
      for (const [dx, dy, r] of [[0, 0, 22], [26, 4, 18], [-26, 6, 16], [50, 10, 12], [-48, 10, 12]]) {
        ctx.beginPath(); ctx.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2); ctx.fill();
      }
    }

    const ridge = (base, amp, wave, color, phase) => {                   // hills
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, base - Math.sin(x / wave + phase) * amp - Math.sin(x / (wave * 0.37) + phase * 2) * amp * 0.25);
      ctx.lineTo(W, H);
      ctx.fill();
    };
    ridge(176, 20, 130, "#A5CBA0", 0.5);
    ridge(190, 14, 90, "#86B882", 2.1);

    for (let x = 10; x < W; x += 26 + rand() * 30) {                     // tree line
      const h = 24 + rand() * 20;
      ctx.fillStyle = "#6A5236";
      ctx.fillRect(x - 1.5, 196 - h * 0.5, 3, h * 0.5);
      ctx.fillStyle = rand() > 0.5 ? "#4F8E52" : "#5E9C5A";
      ctx.beginPath(); ctx.arc(x, 196 - h * 0.62, h * 0.46, 0, Math.PI * 2); ctx.fill();
    }

    const grass = ctx.createLinearGradient(0, 205, 0, H);                // field with mowing stripes
    grass.addColorStop(0, "#8FC265");
    grass.addColorStop(1, "#6FA64D");
    ctx.fillStyle = grass;
    ctx.fillRect(0, 205, W, H - 205);
    ctx.fillStyle = "rgb(30 80 20 / .07)";
    for (let x = 0; x < W; x += 140) ctx.fillRect(x, 205, 70, H - 205);

    ctx.fillStyle = "#BF9D63";                                           // bamboo fence along the back
    ctx.fillRect(0, 196, W, 3);
    ctx.fillRect(0, 209, W, 3);
    for (let x = 6; x < W; x += 22) {
      ctx.fillStyle = "#D2B073";
      ctx.fillRect(x, 186, 7, 30);
      ctx.fillStyle = "#A98450";
      ctx.fillRect(x + 5, 186, 2, 30);
      ctx.fillStyle = "#E4CA93";
      ctx.beginPath(); ctx.arc(x + 3.5, 186, 3.5, Math.PI, 0); ctx.fill();
    }
    ctx.fillStyle = "rgb(60 90 40 / .22)";                               // shadow under the fence
    ctx.fillRect(0, 216, W, 5);

    const earth = ctx.createRadialGradient(W / 2, GROUND + 8, 20, W / 2, GROUND + 8, 380);   // trampled earth
    earth.addColorStop(0, "rgb(190 152 96 / .85)");
    earth.addColorStop(1, "rgb(190 152 96 / 0)");
    ctx.fillStyle = earth;
    ctx.save();
    ctx.scale(1, 0.16);
    ctx.beginPath(); ctx.arc(W / 2, (GROUND + 8) / 0.16, 380, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = "rgb(255 255 255 / .06)";
    for (let i = 0; i < 80; i++) ctx.fillRect(rand() * W, 222 + rand() * 110, 2 + rand() * 4, 1.5);   // grass flecks
    return canvas;
  }

  // Red and white bunting between two poles, swaying a little.
  drawBunting(seconds) {
    const ctx = this.ctx;
    ctx.strokeStyle = "#5B452B";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const y = 14 + Math.sin(t * Math.PI) * 26;
      i ? ctx.lineTo(t * W, y) : ctx.moveTo(0, y);
    }
    ctx.stroke();
    for (let i = 0; i < 29; i++) {
      const t = (i + 0.5) / 29;
      const x = t * W;
      const y = 14 + Math.sin(t * Math.PI) * 26;
      const sway = Math.sin(seconds * 2.2 + i * 0.8) * 2.2;
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.lineTo(x + sway, y + 22);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? "#F6F0E2" : "#C9352B";
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = "rgb(36 26 18 / .55)";
      ctx.stroke();
    }
  }

  // The win lines: a pole with a team banner on each side.
  drawWinPosts(seconds) {
    const ctx = this.ctx;
    for (const [team, dir] of [["A", -1], ["B", 1]]) {
      const x = W / 2 + dir * SHIFT;
      ctx.fillStyle = "rgb(30 50 20 / .22)";
      ctx.beginPath(); ctx.ellipse(x, GROUND + 18, 12, 3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#F6F2E8";
      ctx.fillRect(x - 2, GROUND - 170, 4, 190);
      ctx.strokeStyle = "#241A12";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x - 2, GROUND - 170, 4, 190);
      const wave = Math.sin(seconds * 3 + dir) * 3;
      ctx.beginPath();
      ctx.moveTo(x + 2, GROUND - 168);
      ctx.lineTo(x + dir * 52, GROUND - 160 + wave);
      ctx.lineTo(x + dir * 44, GROUND - 146 + wave * 1.4);
      ctx.lineTo(x + dir * 52, GROUND - 132 + wave);
      ctx.lineTo(x + 2, GROUND - 124);
      ctx.closePath();
      ctx.fillStyle = TEAM_COLORS[team];
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#FFF9EA";
      ctx.font = "800 11px 'Bricolage Grotesque', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(NAMES[team] , x + dir * 24, GROUND - 141 + wave);
    }
  }

  // Chalk marks on the ground: the fixed center line, so you can see how far the rope has moved.
  drawGroundMarks(offset) {
    const ctx = this.ctx;
    ctx.fillStyle = "rgb(255 255 250 / .85)";
    ctx.fillRect(W / 2 - 2, GROUND + 6, 4, 36);
    for (const dir of [-1, 1]) {
      ctx.fillStyle = "rgb(255 255 250 / .55)";
      ctx.fillRect(W / 2 + dir * SHIFT - 1.5, GROUND + 6, 3, 36);
    }
    ctx.fillStyle = "rgb(255 255 250 / .5)";
    ctx.font = "600 10px 'Bricolage Grotesque', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("START", W / 2, GROUND + 54);
  }

  // A twisted manila rope with a red and white cloth tied in the middle.
  drawRope(left, right, offset, seconds) {
    const ctx = this.ctx;
    const energy = Math.min(1, this.tension + Object.values(this.fx).reduce((sum, fx) => sum + fx.pull, 0) * 0.3);
    const sag = 9 - energy * 7;
    const point = (t) => {
      const x = left + (right - left) * t;
      const ripple = Math.sin(t * 22 - seconds * 18) * energy * 2.4 * Math.sin(Math.PI * t);
      return [x, ROPE_Y + sag * Math.sin(Math.PI * t) + ripple];
    };
    const steps = 70;
    const line = () => {
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const [x, y] = point(s / steps);
        s ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
    };
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = "#4B3318";
    ctx.lineWidth = 10;
    line(); ctx.stroke();
    ctx.strokeStyle = "#C99B52";
    ctx.lineWidth = 6.6;
    line(); ctx.stroke();
    ctx.lineWidth = 2;                                                    // the twist
    for (let s = 0; s < steps; s += 1) {
      const [x, y] = point(s / steps);
      ctx.strokeStyle = "#8D6532";
      ctx.beginPath(); ctx.moveTo(x - 1.5, y + 3); ctx.lineTo(x + 2.5, y - 3); ctx.stroke();
      if (s % 2) {
        ctx.strokeStyle = "rgb(240 210 150 / .7)";
        ctx.beginPath(); ctx.moveTo(x + 1.5, y + 2.4); ctx.lineTo(x + 4, y - 1.4); ctx.stroke();
      }
    }
    const [mx, my] = point(0.5);                                          // the marker cloth
    const flutter = Math.sin(seconds * 6) * 2 * (0.4 + energy);
    ctx.fillStyle = "#C9352B";
    ctx.beginPath();
    ctx.moveTo(mx - 7, my + 4); ctx.lineTo(mx + 7, my + 4);
    ctx.lineTo(mx + 7 + flutter, my + 20); ctx.lineTo(mx - 7 + flutter, my + 20);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#F6F2E8";
    ctx.beginPath();
    ctx.moveTo(mx - 7 + flutter * 0.6, my + 12); ctx.lineTo(mx + 7 + flutter * 0.6, my + 12);
    ctx.lineTo(mx + 7 + flutter, my + 20); ctx.lineTo(mx - 7 + flutter, my + 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#241A12";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(mx - 7, my + 4); ctx.lineTo(mx + 7, my + 4); ctx.lineTo(mx + 7 + flutter, my + 20);
    ctx.lineTo(mx - 7 + flutter, my + 20); ctx.closePath();
    ctx.stroke();
  }

  // When one side is close to losing, its edge of the screen turns slightly red.
  drawDanger(seconds) {
    if (this.result || Math.abs(this.shown) < 0.6) return;
    const ctx = this.ctx;
    const strength = (Math.abs(this.shown) - 0.6) / 0.4;
    const losingLeft = this.shown < 0;                                    // rope toward B: team A is losing
    const grad = ctx.createLinearGradient(losingLeft ? 0 : W, 0, losingLeft ? 220 : W - 220, 0);
    const pulse = 0.6 + 0.4 * Math.sin(seconds * 8);
    grad.addColorStop(0, `rgb(150 20 20 / ${0.32 * strength * pulse})`);
    grad.addColorStop(1, "rgb(150 20 20 / 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
}
