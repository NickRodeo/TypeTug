// Draws one character. Used by the arena, the character maker and the small portraits in the bracket.
//
// The body is posed with simple two-bone IK: the hands stay on the rope and the feet stay on the
// ground, and the knees and elbows bend to fit whatever lean the character has. Everything is drawn
// in a local space that faces right and is mirrored for the team on the right.
//
// The number of options in each list must match AVATAR_CHOICES in app/config.py.

export const SKINS = ["#F7D6B5", "#EDBC92", "#D8A173", "#B97D52", "#8C5A3A", "#5C3A26"];
export const HAIR_COLORS = ["#1D1612", "#3B261A", "#6B4526", "#A8733C", "#D8B25E", "#B3492C", "#C8CDD2", "#A81E3A"];
export const HAIR_NAMES = ["Crop", "Side part", "Spiky", "Afro", "Bun", "Ponytail", "Long", "Buzz", "Curly"];
export const FACE_NAMES = ["Classic", "Freckles", "Glasses", "Shades", "Mustache"];
export const HAT_NAMES = ["None", "Team cap", "Peci", "Hijab", "Caping", "Beanie", "Ikat kepala", "Bucket hat"];
export const JERSEYS = [
  ["Mustard", "#E5A92B"], ["Chalk", "#EFEBE0"], ["Forest", "#2F7D50"], ["Teal", "#2A97A0"],
  ["Violet", "#7B58B8"], ["Orange", "#E8742C"], ["Charcoal", "#3A3F4A"], ["Rose", "#E48AA9"],
];
export const ACCESSORY_NAMES = ["None", "Towel", "Scarf", "Medal", "Nose tape", "Sweatbands"];
export const EFFECT_NAMES = ["Dust", "Clods", "Grass", "Embers", "Melati"];   // what flies off when you pull

export const TEAM_COLORS = { A: "#C9352B", B: "#2A62B8" };
export const DEFAULT_AVATAR = { skin: 0, hair: 0, hair_color: 0, face: 0, hat: 0, jersey: 0, accessory: 0, effect: 0 };

// The rows of the character maker: swatches for colors, a name picker for everything else.
export const AVATAR_PARTS = [
  { key: "skin", label: "Skin", colors: SKINS },
  { key: "hair", label: "Hair", names: HAIR_NAMES },
  { key: "hair_color", label: "Hair color", colors: HAIR_COLORS },
  { key: "face", label: "Face", names: FACE_NAMES },
  { key: "hat", label: "Headwear", names: HAT_NAMES },
  { key: "jersey", label: "Jersey", colors: JERSEYS.map((j) => j[1]) },
  { key: "accessory", label: "Extra", names: ACCESSORY_NAMES },
  { key: "effect", label: "Pull effect", names: EFFECT_NAMES },
];

export function normalizeAvatar(avatar = {}) {
  const sizes = { skin: SKINS.length, hair: HAIR_NAMES.length, hair_color: HAIR_COLORS.length, face: FACE_NAMES.length,
                  hat: HAT_NAMES.length, jersey: JERSEYS.length, accessory: ACCESSORY_NAMES.length, effect: EFFECT_NAMES.length };
  const result = { ...DEFAULT_AVATAR };
  for (const [key, size] of Object.entries(sizes)) {
    if (Number.isInteger(avatar[key]) && avatar[key] >= 0 && avatar[key] < size) result[key] = avatar[key];
  }
  return result;
}

export function randomAvatar() {
  const pick = (n) => Math.floor(Math.random() * n);
  return { skin: pick(SKINS.length), hair: pick(HAIR_NAMES.length), hair_color: pick(HAIR_COLORS.length), face: pick(FACE_NAMES.length),
           hat: pick(HAT_NAMES.length), jersey: pick(JERSEYS.length), accessory: pick(ACCESSORY_NAMES.length), effect: pick(EFFECT_NAMES.length) };
}

const INK = "#241A12";
const WHITE = "#F6F2E8";

// ---------- small drawing helpers ----------------------------------------------------------

export function shade(hex, amount) {                 // amount < 0 darkens, > 0 lightens
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount);
  return `rgb(${mix((n >> 16) & 255)} ${mix((n >> 8) & 255)} ${mix(n & 255)})`;
}

const trace = (ctx, points, close = false) => {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
};

function fillStroke(ctx, fill, width = 2.4) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

