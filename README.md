# TugType

**Real-time multiplayer tug of war, powered by typing speed.**

TugType is a browser-based multiplayer game where teams pull a rope by typing words faster than their opponents. Matches support 1v1 up to 5v5, with random matchmaking or custom teams. The server is built in Python on asynchronous WebSockets and designed to handle many concurrent players and rooms.

> **Status:** In development. Built as a Network Programming course project.

---

## Features

- **Flexible match formats:** 1v1, 2v2, 3v3, 4v4, and 5v5.
- **Accounts:** register and log in; passwords are hashed with scrypt and sessions use random tokens.
- **Ranked play:** random matchmaking is ranked. Elo-style points are tracked separately for each format, so a 1v1 win only changes your 1v1 rating. Ratings map to tiers (Bronze to Diamond) and appear on per-format leaderboards.
- **Tournaments:** single-elimination brackets for 4 to 32 players (the lobby offers 8 to 32, default 20). The bracket is padded to the next power of two and players without an opponent get a bye, so any number works: 20 players play a 32-slot bracket with 12 byes in round 1. The host can start with 4 or more players. Each bracket match is a 1v1 room and draws are replayed.
- **Spectator mode:** anyone in a tournament who is not playing (knocked out, or waiting for the next round) gets a Live matches panel and Watch buttons in the bracket. Spectators see the arena, a live panel with each player's words, speed and typos, and a watching counter. Auto-follow jumps to the next live match when the current one ends. Watching never removes you from the tournament.
- **Reconnect:** if the connection drops, the page reconnects automatically and the server keeps the player's place in their room, match or tournament for a grace period. A new login on another tab replaces the old connection.
- **Training mode:** play alone against a bot (easy, normal, hard or insane, 25 to 100 wpm) or with no opponent at all, for 30, 60 or 120 seconds. It is an unranked room on the server, so the rope, rules and screen are the same as a real match. The bot is an asyncio task (`app/bot.py`) that submits words through the same `Match.submit()` as a player.
- **Fix a skipped word:** after pressing space on a wrong word, press backspace to delete that space and the word comes back with your typed letters; the orange wavy word is the one you can fix. Only the latest skipped word can be reopened, and a word that already scored never can (`Match.back()` on the server).
- **Sound and effects settings:** 8 typing sound packs (classic, soft, mechanical, typewriter, bubble, musical, arcade, silent), volume, effects level (off, normal, maximum) and screen shake. Finished words zoom and vanish, and streaks get pop-ups, rings, an edge glow and confetti. Settings are saved in the browser.
- **Match chat:** players in a match can taunt each other with quick buttons or free text (Enter opens the chat, Enter sends). Messages also pop up as speech bubbles over the characters. The server cleans the text, limits it to 120 characters and about one message per 0.7 seconds, and the training bot talks back. It can be hidden in Settings.
- **Gun sound pack:** every letter is a gunshot, every confirmed word is a shotgun reload, and a typo is an empty-gun click.
- **Phones:** the typing input lies invisibly over the text so a tap opens the keyboard. A "Tap here to type" prompt shows until it is focused.
- **Private rooms:** unranked custom rooms with a shareable code, where players choose their own teams.
- **Two word languages:** English and Bahasa Indonesia.
- **Customizable characters:** drawn procedurally with posed arms and legs. Pick skin tone, 9 hairstyles, 8 hair colors, 5 faces, 8 headwear options (including peci, hijab, caping and ikat kepala), 8 jerseys, 6 extras and 5 pull effects (dust, clods, grass, rope sparks, melati petals). Your look is saved to your account.
- **Typing that feels grounded:** the current word is underlined on a quiet page of text, correct letters get darker, wrong letters turn red, a green underline and a "space" tag appear when the word is right, and a live speed, accuracy and streak readout sits below. The camera only shakes on every fifth word of a streak.
- **Satisfying feedback:** combo streaks with rising pitch, floating score popups, particles, a rippling rope, countdown beeps, a ticking last-10-seconds timer, and confetti when a match ends.
- **Live performance animation:** correct words make a character pull proudly, typos make it stumble, and frequent typos bring a rain cloud over its head. The best player of the winning team is named MVP.
- **Sound effects:** keystroke clicks and a dull thock when a word is completed, generated with the Web Audio API (can be muted).
- **Typing-driven gameplay:** every correct word pulls the rope toward your side. Longer words pull harder.
- **Animated rope and characters:** the rope and the pulling animation reflect the live state of the match.
- **Match timer:** if nobody wins by pulling the marker past the win line, the team ahead when time runs out wins.
- **Dynamic word generation:** words are sampled at runtime from a real dictionary, never hardcoded. Length and difficulty are configurable.
- **Server-authoritative:** all scoring and rope physics are computed on the server, so clients cannot cheat by sending fake progress.

