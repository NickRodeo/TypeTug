// UI logic: reacts to server messages and sends the player's actions.
import { Arena } from "./arena.js";
import { COLORS, EFFECTS, FACES, HATS, OUTFITS, drawCharacter } from "./character.js";
import { Socket } from "./socket.js";
import { sound } from "./sound.js";

const $ = (id) => document.getElementById(id);
const arena = new Arena($("arena"));
const state = {
  socket: null, me: null, name: "", avatar: {}, ratings: {},
  players: [], words: [], wordEls: [], index: 0, matchSize: 1, ranked: false, mode: "", watching: false, letters: [],
  roomCode: "", combo: 0, tournament: null, screen: "auth",
};
let lastTick = 0;   // last whole second shown on the timer

const selectedSize = () => Number(document.querySelector("input[name=size]:checked").value);

function show(screen) {
  state.screen = screen;
  clearBusy();
  for (const id of ["auth", "home", "room", "tournament", "game"]) $(id).hidden = id !== screen;
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("visible"), 3500);
}

// Buttons show a spinner while they wait for the server. It is cleared when the screen changes or an error arrives.
function setBusy(button) {
  button.classList.add("loading");
}
function clearBusy() {
  document.querySelectorAll("button.loading").forEach((button) => button.classList.remove("loading"));
}