const ellipse = (ctx, x, y, rx, ry, rot = 0) => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
};

function roundedRect(ctx, x, y, w, h, r) {            // ctx.roundRect is missing in some older browsers
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// A limb is a thick round-capped line with an outline: the outline is drawn first, slightly wider.
function limb(ctx, points, width, color) {
  ctx.lineCap = ctx.lineJoin = "round";
  trace(ctx, points);
  ctx.strokeStyle = INK;
  ctx.lineWidth = width + 4.4;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// Two-bone IK: where does the knee (or elbow) go so the limb reaches from `a` to `b`?
// `bend` picks the side the joint bows toward. Limbs stretch a little instead of detaching.
function joint(a, b, l1, l2, bend) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const dist = Math.max(Math.hypot(dx, dy), 0.001);
  const reach = (l1 + l2) * 0.999;
  const k = dist > reach ? dist / reach : 1;
  const s1 = l1 * k, s2 = l2 * k;
  const along = (s1 * s1 - s2 * s2 + dist * dist) / (2 * dist);
  const off = Math.sqrt(Math.max(0, s1 * s1 - along * along));
  const ux = dx / dist, uy = dy / dist;
  return [a[0] + ux * along - uy * off * bend, a[1] + uy * along + ux * off * bend];
}

// ---------- the whole character --------------------------------------------------------------
/*
  x, y       where the feet touch the ground          face   +1 looks right, -1 looks left
  ropeY      height of the rope in the same space      team   "A" or "B" (colors the shorts and the cap)
  lean       0..1 how far the body leans back          pull   0..1 a quick jerk after a correct word
  tilt       radians, stumble forward after a typo     hop    pixels of jump
  cheer      0..1 arms go up (winners)                 fall   0..1 pulled off their feet (losers)
  mood       "ok" | "strain" | "oops" | "win" | "lose" time   seconds, for the small idle motion
*/
export function drawCharacter(ctx, c) {
  const { x, y, face = 1, scale = 1, team = "A", lean = 0.4, pull = 0, tilt = 0, hop = 0, cheer = 0, fall = 0,
          mood = "ok", time = 0, avatar = DEFAULT_AVATAR } = c;
  const a = normalizeAvatar(avatar);
  const teamColor = TEAM_COLORS[team] ?? TEAM_COLORS.A;
  const skin = SKINS[a.skin];
  const jersey = JERSEYS[a.jersey][1];
  const ropeLocal = (c.ropeY ?? y - 72 * scale) / 1 - y;      // negative: above the ground
  const ropeHeight = ropeLocal / scale;
  const breathe = Math.sin(time * 3) * 0.6 * (1 - fall);

  // soft shadow stays on the ground while jumping
  ctx.save();
  ctx.fillStyle = "rgb(30 40 20 / .28)";
  ellipse(ctx, x + face * (8 + fall * 14) * scale, y + 1, (30 + fall * 8) * scale, 5 * scale);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y - hop * scale);
  ctx.scale(face * scale, scale);
  ctx.lineCap = ctx.lineJoin = "round";

  // --- pose
  const hip = [fall * 10, -45 + fall * 27 + breathe * 0.4];
  const theta = -lean * 0.6 - pull * 0.1 + tilt + fall * 1.15 - cheer * 0.12;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const body = ([px, py]) => [hip[0] + px * cos - py * sin, hip[1] + px * sin + py * cos];   // torso space -> local space
  const shoulder = body([2, -37]);
  const grip = [31 - pull * 2, ropeHeight + hop];                  // the rope stays put while the body jumps
  const handNear = cheer > 0 ? lerp(grip, [10, -118], cheer) : [...grip];
  const farGrip = [grip[0] - 9, grip[1] - 2];
  const handFar = cheer > 0 ? lerp(farGrip, [-6, -116], cheer) : farGrip;
  if (fall > 0) {                                                  // flung forward: hands out in front
    handNear[0] += fall * 8; handNear[1] = grip[1] + fall * 34;
    handFar[0] += fall * 6; handFar[1] = grip[1] + fall * 38;
  }
  const footFront = [24 + fall * 20, 0];
  const footBack = [3 - lean * 6 + fall * 30, 0];
  const hipFront = [hip[0] + 5, hip[1]];
  const hipBack = [hip[0] - 4, hip[1]];

  // --- far leg and far arm sit behind the body
  drawLeg(ctx, hipBack, footBack, skin, teamColor, true);
  drawArm(ctx, shoulder, handFar, skin, jersey, a.accessory === 5, true);

  // --- near leg
  drawLeg(ctx, hipFront, footFront, skin, teamColor, false);

  // --- torso, neck, head
  ctx.save();
  ctx.translate(hip[0], hip[1]);
  ctx.rotate(theta);
  drawTorso(ctx, jersey, teamColor, a.accessory, time, false);
  drawNeck(ctx, skin);
  ctx.save();
  ctx.translate(5, -59);
  ctx.rotate(-theta * 0.35 + (mood === "oops" ? 0.12 : 0));        // the head keeps looking at the rope
  ctx.scale(1.14, 1.14);                                           // a slightly big head reads better at small sizes
  drawHead(ctx, a, { teamColor, jersey, mood, time, pull });
  ctx.restore();
  drawTorso(ctx, jersey, teamColor, a.accessory, time, true);      // things that sit in front of the neck
  ctx.restore();

  // --- near arm is in front of everything
  drawArm(ctx, shoulder, handNear, skin, jersey, a.accessory === 5, false);
  ctx.restore();
}