## How a Match Works

1. Players join the lobby and pick a format (1v1 to 5v5).
2. They are placed into teams, either randomly or by custom team selection.
3. A short countdown starts the round, and each player receives a word to type.
4. Players type directly into the text and press space to confirm each word. A wrong or unfinished word is skipped without points. Every correct word applies force to the rope for that player's team.
5. The rope moves according to the force difference between the two teams.
6. The match ends when the rope crosses a win line or the timer expires.

## Architecture

```
Browser (HTML / CSS / JS, Canvas)
        |
        |  WebSocket (JSON messages)
        v
FastAPI + Uvicorn (asyncio, single process)
  |-- main.py     WebSocket endpoint, message validation, rate limiting
  |-- accounts.py users, sessions, ratings, leaderboard (SQLite)
  |-- lobby.py    clients, matchmaking queues (per format and language), custom rooms
  |-- room.py     one asyncio task per room: countdown, tick loop, broadcast
  |-- match.py    game rules and rope physics (pure logic, no networking)
  |-- words.py    dictionary-based random word generation
```

Key design decisions:

- **One asyncio task per room** runs the game loop, so rooms are isolated and never block each other.
- **State broadcast at a fixed tick rate** (instead of on every keystroke) keeps bandwidth predictable as player count grows. Each broadcast is serialized once and shared by all players in the room.
- **Per-client outbox queue.** Game loops only put messages in a queue; a separate task writes them to the socket. A slow client can never stall a room, and its oldest messages are dropped first.
- **Typed message protocol** validated with Pydantic, so every client message is checked before it reaches game logic.
- **Per-client rate limiting** (token bucket) caps messages per second, so one misbehaving client cannot overload a room.
- **WebSocket heartbeat** (ping/pong, handled by Uvicorn) detects dead connections and frees their resources.
- **Game rules are separate from networking.** `match.py` has no I/O, so it is easy to read, explain and test.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Python 3.11+, FastAPI, Uvicorn, asyncio |
| Realtime | WebSockets |
| Validation | Pydantic |
| Database | SQLite (standard library `sqlite3`) |
| Word source | `wordfreq` (frequency-ranked dictionary) |
| Frontend | HTML, CSS, vanilla JavaScript (ES modules), Canvas, Web Audio |
| Testing | pytest, asyncio bot script for load testing |

## Word Generation

Words are not stored in the source code. At startup, `WordService` loads a frequency-ranked word list for the configured language and filters it by:

- minimum and maximum length
- lowercase letters only
- a real dictionary for that language (`app/data/dictionary_en.txt`, `dictionary_id.txt`): this removes first names, places, brands, chat slang and, for Indonesian, the English words that wordfreq mixes into its Indonesian list
- a blocklist (`app/data/blocklist.txt`) of profanity, sexual and insulting words in English and Indonesian, plus a few names of public figures. A line starting with `*` blocks every word containing that stem. Edit it freely and restart

