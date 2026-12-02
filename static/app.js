// UI logic: reacts to server messages and sends the player's actions.
import { Arena } from "./arena.js";
import { AVATAR_PARTS, DEFAULT_AVATAR, drawCharacter, drawPortrait, normalizeAvatar, randomAvatar } from "./character.js";
import { Effects, comboTierFor } from "./fx.js";
import { settings, saveSettings } from "./settings.js";
import { Socket } from "./socket.js";
import { sound } from "./sound.js";

const $ = (id) => document.getElementById(id);
const arena = new Arena($("arena"));
const hero = new Arena($("hero-arena"));
const effects = new Effects($("fx-canvas"), $("fx-layer"), $("edge-glow"));
const isTouchDevice = window.matchMedia("(pointer: coarse)").matches;   // phones and tablets: the keyboard needs a tap to open
const state = {
  socket: null, me: null, name: "", avatar: { ...DEFAULT_AVATAR }, ratings: {},
  players: [], words: [], wordEls: [], index: 0, matchSize: 1, ranked: false, mode: "", watching: false, letters: [],
  roomCode: "", combo: 0, best: 0, tournament: null, screen: "auth", spectators: 0,
  pendingWatch: false, wasWatching: false, followingAuto: false,
  autoFollow: localStorage.getItem("autoFollow") !== "0",
  typed: { start: 0, chars: 0, keys: 0, errors: 0 },
  skippedWords: new Set(),   // indexes of words skipped with space; the latest one can be reopened with backspace
  training: null, trainingOptions: { level: "normal", duration: 60 },
};
let lastTick = 0;           // last whole second shown on the timer
let followTimer = null;     // jumps to the next live match after a spectated match ends
let exitTimer = null;       // returns a spectator to the bracket after the last match

const selectedSize = () => Number(document.querySelector("input[name=size]:checked").value);
const selectedLanguage = () => document.querySelector("input[name=language]:checked").value;
const languageName = (code) => (code === "id" ? "Bahasa Indonesia" : "English");

function show(screen) {
  state.screen = screen;
  clearBusy();
  clearTimeout(followTimer);
  clearTimeout(exitTimer);
  for (const id of ["auth", "home", "room", "tournament", "game"]) $(id).hidden = id !== screen;
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("visible"), 3500);
}

// Buttons show a spinner while they wait for the server. It is cleared when the screen changes or an error arrives.
const setBusy = (button) => button.classList.add("loading");
function clearBusy() {
  document.querySelectorAll("button.loading").forEach((button) => button.classList.remove("loading"));
}