function drawLeg(ctx, hip, foot, skin, teamColor, far) {
  const knee = joint(hip, foot, 25, 25, -1);
  const tone = far ? shade(skin, -0.16) : skin;
  const white = far ? shade(WHITE, -0.15) : WHITE;
  const team = far ? shade(teamColor, -0.2) : teamColor;
  limb(ctx, [hip, knee, [foot[0], foot[1] - 8]], 9, tone);
  limb(ctx, [lerp(knee, foot, 0.5), [foot[0], foot[1] - 9]], 9.4, white);          // sock
  limb(ctx, [hip, lerp(hip, knee, 0.93)], 15, team);                                // shorts
  ctx.beginPath();                                                                  // sneaker
  ctx.moveTo(foot[0] - 8, foot[1] - 12);
  ctx.lineTo(foot[0] + 3, foot[1] - 12);
  ctx.quadraticCurveTo(foot[0] + 16, foot[1] - 10, foot[0] + 17, foot[1] - 1);
  ctx.lineTo(foot[0] - 9, foot[1] - 1);
  ctx.closePath();
  fillStroke(ctx, white, 2.2);
  ctx.fillStyle = team;                                                             // sole stripe
  ctx.fillRect(foot[0] - 8.5, foot[1] - 4, 25, 3);
}

function drawArm(ctx, shoulder, hand, skin, jersey, wristband, far) {
  const elbow = joint(shoulder, hand, 21, 21, 1);
  const tone = far ? shade(skin, -0.16) : skin;
  limb(ctx, [shoulder, elbow, hand], 7.4, tone);
  limb(ctx, [shoulder, lerp(shoulder, elbow, 0.82)], 9.6, far ? shade(jersey, -0.2) : jersey);   // sleeve
  if (wristband) limb(ctx, [lerp(elbow, hand, 0.74), lerp(elbow, hand, 0.9)], 8.6, WHITE);
  ellipse(ctx, hand[0], hand[1], 5.4, 5.2);                                                       // fist
  fillStroke(ctx, tone, 2.2);
}

function drawNeck(ctx, skin) {
  ctx.fillStyle = skin;
  ctx.fillRect(-1, -45, 8, 9);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-1, -45); ctx.lineTo(-1, -36);
  ctx.moveTo(7, -45); ctx.lineTo(7, -36);
  ctx.stroke();
}