// Restart a CSS animation on an element.
function restart(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

// Shake the arena. level: "small" for every word, "big" for combo milestones.
function shake(level) {
  const panel = $("arena-panel");
  panel.classList.remove("shake-small", "shake-big");
  void panel.offsetWidth;
  panel.classList.add(`shake-${level}`);
}

function flashBanner(text) {
  $("banner").textContent = text;
  restart($("banner"), "zoom-fade");
}

// ---- Server messages: one handler per message type -----------------------------

const handlers = {
  welcome(msg) {
    retries = 0;
    $("reconnecting").hidden = true;
    state.me = msg.id;
    state.name = msg.name;
    state.avatar = { ...msg.avatar };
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
    $("room-language").textContent = msg.language === "id" ? "Bahasa Indonesia" : "English";
    for (const team of ["A", "B"]) {
      $(`team-${team}`).replaceChildren(...msg.players.filter((p) => p.team === team).map((p) => {
        const item = document.createElement("li");
        item.textContent = p.id === msg.host ? `${p.name} (host)` : p.name;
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
    $("typing").disabled = true;
    $("wall").replaceChildren();
    $("combo").hidden = true;
    $("wall-wrap").classList.remove("over");
    $("timer").textContent = "";
    $("timer").classList.remove("urgent");
    $("overlay-title").textContent = msg.seconds;
    restart($("overlay-title"), "count-pop");
    $("overlay-text").textContent = state.watching ? "The match is about to start" : "Get ready";
    for (const id of ["overlay-rank", "overlay-mvp"]) $(id).textContent = "";
    $("back-to-lobby").hidden = true;
    $("overlay").hidden = false;
  },

  match_start(msg) {
    const resuming = msg.resume_index !== undefined;
    state.watching = !msg.players.some((p) => p.id === state.me);   // not in the match: spectating
    Object.assign(state, { players: msg.players, words: msg.words, index: msg.resume_index ?? 0, matchSize: msg.size,
                           ranked: msg.ranked, mode: msg.mode, combo: 0 });
    show("game");
    $("game").classList.toggle("watching", state.watching);
    $("wall-wrap").classList.remove("over");
    $("timer").classList.remove("urgent");
    arena.reset(msg.players, state.watching ? null : state.me);
    $("overlay").hidden = true;
    if (!state.watching) {
      buildWall();
      $("typing").disabled = false;
      $("typing").value = "";
      previous = "";
      $("typing").focus();
    }
    if (!resuming) {
      sound.beep(true);
      flashBanner("GO!");
    }
  },

  tick(msg) {
    arena.update(msg);
    const seconds = Math.ceil(msg.time_left);
    $("timer").textContent = seconds;
    $("timer").classList.toggle("urgent", seconds <= 10);       // last 10 seconds: red, pulsing, ticking
    if (seconds <= 10 && seconds !== lastTick) sound.tick();
    lastTick = seconds;
  },

  match_end(msg) {
    const myTeam = state.players.find((p) => p.id === state.me)?.team;
    arena.mvp = msg.mvp;
    arena.finish(msg.winner);
    $("typing").disabled = true;
    $("combo").hidden = true;
    $("wall-wrap").classList.add("over");
    const winners = state.players.filter((p) => p.team === msg.winner).map((p) => p.name).join(" & ");
    if (!state.watching && msg.winner !== "draw") (msg.winner === myTeam ? sound.win : sound.lose).call(sound);
    $("overlay-title").textContent = msg.winner === "draw" ? "Draw" : state.watching ? `${winners} won` : msg.winner === myTeam ? "You win" : "You lose";
    restart($("overlay-title"), "bounce-in");
    $("overlay-text").textContent = msg.winner === "draw" ? (state.mode === "tournament" ? "Draw: the match will be replayed." : "Both teams pulled equally.")
      : msg.reason === "rope" ? "The rope crossed the win line." : "Time ran out. The team ahead wins.";

    const mine = msg.ratings?.[state.me];
    if (mine) {
      state.ratings[state.matchSize] = { points: mine.points, wins: mine.wins, losses: mine.losses, tier: mine.tier };
      $("overlay-rank").textContent = `${mine.delta >= 0 ? "+" : ""}${mine.delta} points · ${mine.tier} ${mine.points}`;
    } else if (!state.ranked && !state.watching) {
      $("overlay-rank").textContent = state.mode === "tournament" ? "Tournament match" : "Private room: no rating change";
    }
    const mvp = state.players.find((p) => p.id === msg.mvp);
    $("overlay-mvp").textContent = mvp ? `MVP: ${mvp.name}` : "";
    $("back-to-lobby").textContent = state.mode === "tournament" ? "Back to bracket" : "Back to lobby";
    $("back-to-lobby").hidden = false;
    $("overlay").hidden = false;
  },

  tournament_state(msg) {
    state.tournament = msg;
    renderTournament(msg);
    if (msg.phase === "finished" && msg.champion === state.me) sound.win();
    if (state.screen !== "game") show("tournament");   // never pull someone out of a running match
  },

  error(msg) {
    clearBusy();
    state.watching = false;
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

// ---- Account ---------------------------------------------------------------------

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

// ---- Lobby: rank, character, leaderboard -------------------------------------------

function showRank() {
  const size = selectedSize();
  const rating = state.ratings[size];
  $("me-rank").textContent = rating ? `${size}v${size}: ${rating.tier}, ${rating.points} pts, ${rating.wins}W ${rating.losses}L` : "";
}

async function loadLeaderboard() {
  try {
    const rows = await (await fetch(`/api/leaderboard?size=${$("lb-size").value}`)).json();
    $("lb-empty").hidden = rows.length > 0;
    $("lb-body").replaceChildren(...rows.map((row, i) => {
      const tr = document.createElement("tr");
      if (row.username === state.name) tr.className = "mine";
      for (const text of [i + 1, row.username, row.tier, row.points, `${row.wins} / ${row.losses}`]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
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

function drawPreview(canvas, scale, x, y) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawCharacter(ctx, { x, y, away: -1, scale, avatar: state.avatar, band: "#D6452D", lean: 0.3 });
}

// The select boxes of the character editor. Each part lists its options.
const PARTS = { hat: HATS, face: FACES, outfit: OUTFITS, effect: EFFECTS };

function refreshAvatar() {
  [...$("swatches").children].forEach((button, i) => button.setAttribute("aria-pressed", i === state.avatar.color));
  for (const part of Object.keys(PARTS)) $(part).value = state.avatar[part];
  drawPreview($("avatar-preview"), 1.4, 70, 150);
  drawPreview($("me-preview"), 0.6, 22, 60);
}

$("swatches").replaceChildren(...COLORS.map((color, index) => {
  const button = document.createElement("button");
  button.className = "swatch";
  button.style.background = color;
  button.setAttribute("aria-label", `Color ${index + 1}`);
  button.addEventListener("click", () => {
    state.avatar.color = index;
    refreshAvatar();
  });
  return button;
}));
for (const [part, names] of Object.entries(PARTS)) {
  $(part).replaceChildren(...names.map((name, index) => new Option(name, index)));
  $(part).addEventListener("change", (event) => {
    state.avatar[part] = Number(event.target.value);
    refreshAvatar();
  });
}
$("save-avatar").addEventListener("click", () => state.socket.send("avatar", state.avatar));

function updateSoundButton() {
  $("sound-toggle").textContent = sound.muted ? "Sound off" : "Sound on";
}
$("sound-toggle").addEventListener("click", () => {
  sound.setMuted(!sound.muted);
  updateSoundButton();
});
updateSoundButton();

// ---- Lobby: finding a match -------------------------------------------------------

function resetQueueUi() {
  $("queue-status").textContent = "";
  $("queue-status").classList.remove("searching");
  $("cancel-queue").hidden = true;
  $("find-match").disabled = false;
}

$("find-match").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("queue", { size: selectedSize(), language: $("language").value });
});
$("cancel-queue").addEventListener("click", () => {
  state.socket.send("cancel_queue");
  resetQueueUi();
});
$("create-room").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("create_room", { size: selectedSize(), language: $("language").value });
});
$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  setBusy($("join-form").querySelector("button"));
  state.socket.send("join_room", { code: $("join-code").value.trim().toUpperCase() });
});

// ---- Private room -------------------------------------------------------------------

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
$("copy-code").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    toast("Code copied");
  } catch {
    toast("Could not copy. Select the code manually.");
  }
});

$("back-to-lobby").addEventListener("click", () => {
  state.watching = false;
  if (state.mode === "tournament" && state.tournament) {
    show("tournament");
    return;
  }
  showRank();
  loadLeaderboard();
  show("home");
});

// ---- Typing ---------------------------------------------------------------------------

// All words are shown at once as a wall of text. The player types directly into it:
// a hidden input captures the keys and the current word reacts letter by letter.
function buildWall() {
  state.wordEls = state.words.map((word, i) => {
    const el = document.createElement("span");
    el.className = i < state.index ? "w done" : "w";    // after a reconnect the earlier words are already done
    el.textContent = word;
    return el;
  });
  $("wall").replaceChildren(...state.wordEls.flatMap((el) => [el, document.createTextNode(" ")]));
  $("wall").scrollTop = 0;
  buildCurrent();
}

// Make the current word ready to be typed: one span per letter so each letter can animate on its own.
function buildCurrent() {
  const word = state.words[state.index];
  const el = state.wordEls[state.index];
  if (!el) return;
  el.className = "w current";
  state.letters = [...word].map((letter) => {
    const span = document.createElement("span");
    span.textContent = letter;
    return span;
  });
  el.replaceChildren(...state.letters);
  $("wall").scrollTop = el.offsetTop - parseFloat(getComputedStyle($("wall")).lineHeight) - 4;   // keep it on line 2
  paintCurrent("", false);
}

// Colors the letters of the current word. The newest correct letter gets a "pop" animation.
function paintCurrent(typed, grew) {
  const word = state.words[state.index];
  const el = state.wordEls[state.index];
  if (!el) return;
  while (state.letters.length > Math.max(word.length, typed.length)) state.letters.pop().remove();
  while (state.letters.length < typed.length) {            // extra letters typed after the word are shown in red
    const span = document.createElement("span");
    el.append(span);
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
      span.className = i === typed.length ? "next" : "";   // "next" is the blinking cursor
    }
  });
  el.classList.toggle("ready", typed === word);            // the whole word is right: press space
}

// A completed word zooms up and fades away, then the word stays in the text as "done".
function finishWord(index, correct) {
  const el = state.wordEls[index];
  if (correct) {
    const wrap = $("wall-wrap").getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const ghost = document.createElement("span");
    ghost.className = "zoom-ghost";
    ghost.textContent = state.words[index];
    Object.assign(ghost.style, { left: `${box.left - wrap.left}px`, top: `${box.top - wrap.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    $("wall-wrap").append(ghost);
    ghost.addEventListener("animationend", () => ghost.remove());
    setTimeout(() => ghost.remove(), 900);                 // fallback when animations are turned off
  }
  el.className = correct ? "w done good" : "w done skipped";
  el.textContent = state.words[index];
}

function showCombo() {
  const el = $("combo");
  el.hidden = state.combo < 2;
  el.classList.remove("lost");
  el.textContent = `${state.combo}x`;
  el.dataset.level = state.combo >= 20 ? 3 : state.combo >= 10 ? 2 : state.combo >= 5 ? 1 : 0;
  restart(el, "pop");
}

function loseCombo() {
  if (state.combo >= 5) {
    $("combo").textContent = `${state.combo}x lost`;
    restart($("combo"), "lost");
  } else {
    $("combo").hidden = true;
  }
  state.combo = 0;
}

let previous = "";   // what the input contained before this keystroke

function reportTypo() {
  loseCombo();
  sound.typo();
  state.socket.send("typo");
  arena.react(state.me, "stumble");
  restart($("wall-wrap"), "hit");
  shake("small");
}

$("typing").addEventListener("input", (event) => {
  const word = state.words[state.index];
  if (word === undefined || state.watching) return;
  const raw = event.target.value;
  const typed = raw.replace(/\s/g, "").slice(0, word.length + 5);
  const spacePressed = raw.endsWith(" ") && typed.length > 0;

  if (!spacePressed) {
    const grew = typed.length > previous.length;
    if (grew) {
      if (word.startsWith(previous) && !word.startsWith(typed)) reportTypo();   // the first wrong letter
      else sound.key();
    }
    previous = typed;
    event.target.value = typed;
    paintCurrent(typed, grew);
    return;
  }

  // Space confirms the word. A right word scores. A wrong or unfinished word is skipped, like in a normal typing test.
  const finished = state.index;
  if (typed === word) {
    state.socket.send("word", { text: typed });          // the server checks it again
    state.combo += 1;
    sound.word(state.combo);
    arena.react(state.me, "pull", state.combo % 5 === 0 ? `Combo x${state.combo}` : `+${word.length}`);
    showCombo();
    shake(state.combo % 5 === 0 ? "big" : "small");
    finishWord(finished, true);
  } else {
    if (word.startsWith(typed)) reportTypo();            // space pressed before the word was finished
    else {
      loseCombo();
      restart($("wall-wrap"), "hit");
    }
    state.socket.send("skip");
    finishWord(finished, false);
  }
  state.index += 1;
  event.target.value = "";
  previous = "";
  buildCurrent();
});

// Keep the cursor in the input so players never have to click it.
$("game").addEventListener("click", () => $("typing").focus());

// ---- Tournament -------------------------------------------------------------------------

function codeTiles(code) {
  return [...code].map((char) => {
    const tile = document.createElement("span");
    tile.textContent = char;
    return tile;
  });
}

function matchCard(slot, names) {
  const card = document.createElement("div");
  card.className = slot?.status === "playing" ? "match live" : "match";
  for (const id of slot ? [slot.a, slot.b] : [null, null]) {
    const row = document.createElement("div");
    row.className = !slot?.winner || !id ? "slot" : slot.winner === id ? "slot won" : "slot lost";
    row.textContent = id ? names[id] : "TBD";
    card.append(row);
  }
  const mine = slot && (slot.a === state.me || slot.b === state.me);
  if (slot?.status === "playing" && !mine) {                // other people's live matches can be watched
    const watch = document.createElement("button");
    watch.className = "secondary small watch";
    watch.textContent = "Watch live";
    watch.addEventListener("click", () => {
      setBusy(watch);
      state.watching = true;
      state.socket.send("watch", { room: slot.room });
    });
    card.append(watch);
  }
  return card;
}

// One column per round. Rounds that have not started yet are shown as empty cards.
function renderBracket(msg) {
  const names = Object.fromEntries(msg.players.map((p) => [p.id, p.name]));
  const totalRounds = Math.log2(msg.capacity);
  $("bracket").replaceChildren(...Array.from({ length: totalRounds }, (_, round) => {
    const slots = msg.rounds[round] ?? Array.from({ length: msg.capacity / 2 ** (round + 1) }, () => null);
    const column = document.createElement("div");
    column.className = "round";
    const title = document.createElement("h3");
    title.textContent = round === totalRounds - 1 ? "Final" : `Round ${round + 1}`;
    const matches = document.createElement("div");
    matches.className = "matches";
    matches.append(...slots.map((slot) => matchCard(slot, names)));
    column.append(title, matches);
    return column;
  }));
}

function tournamentStatus(msg) {
  const name = (id) => msg.players.find((p) => p.id === id)?.name ?? "";
  if (msg.phase === "waiting") return `${msg.players.length} of ${msg.capacity} players joined`;
  if (msg.phase === "finished") return msg.champion === state.me ? "You are the champion!" : `Champion: ${name(msg.champion)}`;
  const eliminated = msg.rounds.flat().some((s) => s.winner && s.winner !== state.me && (s.a === state.me || s.b === state.me));
  return eliminated ? "You are out. Watch the rest of the bracket." : "Your next match starts soon.";
}

function renderTournament(msg) {
  state.roomCode = msg.code;
  $("t-code").replaceChildren(...codeTiles(msg.code));
  $("t-info").textContent = `Single elimination, 1v1, ${msg.language === "id" ? "Bahasa Indonesia" : "English"}. Unranked.`;
  $("t-status").textContent = tournamentStatus(msg);
  $("t-players").replaceChildren(...(msg.phase === "waiting" ? msg.players : []).map((p) => {
    const chip = document.createElement("span");
    chip.textContent = p.id === msg.host ? `${p.name} (host)` : p.name;
    return chip;
  }));
  $("t-start").hidden = !(msg.phase === "waiting" && msg.host === state.me);
  $("t-start").disabled = msg.players.length !== msg.capacity;
  renderBracket(msg);
}

$("create-tournament").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("create_tournament", { capacity: Number($("t-capacity").value), language: $("language").value });
});
$("t-start").addEventListener("click", (event) => {
  setBusy(event.currentTarget);
  state.socket.send("start_tournament");
});
$("stop-watching").addEventListener("click", () => {
  state.socket.send("leave");
  state.watching = false;
  show(state.tournament ? "tournament" : "home");
});
$("t-leave").addEventListener("click", () => {
  state.socket.send("leave");
  state.tournament = null;
  show("home");
});
$("t-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    toast("Code copied");
  } catch {
    toast("Could not copy. Select the code manually.");
  }
});

// ---- Start ----------------------------------------------------------------------------

show("auth");
const savedToken = localStorage.getItem("token");
if (savedToken) connect(savedToken);