function restart(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

function flashBanner(text) {
  $("banner").textContent = text;
  restart($("banner"), "zoom-fade");
}

// ---- Portraits: small round faces, drawn once per look and cached -------------------------------

const portraits = new Map();
function portrait(avatar, team = "A", size = 40) {
  const a = normalizeAvatar(avatar ?? {});
  const key = `${JSON.stringify(a)}${team}${size}`;
  if (!portraits.has(key)) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size * 2;
    drawPortrait(canvas.getContext("2d"), a, size * 2, team);
    portraits.set(key, canvas.toDataURL());
  }
  const img = new Image();
  img.src = portraits.get(key);
  img.alt = "";
  img.width = img.height = size;
  return img;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---- Server messages: one handler per message type -----------------------------------------------

const handlers = {
  welcome(msg) {
    retries = 0;
    $("reconnecting").hidden = true;
    state.me = msg.id;
    state.name = msg.name;
    state.avatar = normalizeAvatar(msg.avatar);
    state.ratings = msg.ratings;
    $("me-name").textContent = msg.name;
    refreshAvatar();
    showRank();
    loadLeaderboard();
    // A player who comes back to a running match, room or tournament gets that state resent by the server.
    // Otherwise start from the lobby.
    if (!msg.resumed) {
      state.tournament = null;
      state.watching = false;
    }
    if (!msg.resumed || state.screen === "auth") show("home");
  },

  avatar_saved() {
    toast("Look saved");
  },

  queued(msg) {
    clearBusy();
    $("queue-status").classList.add("searching");
    $("queue-status").textContent = `Searching for players: ${msg.waiting} of ${msg.needed}`;
    $("cancel-queue").hidden = false;
    $("find-match").disabled = true;
  },

  room_state(msg) {
    show("room");
    state.roomCode = msg.code;
    $("room-code").replaceChildren(...codeTiles(msg.code));
    $("room-format").textContent = `${msg.size}v${msg.size}`;
    $("room-language").textContent = languageName(msg.language);
    for (const team of ["A", "B"]) {
      $(`team-${team}`).replaceChildren(...msg.players.filter((p) => p.team === team).map((p) => {
        const item = el("li");
        item.append(portrait(p.avatar, team, 32), el("span", "", p.id === msg.host ? `${p.name} (host)` : p.name));
        return item;
      }));
    }
    const waiting = msg.players.filter((p) => !p.team).map((p) => p.name);
    $("unassigned").textContent = waiting.length ? `Choosing a team: ${waiting.join(", ")}` : "";
    const full = ["A", "B"].every((t) => msg.players.filter((p) => p.team === t).length === msg.size);
    $("start-room").hidden = msg.host !== state.me;
    $("start-room").disabled = !full;
  },

  countdown(msg) {
    sound.beep();
    resetQueueUi();
    show("game");
    arena.reset([], state.me);
    $("game").classList.toggle("watching", state.watching);
    $("wall").replaceChildren();
    $("wall-wrap").classList.remove("over", "active", "can-fix");
    $("overlay").classList.remove("results");
    prepareTypingInput();
    $("timer").textContent = "";
    $("timer").classList.remove("urgent");
    $("overlay-title").textContent = msg.seconds;
    $("overlay-title").parentElement.className = "result-card";
    restart($("overlay-title"), "count-pop");
    $("overlay-text").textContent = state.watching ? "The match is about to start" : "Get ready";
    for (const id of ["overlay-rank", "overlay-mvp", "overlay-follow"]) $(id).textContent = "";
    for (const id of ["back-to-lobby", "overlay-spectate", "overlay-again"]) $(id).hidden = true;
    $("overlay").hidden = false;
    state.spectators = 0;
    renderHud();
  },

  match_start(msg) {
    const resuming = msg.resume_index !== undefined;
    state.pendingWatch = false;
    state.followingAuto = false;
    state.watching = !msg.players.some((p) => p.id === state.me);   // not in the match: spectating
    Object.assign(state, { players: msg.players, words: msg.words, index: msg.resume_index ?? 0, matchSize: msg.size,
                           ranked: msg.ranked, mode: msg.mode, combo: 0, best: 0, duration: msg.duration,
                           training: msg.training ?? null, skippedWords: new Set() });
    // On a phone the arena is cropped to the middle so the players stay big; big teams need the whole width.
    document.documentElement.style.setProperty("--arena-height", msg.size <= 2 ? "230px" : msg.size === 3 ? "170px" : "auto");
    state.typed = { start: performance.now(), chars: 0, keys: 0, errors: 0 };
    state.avgLength = msg.words.reduce((sum, w) => sum + w.length, 0) / Math.max(1, msg.words.length);
    show("game");
    $("game").classList.toggle("watching", state.watching);
    $("wall-wrap").classList.remove("over");
    $("timer").classList.remove("urgent");
    arena.reset(msg.players, state.watching ? null : state.me);
    $("overlay").hidden = true;
    renderHud();
    renderWatchPlayers({ words_done: {}, mistakes: {}, time_left: msg.duration });
    renderStats();
    renderStreak(false);
    if (!state.watching) {
      buildWall();
      prepareTypingInput();
    }
    $("chat-log").replaceChildren();
    updateChatVisibility();
    if (!resuming) {
      sound.beep(true);
      flashBanner("GO!");
    }
  },

  chat(msg) {
    if (!settings.chat || state.screen !== "game") return;
    addChatLine(msg);
    arena.say(msg.from, msg.text);
    if (msg.from !== state.me) sound.chat();
  },

  tick(msg) {
    if (state.screen !== "game") return;               // e.g. the player already quit this match
    arena.update(msg);
    const seconds = Math.ceil(msg.time_left);
    $("timer").textContent = seconds;
    $("timer").classList.toggle("urgent", seconds <= 10);       // last 10 seconds: red, pulsing, ticking
    if (seconds <= 10 && seconds !== lastTick) sound.tick();
    lastTick = seconds;
    if (state.watching) renderWatchPlayers(msg);
    else renderStats();
  },

  spectators(msg) {
    state.spectators = msg.count;
    renderHud();
  },

  match_end(msg) {
    if (state.screen !== "game") return;
    const myTeam = state.players.find((p) => p.id === state.me)?.team;
    const draw = msg.winner === "draw";
    const iWon = !state.watching && msg.winner === myTeam;
    const inTournament = state.mode === "tournament";
    arena.mvp = msg.mvp;
    arena.finish(msg.winner);
    $("typing").disabled = true;
    $("wall-wrap").classList.remove("active");
    $("wall-wrap").classList.add("over");
    $("overlay").classList.add("results");
    effects.setStorm(0);
    const inTraining = state.mode === "training";
    const soloTraining = inTraining && state.training?.level === "solo";
    const winners = state.players.filter((p) => p.team === msg.winner).map((p) => p.name).join(" & ");
    if (soloTraining) sound.win();
    else if (!state.watching && !draw) (iWon ? sound.win : sound.lose).call(sound);
    const knockedOut = inTournament && !state.watching && !draw && !iWon;

    $("overlay-title").textContent = soloTraining ? "Time's up" : draw ? "Draw" : state.watching ? `${winners} won` : knockedOut ? "You're out" : iWon ? "You win" : "You lose";
    $("overlay-title").parentElement.className = `result-card ${state.watching || draw || soloTraining ? "" : iWon ? "win" : "lose"}`;
    restart($("overlay-title").parentElement, "result-card");
    $("overlay-text").textContent = soloTraining
      ? `${$("stat-wpm").textContent} wpm · ${$("stat-acc").textContent}% accuracy · best streak ${state.best}`
      : draw ? (inTournament ? "Draw: the match will be replayed." : "Both teams pulled equally.")
      : msg.reason === "rope" ? "The rope crossed the win line." : "Time ran out. The team ahead wins.";

    const mine = msg.ratings?.[state.me];
    if (mine) {
      state.ratings[state.matchSize] = { points: mine.points, wins: mine.wins, losses: mine.losses, tier: mine.tier };
      $("overlay-rank").textContent = `${mine.delta >= 0 ? "+" : ""}${mine.delta} points · ${mine.tier} ${mine.points}`;
    } else if (inTraining) {
      $("overlay-rank").textContent = "Training: no rating change";
    } else if (!state.ranked && !state.watching) {
      $("overlay-rank").textContent = inTournament ? (iWon ? "You move on to the next round." : "") : "Private room: no rating change";
    } else {
      $("overlay-rank").textContent = "";
    }
    const mvp = state.players.find((p) => p.id === msg.mvp);
    $("overlay-mvp").textContent = mvp ? `MVP: ${mvp.name}` : "";

    $("back-to-lobby").textContent = inTournament ? "Back to bracket" : "Back to lobby";
    $("back-to-lobby").hidden = false;
    $("overlay-again").hidden = !inTraining;
    $("overlay-spectate").hidden = !knockedOut;                   // knocked out: offer to watch the rest of the bracket
    $("overlay-follow").textContent = knockedOut ? "Watch the rest of the tournament live." : "";
    if (state.watching && inTournament && state.autoFollow) {
      $("overlay-follow").textContent = "Auto-follow is on: jumping to the next live match…";
      followTimer = setTimeout(followNext, 3200);
    }
    $("overlay").hidden = false;
  },

  tournament_state(msg) {
    state.tournament = msg;
    renderTournament(msg);
    if (msg.phase === "finished" && msg.champion === state.me) sound.win();
    if (state.screen !== "game") show("tournament");   // never pull someone out of a running match
    else if (msg.phase === "finished" && state.watching) {
      clearTimeout(followTimer);                         // nothing left to follow: leave after the result has been seen
      exitTimer = setTimeout(() => leaveSpectating(), 4500);
    }
  },

  error(msg) {
    clearBusy();
    if (state.pendingWatch) {                            // a watch request failed: stay where we were
      state.pendingWatch = false;
      state.watching = state.wasWatching;
    }
    if (state.followingAuto && state.screen === "game") { // auto-follow found no other live match
      state.followingAuto = false;
      leaveSpectating();
    }
    toast(msg.message);
  },
};

let retries = 0;
const RETRY_LIMIT = 8;

function connect(token) {
  state.socket = new Socket(token, (msg) => handlers[msg.type]?.(msg), (event) => onClose(event, token));
}

function backToAuth(message) {
  $("reconnecting").hidden = true;
  state.me = null;
  show("auth");
  $("auth-error").textContent = message;
}

// If a working connection drops, keep trying to get back in (the server holds the player's place for a while).
function onClose(event, token) {
  if (event.code === 4401) {
    localStorage.removeItem("token");
    backToAuth("");
  } else if (event.code === 4409) {
    backToAuth("You signed in from another tab or device, so this one was disconnected.");
  } else if (state.me && retries < RETRY_LIMIT) {
    retries += 1;
    $("reconnect-text").textContent = `Connection lost. Reconnecting (attempt ${retries} of ${RETRY_LIMIT})…`;
    $("reconnecting").hidden = false;
    setTimeout(() => connect(token), Math.min(1000 * 2 ** (retries - 1), 8000));
  } else {
    backToAuth(state.me ? "Could not reconnect. Please log in again." : "Could not reach the server.");
  }
}

// ---- Account ---------------------------------------------------------------------------------------

async function authenticate(path, button) {
  $("auth-error").textContent = "";
  setBusy(button);
  try {
    const response = await fetch(`/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: $("auth-name").value.trim(), password: $("auth-pass").value }),
    });
    const data = await response.json();
    if (!response.ok) {
      $("auth-error").textContent = typeof data.detail === "string" ? data.detail : "Invalid input";
      return;
    }
    localStorage.setItem("token", data.token);
    connect(data.token);
  } catch {
    $("auth-error").textContent = "Could not reach the server.";
  } finally {
    button.classList.remove("loading");
  }
}

$("auth-form").addEventListener("submit", (event) => {
  event.preventDefault();
  authenticate("login", event.submitter ?? event.target.querySelector("button[type=submit]"));
});
$("register-btn").addEventListener("click", () => {
  if ($("auth-form").reportValidity()) authenticate("register", $("register-btn"));
});
$("logout").addEventListener("click", () => {
  localStorage.removeItem("token");
  state.socket.close();
  state.me = null;
  show("auth");
});

// The log-in screen shows a looping demo match.
hero.demo([
  { id: "h1", name: "Rani", team: "A", avatar: { skin: 2, hair: 6, hair_color: 0, face: 0, hat: 6, jersey: 0, accessory: 0, effect: 0 } },
  { id: "h2", name: "Dimas", team: "A", avatar: { skin: 3, hair: 0, hair_color: 1, face: 2, hat: 2, jersey: 2, accessory: 1, effect: 1 } },
  { id: "h3", name: "Sekar", team: "B", avatar: { skin: 1, hair: 5, hair_color: 5, face: 1, hat: 0, jersey: 4, accessory: 0, effect: 4 } },
  { id: "h4", name: "Bayu", team: "B", avatar: { skin: 4, hair: 3, hair_color: 0, face: 3, hat: 1, jersey: 5, accessory: 3, effect: 3 } },
]);

// ---- Lobby: rank, character, leaderboard ----------------------------------------------------------------

function showRank() {
  const size = selectedSize();
  const rating = state.ratings[size];
  $("me-rank").textContent = rating ? `${size}v${size} · ${rating.tier} · ${rating.points} pts · ${rating.wins}W ${rating.losses}L` : "";
}

async function loadLeaderboard() {
  try {
    const rows = await (await fetch(`/api/leaderboard?size=${$("lb-size").value}`)).json();
    $("lb-empty").hidden = rows.length > 0;
    $("lb-body").replaceChildren(...rows.map((row, i) => {
      const tr = document.createElement("tr");
      if (row.username === state.name) tr.className = "mine";
      for (const text of [i + 1, row.username, row.tier, row.points, `${row.wins} / ${row.losses}`]) tr.append(el("td", "", text));
      return tr;
    }));
  } catch {
    toast("Could not load the leaderboard");
  }
}

$("lb-size").addEventListener("change", loadLeaderboard);
$("size-picker").addEventListener("change", () => {
  $("lb-size").value = selectedSize();
  showRank();
  loadLeaderboard();
});

// The character maker: swatches for colors, a stepper for everything else.
const makerControls = {};
function buildMaker() {
  $("maker-rows").replaceChildren(...AVATAR_PARTS.map((part) => {
    const row = el("div", "maker-row");
    row.append(el("span", "", part.label));
    if (part.colors) {
      const swatches = el("div", "swatches");
      makerControls[part.key] = part.colors.map((color, index) => {
        const button = el("button", "swatch");
        button.style.background = color;
        button.setAttribute("aria-label", `${part.label} ${index + 1}`);
        button.addEventListener("click", () => setPart(part.key, index));
        swatches.append(button);
        return button;
      });
      row.append(swatches);
    } else {
      const stepper = el("div", "stepper");
      const prev = el("button", "", "‹");
      const next = el("button", "", "›");
      const label = el("output");
      prev.setAttribute("aria-label", `Previous ${part.label}`);
      next.setAttribute("aria-label", `Next ${part.label}`);
      prev.addEventListener("click", () => setPart(part.key, (state.avatar[part.key] + part.names.length - 1) % part.names.length));
      next.addEventListener("click", () => setPart(part.key, (state.avatar[part.key] + 1) % part.names.length));
      stepper.append(prev, label, next);
      makerControls[part.key] = label;
      row.append(stepper);
    }
    return row;
  }));
}

function setPart(key, value) {
  state.avatar[key] = value;
  state.pulse = performance.now();                        // the preview character gives a little tug
  refreshAvatar();
}

function refreshAvatar() {
  for (const part of AVATAR_PARTS) {
    const control = makerControls[part.key];
    if (part.colors) control.forEach((button, i) => button.setAttribute("aria-pressed", i === state.avatar[part.key]));
    else control.textContent = part.names[state.avatar[part.key]];
  }
  const small = $("me-preview").getContext("2d");
  drawPortrait(small, state.avatar, 88, "A");
}

// The preview character idles on a rope and tugs when you change something.
function previewLoop(time) {
  if ($("home").hidden === false) {
    const canvas = $("avatar-preview");
    const ctx = canvas.getContext("2d");
    const seconds = time / 1000;
    const since = (performance.now() - (state.pulse ?? -1e9)) / 1000;
    const pull = Math.max(0, 1 - since * 3);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const ropeY = 150;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#4B3318"; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(0, ropeY + 4); ctx.lineTo(canvas.width, ropeY + 4); ctx.stroke();
    ctx.strokeStyle = "#C99B52"; ctx.lineWidth = 7.4;
    ctx.beginPath(); ctx.moveTo(0, ropeY + 4); ctx.lineTo(canvas.width, ropeY + 4); ctx.stroke();
    drawCharacter(ctx, { x: 118, y: 244, ropeY, face: 1, scale: 1.45, avatar: state.avatar, team: "A", time: seconds,
                         lean: 0.5 + pull * 0.25, pull, mood: pull > 0.3 ? "strain" : "ok" });
  }
  requestAnimationFrame(previewLoop);
}

$("randomize").addEventListener("click", () => {
  Object.assign(state.avatar, randomAvatar(), { effect: state.avatar.effect });
  state.pulse = performance.now();
  refreshAvatar();
});
$("save-avatar").addEventListener("click", () => state.socket.send("avatar", state.avatar));

const speaker = (on) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/>${on ? '<path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`;
function updateSoundButton() {
  $("sound-toggle").innerHTML = speaker(!sound.muted);
  $("sound-toggle").setAttribute("aria-pressed", !sound.muted);
}
$("sound-toggle").addEventListener("click", () => {
  sound.setMuted(!sound.muted);
  updateSoundButton();
});
updateSoundButton();
buildMaker();
refreshAvatar();
requestAnimationFrame(previewLoop);

// ---- Lobby: finding a match ------------------------------------------------------------------------------

function resetQueueUi() {
  $("queue-status").textContent = "";
  $("queue-status").classList.remove("searching");
  $("cancel-queue").hidden = true;
  $("find-match").disabled = false;
}

$("find-match").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("queue", { size: selectedSize(), language: selectedLanguage() });
});
$("cancel-queue").addEventListener("click", () => {
  state.socket.send("cancel_queue");
  resetQueueUi();
});
$("create-room").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("create_room", { size: selectedSize(), language: selectedLanguage() });
});
$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  setBusy($("join-form").querySelector("button"));
  state.socket.send("join_room", { code: $("join-code").value.trim().toUpperCase() });
});