// front = false draws the jersey and what sits behind the neck, front = true the things on top of it.
function drawTorso(ctx, jersey, teamColor, accessory, time, front) {
  if (!front) {
    if (accessory === 2) {                                      // scarf tail flies behind
      const sway = Math.sin(time * 6) * 3;
      ctx.beginPath();
      ctx.moveTo(-6, -41);
      ctx.quadraticCurveTo(-24, -40 + sway, -36, -33 + sway * 1.5);
      ctx.lineTo(-33, -26 + sway * 1.5);
      ctx.quadraticCurveTo(-20, -32 + sway, -4, -34);
      ctx.closePath();
      fillStroke(ctx, shade(teamColor, -0.05), 2.2);
    }
    ctx.beginPath();                                            // body
    ctx.moveTo(-11, 4);
    ctx.quadraticCurveTo(-15, -18, -10, -38);
    ctx.quadraticCurveTo(0, -43, 13, -38);
    ctx.quadraticCurveTo(15, -18, 11, 4);
    ctx.closePath();
    fillStroke(ctx, jersey, 2.6);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = "rgb(0 0 0 / .13)";                          // shade on the back
    ctx.fillRect(-20, -46, 13, 56);
    ctx.fillStyle = WHITE;                                       // hem
    ctx.fillRect(-16, -3, 34, 5);
    ctx.fillStyle = shade(jersey, -0.24);                        // side seam
    ctx.fillRect(7, -36, 3, 36);
    ctx.restore();
    ctx.beginPath();                                            // waistband of the shorts, in team color
    ctx.moveTo(-11.5, 4); ctx.lineTo(11.5, 4); ctx.lineTo(11, 9); ctx.lineTo(-11, 9);
    ctx.closePath();
    fillStroke(ctx, teamColor, 2);
    return;
  }
  ctx.beginPath();                                              // collar
  ctx.moveTo(-2, -41); ctx.lineTo(8, -41); ctx.lineTo(3, -33);
  ctx.closePath();
  fillStroke(ctx, WHITE, 1.8);
  if (accessory === 1) {                                         // towel around the neck
    roundedRect(ctx, -12, -42, 27, 7, 3);
    fillStroke(ctx, WHITE, 2.2);
    ctx.beginPath();
    ctx.moveTo(6, -36); ctx.lineTo(15, -36); ctx.lineTo(16, -9); ctx.lineTo(7, -9);
    ctx.closePath();
    fillStroke(ctx, WHITE, 2.2);
    ctx.fillStyle = teamColor;
    ctx.fillRect(7.2, -16, 8.6, 3);
    ctx.fillRect(7.2, -11, 8.6, 2);
  } else if (accessory === 2) {                                  // scarf knot
    ctx.beginPath();
    ctx.moveTo(-9, -42); ctx.lineTo(12, -42); ctx.lineTo(13, -34); ctx.lineTo(-8, -34);
    ctx.closePath();
    fillStroke(ctx, shade(teamColor, -0.05), 2.2);
  } else if (accessory === 3) {                                  // medal on a ribbon
    ctx.lineCap = "round";
    ctx.strokeStyle = teamColor;
    ctx.lineWidth = 3;
    trace(ctx, [[-3, -40], [5, -20]]);
    ctx.stroke();
    trace(ctx, [[10, -40], [5, -20]]);
    ctx.stroke();
    ellipse(ctx, 5, -17, 5.6, 5.6);
    fillStroke(ctx, "#E8B93A", 2);
    ellipse(ctx, 5, -17, 2.4, 2.4);
    ctx.fillStyle = "#B8861F";
    ctx.fill();
  }
}

// ---------- head ---------------------------------------------------------------------------------
// Drawn around (0, 0), facing right. Used for the full body and for portraits.
export function drawHead(ctx, a, { teamColor, jersey, mood = "ok", time = 0, pull = 0 }) {
  const skin = SKINS[a.skin];
  const hair = HAIR_COLORS[a.hair_color];
  const R = 14.6;
  const hat = a.hat;
  const hijab = hat === 3;
  const hijabColor = shade(jersey, -0.02);

  if (!hijab) drawHairBack(ctx, a.hair, hair, R, time, pull);
  if (hijab) {
    ctx.beginPath();                                             // the cloth falls down the back and front
    ctx.moveTo(-17, -4);
    ctx.quadraticCurveTo(-22, 14, -15, 27);
    ctx.lineTo(18, 28);
    ctx.quadraticCurveTo(21, 12, 15, 2);
    ctx.closePath();
    fillStroke(ctx, hijabColor, 2.4);
  }

  ellipse(ctx, -6.5, 1.5, 3.2, 4.2);                             // ear
  fillStroke(ctx, shade(skin, -0.08), 2);
  ellipse(ctx, 0, 0, R - 0.4, R);                                // head
  fillStroke(ctx, skin, 2.6);
  ctx.beginPath();                                               // nose
  ctx.arc(R - 0.8, 2.4, 2.6, -1.2, 1.3);
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgb(214 90 80 / .22)";                         // cheek
  ellipse(ctx, 5.5, 6, 3.6, 2.6);
  ctx.fill();

  drawFace(ctx, a, mood, hair);

  if (!hijab) drawHairFront(ctx, a.hair, hair, R, hat);
  drawHat(ctx, hat, { teamColor, hijabColor, R, time });
}

