// Draws one character. Used by the arena and by the avatar preview.
// The number of options in each list must match AVATAR_CHOICES in app/config.py.
export const COLORS = ["#F2B134", "#E4572E", "#2FA37A", "#2F6FD1", "#8E5BD9", "#E86A9A",
                       "#3BB8C4", "#8A8F98", "#7BC043", "#FF8A3D", "#3D4A6B", "#F2F5F0"];
export const HATS = ["No hat", "Cap", "Crown", "Horns", "Antenna", "Wizard", "Pirate", "Headphones", "Cat ears"];
export const FACES = ["Classic", "Shades", "Big eyes", "Visor"];
export const OUTFITS = ["None", "Cape", "Scarf", "Bowtie", "Star badge"];
export const EFFECTS = ["Dust", "Sparks", "Flames", "Stars", "Hearts"];   // what flies off when you pull
const INK = "#16241D";

const path = (ctx, points) => {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
};
const line = (ctx, x1, y1, x2, y2) => {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
};
const circle = (ctx, x, y, r) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
};
const ellipse = (ctx, x, y, rx, ry) => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
};

/*
  x, y      where the feet touch the ground
  away      -1 if the rope is to the right of the character, +1 if to the left
  avatar    { color, hat, face, outfit }   band: team color
  lean      0..1, how far the character leans back
  pull      0..1, proud pulling pose after a correct word
  tilt      radians, stumble forward after a typo
  hop       pixels, jump height
  mood      "ok" | "strain" | "oops"
*/
export function drawCharacter(ctx, c) {
  const { x, y, away, avatar, band, lean = 0.4, pull = 0, tilt = 0, hop = 0, mood = "ok", scale = 1 } = c;
  const body = COLORS[avatar.color];
  const ropeY = c.ropeY ?? y - 55 * scale;
  const face = -away;                                  // direction the character looks (toward the rope)

  ctx.save();                                          // soft shadow stays on the ground while jumping
  ctx.fillStyle = "rgb(0 0 0 / .25)";
  ellipse(ctx, x, y + 2 * scale, 26 * scale, 5 * scale);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = INK;
  ctx.translate(x, y - hop);
  ctx.scale(face * scale, scale);                      // everything below is drawn facing right

  ctx.lineWidth = 7;                                   // legs stay planted
  line(ctx, -6, -22, -16, -2);
  line(ctx, 6, -22, 14, -2);
  ctx.lineWidth = 2.5;
  ctx.fillStyle = "#F2F5F0";                           // sneakers
  for (const sx of [-17, 15]) {
    ellipse(ctx, sx, -2, 9, 5);
    ctx.fill();
    ctx.stroke();
  }

  ctx.translate(0, -22);                               // the upper body rotates around the hip
  ctx.rotate(-lean * 0.55 + tilt);
  ctx.scale(1, 1 + pull * 0.08);
  ctx.lineWidth = 3;

  if (avatar.outfit === 1) {                           // cape, behind the body
    ctx.fillStyle = "#B3263E";
    path(ctx, [[-10, -32], [-38, -2], [-30, 8], [-14, 0], [-4, 2], [0, -8]]);
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = body;                                // body with a lighter belly
  ellipse(ctx, 0, -16, 18, 20);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgb(255 255 255 / .28)";
  ellipse(ctx, 4, -14, 9, 12);
  ctx.fill();
  drawOutfit(ctx, avatar.outfit, band);

  ctx.fillStyle = body;                                // head
  circle(ctx, 4, -50, 17);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = band;                                // team headband
  ctx.fillRect(-20, -62, 50, 7);
  ctx.fillStyle = "rgb(255 120 120 / .35)";            // cheek
  circle(ctx, 2, -42, 4);
  ctx.fill();
  ctx.restore();
  ctx.stroke();

  drawFace(ctx, avatar.face);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  if (mood === "strain") {                             // determined: angry brows, open mouth
    line(ctx, 5, -60, 12, -56);
    line(ctx, 15, -56, 22, -60);
    ellipse(ctx, 13, -39, 4, 3);
    ctx.fill();
  } else if (mood === "oops") {                        // wobbly mouth and a sweat drop
    line(ctx, 8, -39, 12, -41);
    line(ctx, 12, -41, 18, -38);
    ctx.fillStyle = "#6FB4F0";
    circle(ctx, -6, -58, 3);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(13, -42, 4, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  drawHat(ctx, avatar.hat, band, body);
  const shoulder = ctx.getTransform().transformPoint(new DOMPoint(8, -26));   // where the arms start
  ctx.restore();

  const hand = { x: x + face * 30 * scale, y: ropeY };                        // arms reach the rope
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 9 * scale;
  line(ctx, shoulder.x, shoulder.y, hand.x, hand.y);
  ctx.strokeStyle = body;
  ctx.lineWidth = 5 * scale;
  line(ctx, shoulder.x, shoulder.y, hand.x, hand.y);
  ctx.fillStyle = "#F2F5F0";                                                  // glove
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5 * scale;
  circle(ctx, hand.x, hand.y, 6 * scale);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawOutfit(ctx, outfit, band) {
  ctx.lineWidth = 2.5;
  if (outfit === 2) {                                  // scarf in the team color
    ctx.fillStyle = band;
    ctx.fillRect(-12, -35, 28, 8);
    ctx.strokeRect(-12, -35, 28, 8);
    ctx.fillRect(-12, -28, 8, 16);
    ctx.strokeRect(-12, -28, 8, 16);
  } else if (outfit === 3) {                           // bow tie
    ctx.fillStyle = "#D6452D";
    path(ctx, [[8, -32], [-2, -38], [-2, -26]]);
    ctx.fill();
    ctx.stroke();
    path(ctx, [[8, -32], [18, -38], [18, -26]]);
    ctx.fill();
    ctx.stroke();
  } else if (outfit === 4) {                           // star badge
    ctx.fillStyle = "#F5C518";
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 3.5 : 8;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      ctx.lineTo(8 + Math.cos(angle) * r, -12 + Math.sin(angle) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

function drawFace(ctx, face) {
  ctx.lineWidth = 2.5;
  if (face === 1) {                                    // sunglasses
    ctx.fillStyle = INK;
    ellipse(ctx, 9, -50, 6.5, 5);
    ctx.fill();
    ellipse(ctx, 19, -50, 6.5, 5);
    ctx.fill();
    ctx.fillStyle = "#fff";
    circle(ctx, 7, -52, 1.6);
    ctx.fill();
    circle(ctx, 17, -52, 1.6);
    ctx.fill();
  } else if (face === 3) {                             // visor
    ctx.fillStyle = "#6FE3F2";
    ctx.beginPath();
    ctx.roundRect(1, -56, 26, 10, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillRect(6, -54, 7, 2);
  } else {
    const big = face === 2;                            // classic or big sparkly eyes
    ctx.fillStyle = "#fff";
    for (const ex of [9, 18]) {
      circle(ctx, ex, -50, big ? 6.5 : 4.5);
      ctx.fill();
      if (big) ctx.stroke();
    }
    ctx.fillStyle = INK;
    for (const ex of [10.5, 19.5]) {
      circle(ctx, ex, -50, big ? 3.6 : 2);
      ctx.fill();
    }
    if (big) {
      ctx.fillStyle = "#fff";
      circle(ctx, 9.5, -52, 1.3);
      ctx.fill();
      circle(ctx, 18.5, -52, 1.3);
      ctx.fill();
    }
  }
}

function drawHat(ctx, hat, band, body) {
  ctx.lineWidth = 3;
  if (hat === 1) {                                     // cap in the team color
    ctx.fillStyle = band;
    ctx.beginPath();
    ctx.arc(4, -53, 17, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(10, -57, 20, 5);
  } else if (hat === 2) {                              // crown
    ctx.fillStyle = "#F5C518";
    path(ctx, [[-8, -62], [-8, -80], [-1, -72], [4, -84], [9, -72], [16, -80], [16, -62]]);
    ctx.fill();
    ctx.stroke();
  } else if (hat === 3) {                              // horns
    ctx.fillStyle = "#F2F5F0";
    for (const [bx, tx] of [[-6, -12], [14, 20]]) {
      path(ctx, [[bx, -62], [tx, -82], [bx + 8, -64]]);
      ctx.fill();
      ctx.stroke();
    }
  } else if (hat === 4) {                              // antenna
    line(ctx, 4, -66, 4, -82);
    ctx.fillStyle = "#D6452D";
    circle(ctx, 4, -85, 4.5);
    ctx.fill();
    ctx.stroke();
  } else if (hat === 5) {                              // wizard hat
    ctx.fillStyle = "#5B3FA0";
    path(ctx, [[-10, -63], [6, -104], [18, -63]]);
    ctx.fill();
    ctx.stroke();
    ellipse(ctx, 4, -63, 23, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#F5C518";
    circle(ctx, 6, -80, 3);
    ctx.fill();
  } else if (hat === 6) {                              // pirate hat
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(-18, -60);
    ctx.quadraticCurveTo(4, -92, 26, -60);
    ctx.quadraticCurveTo(4, -68, -18, -60);
    ctx.fill();
    ctx.fillStyle = "#F2F5F0";
    circle(ctx, 4, -70, 3);
    ctx.fill();
  } else if (hat === 7) {                              // headphones
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(4, -50, 19, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.fillStyle = band;
    for (const hx of [-14, 22]) {
      ellipse(ctx, hx, -48, 5.5, 9);
      ctx.fill();
      ctx.stroke();
    }
  } else if (hat === 8) {                              // cat ears
    for (const [a, b, c] of [[[-8, -60], [-6, -80], [4, -65]], [[10, -65], [16, -80], [20, -60]]]) {
      ctx.fillStyle = body;
      path(ctx, [a, b, c]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#F7A8C4";
      path(ctx, [[a[0] + 3, a[1] - 3], [b[0], b[1] + 6], [c[0] - 3, c[1] - 1]]);
      ctx.fill();
    }
  }
}

// Dark rain cloud shown above players who make many typos.
export function drawCloud(ctx, x, y, alpha, seconds) {
  if (alpha < 0.05) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#59636B";
  for (const [dx, dy, r] of [[-16, 0, 12], [0, -6, 15], [16, 0, 12], [0, 4, 12]]) {
    circle(ctx, x + dx, y + dy, r);
    ctx.fill();
  }
  ctx.strokeStyle = "#8FB8E8";
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const fall = (seconds * 60 + i * 17) % 30;
    line(ctx, x - 12 + i * 12, y + 14 + fall, x - 14 + i * 12, y + 20 + fall);
  }
  ctx.restore();
}

export function drawStar(ctx, x, y, size = 13, rotation = 0) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? size * 0.46 : size;
    const angle = rotation - Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  ctx.closePath();
}