// ---- Private room ----------------------------------------------------------------------------------------

$("join-team-A").addEventListener("click", () => state.socket.send("choose_team", { team: "A" }));
$("join-team-B").addEventListener("click", () => state.socket.send("choose_team", { team: "B" }));
$("start-room").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("start");
});
$("leave-room").addEventListener("click", () => {
  state.socket.send("leave");
  show("home");
});
async function copyCode() {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    toast("Code copied");
  } catch {
    toast("Could not copy. Select the code manually.");
  }
}
$("copy-code").addEventListener("click", copyCode);
$("t-copy").addEventListener("click", copyCode);

$("back-to-lobby").addEventListener("click", () => {
  if (state.watching) state.socket.send("unwatch");
  state.watching = false;
  if (state.mode === "tournament" && state.tournament) {
    show("tournament");
    return;
  }
  showRank();
  loadLeaderboard();
  show("home");
});

// ---- Typing ----------------------------------------------------------------------------------------------

// All words are shown at once as a wall of text. The player types directly into it:
// a hidden input captures the keys and the current word reacts letter by letter.
function buildWall() {
  state.wordEls = state.words.map((word, i) => {
    const node = el("span", i < state.index ? "w done" : "w", word);   // after a reconnect the earlier words are already done
    return node;
  });
  $("wall").replaceChildren(...state.wordEls.flatMap((node) => [node, document.createTextNode(" ")]));
  $("wall").scrollTop = 0;
  buildCurrent();
}