function drawHairBack(ctx, style, color, R, time, pull) {
  const dark = shade(color, -0.2);
  if (style === 3) {                                             // afro: a big cloud behind and above
    ctx.beginPath();
    ctx.arc(-1, -5, 21, 0, Math.PI * 2);
    fillStroke(ctx, color, 2.6);
  } else if (style === 8) {                                      // curly: a puff of curls
    for (const [cx, cy, r] of [[-9, -7, 8], [-1, -14, 8.5], [8, -12, 7.5], [-12, 2, 6.5], [4, -17, 6]]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      fillStroke(ctx, color, 2.4);
    }
  } else if (style === 6) {                                      // long hair falls behind the shoulder
    ctx.beginPath();
    ctx.moveTo(-3, -14);
    ctx.quadraticCurveTo(-24, -10, -20, 12);
    ctx.quadraticCurveTo(-19, 26, -9, 30);
    ctx.lineTo(0, 12);
    ctx.closePath();
    fillStroke(ctx, color, 2.6);
  } else if (style === 5) {                                      // ponytail swings with the pull
    const swing = Math.sin(time * 5) * 3 + pull * 5;
    ctx.beginPath();
    ctx.moveTo(-10, -9);
    ctx.bezierCurveTo(-24, -11 + swing, -30, 4 + swing, -22, 17 + swing * 1.4);
    ctx.bezierCurveTo(-18, 9, -16, 0, -8, -3);
    ctx.closePath();
    fillStroke(ctx, color, 2.4);
    ctx.fillStyle = dark;
    ctx.fillRect(-13, -9, 4, 6);
  } else if (style === 4) {                                      // bun
    ctx.beginPath();
    ctx.arc(-6, -19, 7.4, 0, Math.PI * 2);
    fillStroke(ctx, color, 2.4);
  }
}

function drawHairFront(ctx, style, color, R, hat) {
  if (hat === 4 || hat === 5) return;                            // covered by a big hat
  const light = shade(color, 0.18);
  const cap = (end, hairline) => {
    ctx.beginPath();
    ctx.arc(0, 0, R + 1.6, Math.PI * 0.8, end);
    hairline();
    ctx.closePath();
    fillStroke(ctx, color, 2.4);
  };
  if (style === 0) {                                             // crop
    cap(Math.PI * 1.82, () => { ctx.quadraticCurveTo(6, -9.5, -2, -8); ctx.quadraticCurveTo(-8, -6, -11, 0); });
  } else if (style === 1) {                                      // side part with a sweep over the forehead
    cap(Math.PI * 1.9, () => { ctx.quadraticCurveTo(9, -4, 1, -9); ctx.quadraticCurveTo(-8, -6, -11, 0); });
    ctx.strokeStyle = light;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-3, -15); ctx.quadraticCurveTo(6, -14, 10, -7);
    ctx.stroke();
  } else if (style === 2) {                                      // spikes
    ctx.beginPath();
    ctx.moveTo(-13, -4);
    for (const [px, py] of [[-14, -17], [-8, -12], [-8, -24], [-1, -15], [3, -27], [7, -15], [14, -23], [13, -10]]) ctx.lineTo(px, py);
    ctx.lineTo(13, -4);
    ctx.quadraticCurveTo(4, -10, -3, -8);
    ctx.quadraticCurveTo(-9, -7, -13, -4);
    ctx.closePath();
    fillStroke(ctx, color, 2.4);
  } else if (style === 3) {                                      // afro: just a hairline over the forehead
    ctx.beginPath();
    ctx.arc(0, 0, R + 1.8, Math.PI * 1.1, Math.PI * 1.78);
    ctx.quadraticCurveTo(6, -11, -2, -10);
    ctx.quadraticCurveTo(-9, -8, -13, -4);
    ctx.closePath();
    fillStroke(ctx, color, 2.4);
  } else if (style === 7) {                                      // buzz cut: a thin tinted scalp
    ctx.beginPath();
    ctx.arc(0, 0, R + 0.5, Math.PI * 0.85, Math.PI * 1.8);
    ctx.quadraticCurveTo(6, -10.5, -2, -9.5);
    ctx.quadraticCurveTo(-9, -8, -12, -3);
    ctx.closePath();
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = INK;
    ctx.stroke();
  } else {                                                       // bun, ponytail, long, curly share a neat front
    cap(Math.PI * 1.84, () => { ctx.quadraticCurveTo(7, -10, -1, -8.5); ctx.quadraticCurveTo(-8, -6, -11, 0); });
  }
}