The dictionary files are generated by `tools/build_dictionaries.py` (English: Webster's Second lowercase entries; Indonesian: Kateglo base words from Sastrawi plus stemming; first names removed). Run it only if you want to regenerate them.

At the start of each match, words are sampled randomly from this pool without repeats. Every player in a match receives the same word list, so the race is fair. The server checks each submitted word against the player's expected next word.

Players pick English or Bahasa Indonesia in the lobby. Languages are set with `WORD_LANGUAGES` (default `en,id`); any language supported by `wordfreq` can be added.

## Project Structure

```
tugtype/
├── app/
│   ├── main.py        # FastAPI app, WebSocket endpoint, message dispatch
│   ├── config.py      # Settings (environment variables)
│   ├── schemas.py     # Client message models (Pydantic)
│   ├── accounts.py    # Accounts, sessions, Elo ratings, leaderboard
│   ├── client.py      # Connected player, outbox queue, rate limiter
│   ├── lobby.py       # Matchmaking queues, custom rooms, tournaments
│   ├── tournament.py  # Single-elimination bracket
│   ├── room.py        # Room lifecycle and game loop
│   ├── match.py       # Rules and rope physics
│   ├── words.py       # Word loading, filtering, sampling
│   └── data/          # blocklist.txt, dictionary_en.txt, dictionary_id.txt
├── tools/build_dictionaries.py
├── static/            # Frontend: index.html, style.css, app.js, arena.js,
│                      #   character.js, sound.js, socket.js
├── tests/             # Unit and integration tests
├── loadtest/bots.py   # Simulated players
├── run.py             # Starts the server
└── requirements.txt
```

## Getting Started

```bash
# Clone
git clone https://github.com/<your-username>/tugtype.git
cd tugtype

# Create a virtual environment
python -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate

# Install dependencies (requirements-dev.txt adds the test tools)
pip install -r requirements-dev.txt

# Run the server
python run.py
```

Open `http://localhost:8000` and create an account. To test with two players, register two accounts and use two different browsers (or one normal and one private window), because a single account can only be connected once. Live server numbers (clients, rooms, queued players) are at `http://localhost:8000/stats`.

## Configuration

Settings live in `app/config.py`. Override any of them with an environment variable, for example `MATCH_DURATION=90 python run.py`.

| Variable | Description | Default |
| --- | --- | --- |
| `TICK_RATE` | State broadcasts per second | `20` |
| `MATCH_DURATION` | Match length in seconds | `60` |
| `COUNTDOWN` | Seconds before a match starts | `3` |
| `WORD_LANGUAGES` | Comma-separated dictionary languages | `en,id` |
| `DATABASE_PATH` | SQLite file for accounts and ratings | `tugtype.db` |
| `WORD_MIN_LENGTH` / `WORD_MAX_LENGTH` | Word length range | `3` / `10` |
| `WORDS_PER_MATCH` | Words generated per match | `300` |
| `MARGIN_PER_PLAYER` | Characters of lead needed to win, per player on a team (higher = longer match) | `120` |
| `RECONNECT_GRACE` | Seconds a dropped player has to come back to their match | `30` |
| `TOURNAMENT_BREAK` | Seconds between tournament rounds | `5` |
| `MAX_MESSAGES_PER_SECOND` | Rate limit per client | `30` |
| `HEARTBEAT_INTERVAL` | Seconds between WebSocket pings | `10` |
| `OUTBOX_SIZE` | Queued outgoing messages per client | `64` |

## Testing

```bash
# Unit and integration tests
pytest

# Load test: 200 simulated players (start the server first)
python loadtest/bots.py --bots 200
```

## Roadmap

- [x] WebSocket server and connection manager
- [x] Lobby, rooms, and team assignment
- [x] Game engine and rope physics
- [x] Dynamic word generation
- [x] Frontend with rope and character animation
- [x] Rate limiting and heartbeat
- [ ] Load testing results and performance tuning
- [x] Reconnect handling and spectating tournament matches
- [ ] Multi-worker scaling with Redis
- [x] Accounts, per-format ranked ratings, and leaderboard
- [x] Sound effects, customizable characters, performance animations, MVP
- [x] English and Bahasa Indonesia word lists
- [x] Tournament / bracket mode (single elimination, 4 to 32 players with byes)
- [ ] Team tournaments
- [ ] Match history
- [x] Spectator mode for tournament brackets
- [ ] Lobby chat

## License

MIT