// Make the current word ready to be typed: one span per letter so each letter can animate on its own.
function buildCurrent() {
  const word = state.words[state.index];
  const node = state.wordEls[state.index];
  if (!node) return;
  node.className = "w current";
  state.letters = [...word].map((letter) => el("span", "", letter));
  node.replaceChildren(...state.letters);
  $("wall").scrollTop = node.offsetTop - parseFloat(getComputedStyle($("wall")).lineHeight) - 4;   // keep it on line 2
  paintCurrent("", false);
}

// Colors the letters of the current word. The newest correct letter gets a small "pop".
function paintCurrent(typed, grew) {
  const word = state.words[state.index];
  const node = state.wordEls[state.index];
  if (!node) return;
  while (state.letters.length > Math.max(word.length, typed.length)) state.letters.pop().remove();
  while (state.letters.length < typed.length) {            // extra letters typed after the word are shown in red
    const span = document.createElement("span");
    node.append(span);
    state.letters.push(span);
  }
  state.letters.forEach((span, i) => {
    if (i >= word.length) {
      span.textContent = typed[i];
      span.className = "bad extra";
    } else if (i < typed.length) {
      const fresh = grew && i === typed.length - 1;
      span.className = (typed[i] === word[i] ? "ok" : "bad") + (fresh ? " fresh" : "");
    } else {
      span.className = i === typed.length ? "next" : "";   // "next" marks where you are
    }
  });
  node.classList.toggle("ready", typed === word);          // the whole word is right: press space
}

function finishWord(index, correct) {
  const node = state.wordEls[index];
  node.className = correct ? "w done good" : "w done skipped";
  node.textContent = state.words[index];
}