function drawFace(ctx, a, mood, hair) {
  const eyeX = [4.8, 11.6];
  const eyeY = -2;
  const closed = mood === "win" || mood === "lose" || mood === "oops";
  const covered = a.face === 3;                                  // shades hide the eyes
  ctx.lineCap = "round";

  if (!covered) {
    for (const ex of eyeX) {
      if (closed) {                                              // happy or squeezed eyes
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        if (mood === "win") ctx.arc(ex, eyeY + 1.5, 2.6, Math.PI * 1.1, Math.PI * 1.9);
        else if (mood === "lose") ctx.arc(ex, eyeY - 1, 2.6, Math.PI * 0.1, Math.PI * 0.9);
        else { ctx.moveTo(ex - 2.4, eyeY - 2); ctx.lineTo(ex + 1.4, eyeY); ctx.lineTo(ex - 2.4, eyeY + 2); }
        ctx.stroke();
      } else {
        ellipse(ctx, ex, eyeY, 2.9, 3.7);
        ctx.fillStyle = WHITE;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ellipse(ctx, ex + 0.9, eyeY + 0.2, 1.7, 2.3);
        ctx.fillStyle = INK;
        ctx.fill();
      }
    }
  }

  ctx.strokeStyle = shade(hair, -0.1);                           // brows
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  if (mood === "strain") {                                       // angry, determined
    ctx.moveTo(eyeX[0] - 3, eyeY - 7.2); ctx.lineTo(eyeX[0] + 3, eyeY - 4.6);
    ctx.moveTo(eyeX[1] - 3, eyeY - 4.8); ctx.lineTo(eyeX[1] + 3.4, eyeY - 7.4);
  } else if (mood === "oops") {
    ctx.moveTo(eyeX[0] - 3, eyeY - 5); ctx.lineTo(eyeX[0] + 3, eyeY - 7);
    ctx.moveTo(eyeX[1] - 3, eyeY - 7); ctx.lineTo(eyeX[1] + 3, eyeY - 5);
  } else if (!covered) {
    ctx.moveTo(eyeX[0] - 3, eyeY - 6); ctx.lineTo(eyeX[0] + 3, eyeY - 6.4);
    ctx.moveTo(eyeX[1] - 3, eyeY - 6.4); ctx.lineTo(eyeX[1] + 3, eyeY - 6);
  }
  ctx.stroke();

  if (a.face === 1) {                                            // freckles
    ctx.fillStyle = "rgb(120 66 40 / .7)";
    for (const [fx, fy] of [[5, 4], [8.5, 5.6], [11.5, 4], [7, 2.6]]) {
      ellipse(ctx, fx, fy, 0.9, 0.9);
      ctx.fill();
    }
  } else if (a.face === 2) {                                     // round glasses
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.9;
    for (const ex of eyeX) {
      ellipse(ctx, ex, eyeY, 4.6, 4.8);
      ctx.fillStyle = "rgb(190 225 235 / .35)";
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(eyeX[0] + 4.6, eyeY); ctx.lineTo(eyeX[1] - 4.6, eyeY);
    ctx.moveTo(eyeX[0] - 4.6, eyeY); ctx.lineTo(-8, eyeY - 1);
    ctx.stroke();
  } else if (a.face === 3) {                                     // shades
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(eyeX[0] - 6, eyeY - 4); ctx.lineTo(eyeX[1] + 6, eyeY - 4);
    ctx.lineTo(eyeX[1] + 5, eyeY + 3); ctx.quadraticCurveTo(eyeX[1], eyeY + 6, eyeX[1] - 3, eyeY + 3);
    ctx.lineTo(eyeX[0] + 3, eyeY + 3); ctx.quadraticCurveTo(eyeX[0] - 2, eyeY + 6, eyeX[0] - 6, eyeY + 3);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgb(255 255 255 / .55)";
    ctx.lineWidth = 1.4;
    trace(ctx, [[eyeX[0] - 3, eyeY - 2], [eyeX[0] + 0.5, eyeY - 2]]);
    ctx.stroke();
    ctx.strokeStyle = INK;
    trace(ctx, [[eyeX[0] - 6, eyeY - 3], [-9, eyeY - 2]]);
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (a.face === 4) {                                     // mustache
    ctx.fillStyle = shade(hair, -0.05);
    ctx.beginPath();
    ctx.moveTo(6, 5.6);
    ctx.quadraticCurveTo(10, 3.2, 15, 5);
    ctx.quadraticCurveTo(11, 7.8, 6, 5.6);
    ctx.fill();
  }

  ctx.strokeStyle = INK;                                         // mouth
  ctx.lineWidth = 2;
  const my = a.face === 4 ? 10 : 8.4;
  if (mood === "strain") {                                       // gritted teeth
    roundedRect(ctx, 7, my - 2, 8, 5, 2);
    ctx.fillStyle = WHITE;
    ctx.fill();
    ctx.stroke();
    trace(ctx, [[11, my - 2], [11, my + 3]]);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  } else if (mood === "win") {                                   // big laugh
    ctx.beginPath();
    ctx.moveTo(6.5, my - 2); ctx.quadraticCurveTo(11, my + 7, 16, my - 2); ctx.closePath();
    ctx.fillStyle = "#7A2A22";
    ctx.fill();
    ctx.stroke();
  } else if (mood === "oops") {                                  // wobbly
    ctx.beginPath();
    ctx.moveTo(7, my + 1); ctx.quadraticCurveTo(9, my - 2, 11, my + 1); ctx.quadraticCurveTo(13, my + 3, 15.5, my);
    ctx.stroke();
  } else if (mood === "lose") {
    ctx.beginPath();
    ctx.arc(11, my + 4, 4, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(11, my - 2.2, 4, Math.PI * 0.2, Math.PI * 0.8);
    ctx.stroke();
  }
  if (mood === "oops") {                                         // a sweat drop
    ctx.fillStyle = "#8EC3EC";
    ctx.beginPath();
    ctx.moveTo(-3, -17); ctx.quadraticCurveTo(-7, -11, -3, -9.5); ctx.quadraticCurveTo(1, -11, -3, -17);
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  if (a.accessory === 4) {                                       // nose tape
    ctx.save();
    ctx.translate(13.5, 3);
    ctx.rotate(-0.4);
    ctx.fillStyle = WHITE;
    ctx.fillRect(-4, -1.6, 8, 3.2);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    ctx.strokeRect(-4, -1.6, 8, 3.2);
    ctx.restore();
  }
}

function drawHat(ctx, hat, { teamColor, hijabColor, R, time }) {
  if (hat === 1) {                                               // team cap with a visor
    ctx.beginPath();
    ctx.arc(0, -1, R + 1.8, Math.PI, Math.PI * 2);
    ctx.closePath();
    fillStroke(ctx, teamColor, 2.6);
    ctx.beginPath();
    ctx.moveTo(6, -6); ctx.quadraticCurveTo(20, -8, 25, -3.4); ctx.quadraticCurveTo(15, -2.4, 6, -2);
    ctx.closePath();
    fillStroke(ctx, shade(teamColor, -0.22), 2.2);
    ctx.fillStyle = WHITE;
    ellipse(ctx, 1, -10, 2.2, 2.2);
    ctx.fill();
  } else if (hat === 2) {                                        // peci
    ctx.beginPath();
    ctx.moveTo(-10, -9); ctx.lineTo(-8, -24); ctx.lineTo(11, -24.5); ctx.lineTo(12.5, -9);
    ctx.closePath();
    fillStroke(ctx, "#27211C", 2.6);
    ctx.strokeStyle = "#C9A24B";
    ctx.lineWidth = 2;
    trace(ctx, [[-10, -11.5], [12.4, -11.5]]);
    ctx.stroke();
  } else if (hat === 3) {                                        // hijab: the frame around the face
    ctx.beginPath();
    ctx.ellipse(0, -1, R + 3.6, R + 4, 0, 0, Math.PI * 2);
    ctx.ellipse(4.8, 2.6, 10.8, 11.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = hijabColor;
    ctx.fill("evenodd");
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = INK;
    ctx.stroke();
  } else if (hat === 4) {                                        // caping, the farmer's straw cone
    ctx.beginPath();
    ctx.moveTo(-28, -5); ctx.lineTo(0, -29); ctx.lineTo(28, -5);
    ctx.quadraticCurveTo(0, 1, -28, -5);
    ctx.closePath();
    fillStroke(ctx, "#DDBD6E", 2.6);
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = "rgb(150 108 40 / .55)";
    ctx.lineWidth = 1.2;
    for (let i = -3; i <= 3; i++) { trace(ctx, [[0, -29], [i * 10, 1]]); ctx.stroke(); }
    for (const ry of [-20, -13, -7]) { trace(ctx, [[-30, ry], [30, ry]]); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = "#8A5A2B";
    ctx.lineWidth = 1.6;
    trace(ctx, [[-17, -4], [-11, 12], [10, 15], [14, 0]]);
    ctx.stroke();
  } else if (hat === 5) {                                        // beanie with a cuff and a pom
    ctx.beginPath();
    ctx.arc(0, -3, R + 1.8, Math.PI, Math.PI * 2);
    ctx.closePath();
    fillStroke(ctx, "#2D6573", 2.6);
    roundedRect(ctx, -16.6, -8.5, 33.6, 7, 3);
    fillStroke(ctx, "#8FB7C2", 2.4);
    ctx.strokeStyle = "rgb(30 70 80 / .6)";
    ctx.lineWidth = 1.2;
    for (let px = -12; px <= 14; px += 5) { trace(ctx, [[px, -8], [px, -2]]); ctx.stroke(); }
    ellipse(ctx, 0, -20.8, 4.6, 4.6);
    fillStroke(ctx, WHITE, 2.2);
  } else if (hat === 6) {                                        // ikat kepala: the headband
    const flap = Math.sin(time * 7) * 3;
    ctx.beginPath();
    ctx.moveTo(-12, -5); ctx.quadraticCurveTo(-24, -4 + flap, -29, 4 + flap * 1.4);
    ctx.lineTo(-23, 6 + flap * 1.4); ctx.quadraticCurveTo(-18, 0 + flap, -9, -1);
    ctx.closePath();
    fillStroke(ctx, teamColor, 2.2);
    ctx.beginPath();
    ctx.moveTo(-14.6, -5); ctx.quadraticCurveTo(0, -12, 15.4, -5); ctx.lineTo(15, 0.6);
    ctx.quadraticCurveTo(0, -5.6, -14.2, 0.6);
    ctx.closePath();
    fillStroke(ctx, teamColor, 2.4);
    ctx.fillStyle = WHITE;
    ctx.fillRect(-1.5, -9.5, 6, 6.5);
  } else if (hat === 7) {                                        // bucket hat
    ctx.beginPath();
    ctx.moveTo(-14, -3); ctx.quadraticCurveTo(-13, -22, 0, -22); ctx.quadraticCurveTo(13, -22, 14, -3);
    ctx.closePath();
    fillStroke(ctx, "#C7AE72", 2.6);
    ctx.beginPath();
    ctx.moveTo(-23, -2); ctx.quadraticCurveTo(0, -9, 24, -2); ctx.quadraticCurveTo(26, 3, 18, 3);
    ctx.quadraticCurveTo(0, -3, -19, 3); ctx.quadraticCurveTo(-26, 3, -23, -2);
    ctx.closePath();
    fillStroke(ctx, "#B49A5E", 2.4);
    ctx.fillStyle = teamColor;
    ctx.fillRect(-14, -9, 28, 3.4);
  }
}

// ---------- portrait: head and shoulders in a round badge ------------------------------------------

export function drawPortrait(ctx, avatar, size, team = "A") {
  const a = normalizeAvatar(avatar);
  const jersey = JERSEYS[a.jersey][1];
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#EADFC4";
  ctx.fillRect(0, 0, size, size);
  ctx.translate(size / 2, size * 0.5);
  ctx.scale(size / 62, size / 62);
  ctx.translate(-4, 6);
  ctx.beginPath();                                               // shoulders
  ctx.moveTo(-22, 34); ctx.quadraticCurveTo(-18, 17, 4, 16); ctx.quadraticCurveTo(26, 17, 30, 34);
  ctx.closePath();
  fillStroke(ctx, jersey, 2.6);
  ctx.fillStyle = SKINS[a.skin];
  ctx.fillRect(0, 8, 8, 10);
  drawHead(ctx, a, { teamColor: TEAM_COLORS[team], jersey, mood: "ok", time: 0 });
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1.25, 0, Math.PI * 2);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = TEAM_COLORS[team];
  ctx.stroke();
  ctx.restore();
}