function renderStreak(pop = true) {
  $("combo").textContent = state.combo;
  $("stat-best").textContent = state.best;
  $("streak-stat").classList.toggle("hot", state.combo >= 5);
  $("streak-stat").dataset.tier = comboTierFor(state.combo)?.number ?? 0;     // bigger streaks get a hotter color
  if (pop) restart($("streak-stat"), "pop");
}

function renderStats() {
  const minutes = Math.max((performance.now() - state.typed.start) / 60000, 1 / 60);
  const { chars, keys, errors } = state.typed;
  $("stat-wpm").textContent = Math.round(chars / 5 / minutes);
  $("stat-acc").textContent = keys ? Math.max(0, Math.round((100 * (keys - errors)) / keys)) : 100;
}

function loseCombo() {
  if (state.combo >= 5) {                               // a long streak just ended
    sound.comboBreak();
    effects.comboBroken(wallRect());
  }
  state.combo = 0;
  renderStreak(false);
}

const wallRect = () => $("wall-wrap").getBoundingClientRect();

// The input is invisible and lies over the text, so a tap or click on the text lands on it (a phone only opens its
// keyboard for a tap on the input itself). Its value is everything typed in the match, words separated by spaces:
//     "apple rivr sto"   ->  two words confirmed, the player is typing the third.
// The current word is the part after the last space. Because nothing is erased between words, backspace behaves
// the way the keyboard already does: deleting the space brings the previous word back, letters and all.
// This is also what phone keyboards (autocorrect, glide typing) cope with best.
let previousValue = "";    // the input's value after the last keystroke
let previousTyped = "";    // the current word's letters after the last keystroke
let confirmedSpaces = 0;   // spaces already handled, so each space confirms exactly one word

function focusTyping() {
  $("typing").focus({ preventScroll: true });
}

// Gets the input ready for a match. A phone only opens its keyboard after a tap, so there the player is asked to tap.
function prepareTypingInput() {
  $("typing").disabled = state.watching;
  if (state.watching) return;
  $("typing").value = "";
  previousValue = previousTyped = "";
  confirmedSpaces = 0;
  $("wall-wrap").classList.add("active");
  // The prompt belongs to "the input is not focused". The player may already have tapped during the countdown,
  // and then no new focus event comes, so look at the real state instead of assuming.
  if (!isTouchDevice) focusTyping();
  $("wall-wrap").classList.toggle("unfocused", document.activeElement !== $("typing"));
}

$("typing").addEventListener("focus", () => {
  $("wall-wrap").classList.remove("unfocused");
  keepTextInView();
});
$("typing").addEventListener("blur", () => $("wall-wrap").classList.add("unfocused"));
$("typing").addEventListener("paste", (event) => event.preventDefault());
$("typing").addEventListener("drop", (event) => event.preventDefault());
$("typing").addEventListener("keydown", (event) => {
  // The caret always stays at the end, and Enter and Tab must not move the focus or change anything.
  if (["Enter", "Tab", "ArrowLeft", "ArrowUp", "Home", "PageUp"].includes(event.key)) event.preventDefault();
  if (event.key === "Enter" && !$("chat").hidden) $("chat-input").focus({ preventScroll: true });      // Enter opens the chat, like in most games
});
$("typing").addEventListener("select", () => moveCaretToEnd());
$("typing").addEventListener("click", () => moveCaretToEnd());

function moveCaretToEnd() {
  const input = $("typing");
  input.setSelectionRange(input.value.length, input.value.length);
}

// When the phone keyboard opens it covers half the screen: scroll so the text stays visible above it.
function keepTextInView() {
  if (!isTouchDevice) return;
  setTimeout(() => $("wall-wrap").scrollIntoView({ block: "center", behavior: "smooth" }), 250);
}
window.visualViewport?.addEventListener("resize", () => {
  if (document.activeElement === $("typing")) keepTextInView();
});

function currentLetterRect(typedLength) {
  const letter = state.letters[Math.max(0, Math.min(typedLength, state.letters.length) - 1)];
  return (letter ?? state.wordEls[state.index])?.getBoundingClientRect();
}

function reportTypo() {
  loseCombo();
  state.typed.errors += 1;
  state.socket.send("typo");
  arena.react(state.me, "stumble");                       // slips on a banana peel, and the sky gets darker
  const trouble = arena.troubleOf(state.me);
  sound.typo(trouble);
  effects.typoFlash(trouble, wallRect());
  effects.setStorm(trouble);
  restart($("wall-wrap"), "hit");
}

function shakeCamera(strength) {
  if (settings.shake) arena.kick(strength);
}

// Lightning in my own sky: thunder, a flash over the whole screen, and the arena shakes.
arena.onThunder = (id) => {
  if (id !== state.me) return;
  sound.thunder();
  effects.lightning();
};

$("typing").addEventListener("input", (event) => {
  if (state.watching || state.words[state.index] === undefined) return;
  const input = event.target;
  // One space between words, never at the very start, and every kind of whitespace counts as a space.
  const value = input.value.replace(/\s/g, " ").replace(/ {2,}/g, " ").replace(/^ /, "");
  if (value !== input.value) input.value = value;

  const tokens = value.split(" ");
  const spaces = tokens.length - 1;
  if (spaces > confirmedSpaces) {
    while (confirmedSpaces < spaces && state.words[state.index] !== undefined) {
      confirmWord(tokens[confirmedSpaces], state.words[state.index]);
      confirmedSpaces += 1;
    }
    typeLetters(tokens[spaces] ?? "", state.words[state.index]);
  } else if (spaces < confirmedSpaces) {                // a space was deleted: the player wants the previous word back
    if (spaces === confirmedSpaces - 1 && canGoBack()) {
      goBackOneWord();
      confirmedSpaces -= 1;
      typeLetters(tokens[spaces], state.words[state.index], { restoring: true });
    } else {
      input.value = previousValue;                      // that word already scored, so the space stays
      moveCaretToEnd();
      return;
    }
  } else {
    typeLetters(tokens[spaces], state.words[state.index]);
  }
  previousValue = input.value;
});

function typeLetters(token, word, { restoring = false } = {}) {
  if (word === undefined) return;
  const typed = token.slice(0, word.length + 5);
  const grew = !restoring && typed.length > previousTyped.length;
  if (grew) {
    state.typed.keys += 1;
    if (word.startsWith(previousTyped) && !word.startsWith(typed)) reportTypo();   // the first wrong letter
    else sound.key(typed.length - 1);
  }
  previousTyped = typed;
  paintCurrent(typed, grew);
  if (grew && word.startsWith(typed)) effects.keySpark(currentLetterRect(typed.length));
}

// Space confirms the word. A right word scores. A wrong or unfinished word is skipped without points,
// but it stays fixable: backspace on the space brings it back (see goBackOneWord).
function confirmWord(typed, word) {
  const finished = state.index;
  const wordRect = state.wordEls[finished].getBoundingClientRect();     // measured before the word's letters are replaced
  if (typed === word) {
    state.socket.send("word", { text: typed });          // the server checks it again
    state.combo += 1;
    state.best = Math.max(state.best, state.combo);
    state.typed.chars += word.length + 1;
    sound.word(state.combo);
    effects.wordCompleted(wordRect, word, state.combo);
    const milestone = state.combo % 5 === 0;
    if (milestone) {
      sound.combo(state.combo / 5);
      effects.comboMilestone(state.combo, wallRect());
    }
    arena.react(state.me, "pull", milestone ? `x${state.combo}` : `+${word.length}`);
    effects.setStorm(arena.troubleOf(state.me));
    shakeCamera(milestone ? 2 : 1);
    renderStreak();
    finishWord(finished, true);
  } else {
    if (word.startsWith(typed)) reportTypo();            // space pressed before the word was finished
    else {
      loseCombo();
      restart($("wall-wrap"), "hit");
    }
    state.socket.send("skip");
    state.skippedWords.add(finished);
    finishWord(finished, false);
  }
  renderStats();
  state.index += 1;
  previousTyped = "";
  buildCurrent();
  refreshFixableMark();
}

// Only the word right before the current one can be reopened, and only if it was skipped.
// A word that scored stays scored, and the server enforces the same rule.
function canGoBack() {
  return state.index > 0 && state.skippedWords.has(state.index - 1);
}

function goBackOneWord() {
  const leaving = state.index;
  state.index -= 1;
  state.skippedWords.delete(state.index);
  state.socket.send("back");
  state.wordEls[leaving].className = "w";                // the word we leave is plain upcoming text again
  state.wordEls[leaving].textContent = state.words[leaving];
  buildCurrent();
  previousTyped = "";                                    // typeLetters paints the restored letters next
  refreshFixableMark();
  sound.back();
}

// The skipped word right behind the current one is orange and marked "fixable"; older skipped words stay plain red.
function refreshFixableMark() {
  state.wordEls.forEach((node, index) => node.classList.toggle("fixable", canGoBack() && index === state.index - 1));
  $("wall-wrap").classList.toggle("can-fix", canGoBack());
}

// Keep the cursor in the input so players never have to click it.
$("game").addEventListener("click", (event) => {
  if (!state.watching && !isTouchDevice && !event.target.closest("button, dialog, #chat")) focusTyping();
});

// ---- Match screen: chips and spectator panel ---------------------------------------------------------------

function renderHud() {
  const myTeam = state.players.find((p) => p.id === state.me)?.team;
  const chip = $("team-chip");
  chip.hidden = !myTeam;
  chip.className = `chip team-${(myTeam ?? "a").toLowerCase()}`;
  chip.textContent = myTeam === "A" ? "You are Red" : "You are Blue";
  $("mode-chip").textContent = state.mode === "tournament" ? "Tournament match" : state.mode === "training" ? trainingLabel()
    : state.ranked ? "Ranked" : state.mode ? "Private room" : "";
  $("leave-training").hidden = state.mode !== "training";
  $("mode-chip").hidden = !state.mode;
  $("spectators").hidden = state.spectators === 0;
  $("spectators").textContent = `${state.spectators} watching`;
}

function trainingLabel() {
  const bot = state.players.find((p) => p.id === "bot");
  return bot ? `Training · ${bot.name}` : "Training · practice alone";
}

function renderWatchPlayers(snapshot) {
  const elapsed = Math.max((state.duration ?? 60) - snapshot.time_left, 1);
  const rows = state.players.map((p) => {
    const words = snapshot.words_done?.[p.id] ?? 0;
    const typos = snapshot.mistakes?.[p.id] ?? 0;
    const wpm = Math.round((words * (state.avgLength ?? 5)) / 5 / (elapsed / 60));
    const row = el("div", `wp team-${p.team.toLowerCase()}`);
    row.append(portrait(p.avatar, p.team, 38), el("b", "", p.name), el("span", "", `${words} words · ${wpm} wpm · ${typos} typos`));
    return row;
  });
  $("watch-players").replaceChildren(...rows);
}

function leaveSpectating() {
  clearTimeout(followTimer);
  clearTimeout(exitTimer);
  state.socket.send("unwatch");
  state.watching = false;
  show(state.tournament ? "tournament" : "home");
}

function followNext() {
  state.followingAuto = true;
  requestWatch("watch_next");
}

// Ask to spectate. If the server refuses, the error handler puts the screen back the way it was.
function requestWatch(type, data = {}) {
  state.pendingWatch = true;
  state.wasWatching = state.watching;
  state.watching = true;
  state.socket.send(type, data);
}

$("auto-follow").checked = state.autoFollow;
$("auto-follow").addEventListener("change", (event) => {
  state.autoFollow = event.target.checked;
  localStorage.setItem("autoFollow", state.autoFollow ? "1" : "0");
  if (!state.autoFollow) clearTimeout(followTimer);
});
$("next-match").addEventListener("click", () => {
  clearTimeout(followTimer);
  requestWatch("watch_next");
});
$("stop-watching").addEventListener("click", leaveSpectating);
$("overlay-spectate").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  requestWatch("watch_next");
});

// ---- Match chat: taunts ----------------------------------------------------------------------------------------------

const CHAT_SEND_GAP_MS = 800;       // the server drops messages sent faster than this, so wait before sending
let lastChatSentAt = -Infinity;

// Only players of a match with at least two sides chat. Spectators and solo practice do not see the chat.
function updateChatVisibility() {
  $("chat").hidden = state.watching || state.players.length < 2 || !settings.chat;
}

function addChatLine({ from, name, team, text }) {
  const line = el("li", `chat-line team-${team}${from === state.me ? " mine" : ""}`);
  line.append(el("b", "", `${name}: `), el("span", "", text));       // textContent only, so chat can never inject HTML
  const log = $("chat-log");
  log.append(line);
  while (log.children.length > 40) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

function sendChat(text) {
  const message = text.trim();
  if (!message || performance.now() - lastChatSentAt < CHAT_SEND_GAP_MS) return false;
  lastChatSentAt = performance.now();
  state.socket.send("chat", { text: message });
  return true;
}

$("chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (sendChat($("chat-input").value)) $("chat-input").value = "";
  focusTyping();                                         // back to typing right away
});
$("chat-input").addEventListener("keydown", (event) => {
  if (event.key === "Escape") focusTyping();
});
for (const button of document.querySelectorAll("#chat [data-say]")) {
  button.addEventListener("mousedown", (event) => event.preventDefault());   // keep the focus on the typing input
  button.addEventListener("click", () => {
    sendChat(button.dataset.say);
    if (!isTouchDevice) focusTyping();
  });
}

// ---- Training: a match for one player ---------------------------------------------------------------------------

function startTraining() {
  state.socket.send("training", { language: selectedLanguage(), ...state.trainingOptions });
}

$("start-training").addEventListener("click", (event) => {
  state.trainingOptions = { level: $("training-level").value, duration: Number($("training-duration").value) };
  setBusy(event.currentTarget);
  startTraining();
});
$("overlay-again").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  startTraining();
});
$("leave-training").addEventListener("click", () => {
  state.socket.send("leave");
  effects.setStorm(0);
  state.watching = false;
  showRank();
  loadLeaderboard();
  show("home");
});

// ---- Settings: typing sound, volume and effects ------------------------------------------------------------------------

function buildSettings() {
  $("setting-key-sound").replaceChildren(...sound.packs.map((pack) => {
    const option = el("option", "", pack.label);
    option.value = pack.id;
    return option;
  }));
  $("setting-key-sound").value = settings.keySound;
  $("setting-volume").value = Math.round(settings.volume * 100);
  $("setting-effects").value = settings.effects;
  $("setting-shake").checked = settings.shake;
  $("setting-chat").checked = settings.chat;
}

$("setting-key-sound").addEventListener("change", (event) => {
  settings.keySound = event.target.value;
  saveSettings();
  sound.preview();
});
$("preview-sound").addEventListener("click", () => sound.preview());
$("setting-volume").addEventListener("input", (event) => {
  settings.volume = Number(event.target.value) / 100;
  saveSettings();
});
$("setting-volume").addEventListener("change", () => sound.preview());
$("setting-effects").addEventListener("change", (event) => {
  settings.effects = event.target.value;
  saveSettings();
  effects.comboMilestone(5, $("settings-dialog").getBoundingClientRect());   // show what the choice looks like
});
$("setting-shake").addEventListener("change", (event) => {
  settings.shake = event.target.checked;
  saveSettings();
});
$("setting-chat").addEventListener("change", (event) => {
  settings.chat = event.target.checked;
  saveSettings();
  updateChatVisibility();
});
for (const id of ["open-settings-home", "open-settings-game"]) $(id).addEventListener("click", () => $("settings-dialog").showModal());
$("settings-dialog").addEventListener("close", () => {
  if (state.screen === "game" && !state.watching && !$("typing").disabled && !isTouchDevice) focusTyping();
});
buildSettings();

// ---- Tournament ---------------------------------------------------------------------------------------------

function codeTiles(code) {
  return [...code].map((char) => el("span", "", char));
}

function roundName(round, total) {
  const left = total - round;
  return left === 1 ? "Final" : left === 2 ? "Semifinals" : left === 3 ? "Quarterfinals" : `Round of ${2 ** left}`;
}

function slotRow(id, slot, info, side) {
  const row = el("div", "slot");
  if (id) {
    const p = info.byId[id];
    row.append(portrait(p?.avatar, side, 24), el("span", "name", p?.name ?? "Player"));
    if (slot.winner) row.classList.add(slot.winner === id ? "won" : "lost");
    if (id === state.me) row.classList.add("you");
  } else if (slot?.status === "bye" || (slot && slot.b === null && side === "B")) {
    row.classList.add("bye");
    row.textContent = "Bye";
  } else {
    row.classList.add("tbd");
    row.textContent = "To be decided";
  }
  return row;
}

function matchCard(slot, info) {
  const card = el("div", "match");
  card.append(slotRow(slot?.a ?? null, slot, info, "A"), slotRow(slot?.b ?? null, slot, info, "B"));
  if (slot?.status === "playing") card.classList.add("live");
  if (slot && (slot.a === state.me || slot.b === state.me)) card.classList.add("mine");
  const mine = slot && (slot.a === state.me || slot.b === state.me);
  if (slot?.status === "playing" && !mine) {                       // other people's live matches can be watched
    card.classList.add("watchable");
    const watch = el("button", "watch-btn", slot.watching ? `Watch · ${slot.watching}` : "Watch");
    watch.addEventListener("click", () => {
      setBusy(watch);
      requestWatch("watch", { room: slot.room });
    });
    card.append(watch);
  }
  return card;
}

// The bracket is laid out with plain coordinates: one column per round, every match centered between the two
// matches that feed it, and the connecting lines drawn as one SVG behind the cards.
const BRACKET = { width: 214, gap: 46, row: 76, card: 65, head: 34 };

function renderBracket(msg) {
  const total = msg.total_rounds;
  const rows = 2 ** (total - 1);
  const info = { byId: Object.fromEntries(msg.players.map((p) => [p.id, p])) };
  const { width, gap, row, card, head } = BRACKET;
  const centerY = (round, i) => head + (i * 2 ** round + 2 ** round / 2) * row;
  const inner = el("div", "bracket-inner");
  inner.style.width = `${total * width + (total - 1) * gap}px`;
  inner.style.height = `${head + rows * row}px`;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "bracket-lines");
  svg.setAttribute("width", inner.style.width.replace("px", ""));
  svg.setAttribute("height", inner.style.height.replace("px", ""));
  inner.append(svg);

  for (let round = 0; round < total; round++) {
    const x = round * (width + gap);
    const heading = el("h3", "round-title", roundName(round, total));
    heading.style.left = `${x}px`;
    inner.append(heading);
    const count = rows / 2 ** round;
    for (let i = 0; i < count; i++) {
      const slot = msg.rounds[round]?.[i] ?? null;
      const node = matchCard(slot, info);
      node.style.left = `${x}px`;
      node.style.top = `${centerY(round, i) - card / 2}px`;
      inner.append(node);
      if (round < total - 1) {                         // line from this match to the one it feeds
        const y = centerY(round, i), parentY = centerY(round + 1, Math.floor(i / 2));
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${x + width} ${y} H${x + width + gap / 2} V${parentY} H${x + width + gap}`);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", slot?.winner ? "#6B5A46" : "#D2C29E");
        path.setAttribute("stroke-width", "2");
        svg.append(path);
      }
    }
  }
  $("bracket").replaceChildren(inner);
  $("bracket-meta").textContent = `${msg.players.length} players · ${2 ** total}-slot bracket`;
}

function renderLiveHub(msg, out, playing) {
  const live = msg.rounds.flat().filter((slot) => slot.status === "playing" && slot.a !== state.me && slot.b !== state.me);
  const byId = Object.fromEntries(msg.players.map((p) => [p.id, p]));
  $("live-hub").hidden = !(msg.phase === "running" && live.length && !playing);
  if ($("live-hub").hidden) return;
  $("hub-text").textContent = out ? "You're out of the bracket, but the tournament isn't over. Pick a match to watch live."
    : "Waiting for your next match? Watch the others play in the meantime.";
  $("live-list").replaceChildren(...live.map((slot) => {
    const card = el("div", "live-card");
    const vs = el("div", "vs");
    const side = (id, team) => {
      const box = el("div", "side");
      box.append(portrait(byId[id]?.avatar, team, 44), el("span", "", byId[id]?.name ?? ""));
      return box;
    };
    vs.append(side(slot.a, "A"), el("b", "", "VS"), side(slot.b, "B"));
    const foot = el("div", "foot");
    const info = el("div");
    info.append(el("span", "live-dot", "LIVE"), el("div", "eyes", slot.watching ? `${slot.watching} watching` : "No spectators yet"));
    const button = el("button", "primary small", "Watch");
    button.addEventListener("click", () => {
      setBusy(button);
      requestWatch("watch", { room: slot.room });
    });
    foot.append(info, button);
    card.append(vs, foot);
    return card;
  }));
}

function renderRoster(msg) {
  const items = msg.players.map((p) => {
    const item = el("div", "roster-item");
    item.append(portrait(p.avatar, "A", 36), el("span", "", p.name + (p.id === msg.host ? " (host)" : "")));
    return item;
  });
  const empty = Math.min(msg.capacity - msg.players.length, 40);
  for (let i = 0; i < empty; i++) items.push(el("div", "roster-item empty", "Open seat"));
  $("t-players").replaceChildren(...items);
  $("t-count").textContent = `${msg.players.length} / ${msg.capacity}`;
}

function myStatus(msg) {
  const mine = msg.rounds.flat().filter((slot) => slot.a === state.me || slot.b === state.me);
  const last = mine[mine.length - 1];
  return { out: msg.eliminated.includes(state.me), playing: last?.status === "playing", last };
}

function renderTournament(msg) {
  state.roomCode = msg.code;
  $("t-code").replaceChildren(...codeTiles(msg.code));
  $("t-info").textContent = `Single elimination · 1v1 · ${languageName(msg.language)} · unranked`;
  const waiting = msg.phase === "waiting";
  const { out, playing, last } = myStatus(msg);
  const banner = $("t-status");
  banner.className = "banner";
  const name = (id) => msg.players.find((p) => p.id === id)?.name ?? "";
  if (waiting) {
    banner.textContent = msg.players.length < msg.min_players
      ? `Waiting for players: ${msg.players.length} of ${msg.capacity} joined (at least ${msg.min_players} needed)`
      : `${msg.players.length} of ${msg.capacity} players joined. The host can start whenever everyone is in.`;
  } else if (msg.phase === "finished") {
    banner.textContent = msg.champion === state.me ? "You are the champion!" : `Champion: ${name(msg.champion)}`;
    banner.classList.add("champ");
  } else if (out) {
    banner.textContent = "You're out. Watch the live matches below, or follow the bracket.";
    banner.classList.add("out");
  } else if (playing) {
    banner.textContent = "Your match is live.";
  } else if (last?.status === "bye" || last?.winner === state.me) {
    banner.textContent = last.status === "bye" ? "You have a bye and move on. Waiting for the round to finish." : "You advance! Waiting for the other matches to finish.";
  } else {
    banner.textContent = "Your next match starts soon.";
  }

  $("lobby-grid").hidden = !waiting;
  $("bracket-card").hidden = waiting;
  if (waiting) {
    renderRoster(msg);
    $("t-hint").textContent = `The host can start with ${msg.min_players} or more players. Empty spots in the bracket become byes, so any number works.`;
    $("live-hub").hidden = true;
  } else {
    renderBracket(msg);
    renderLiveHub(msg, out, playing);
  }
  $("t-start").hidden = !(waiting && msg.host === state.me);
  $("t-start").disabled = msg.players.length < msg.min_players;
}

$("create-tournament").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("create_tournament", { capacity: Number($("t-capacity").value), language: selectedLanguage() });
});
$("t-start").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("start_tournament");
});
$("t-leave").addEventListener("click", () => {
  state.socket.send("leave");
  state.tournament = null;
  show("home");
});

// ---- Start -----------------------------------------------------------------------------------------------------

show("auth");
const savedToken = localStorage.getItem("token");
if (savedToken) connect(savedToken);
