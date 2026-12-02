"""A room holds the players of one match and runs its game loop."""
import asyncio
import json
import logging
import random
import time

from .bot import BOT_ID, BOT_LEVELS, CHAT_COOLDOWN, REPLIES, SOLO, run_bot
from .client import Client
from .config import AVATAR_CHOICES, Settings
from .match import Match
from .words import WordService


CHAT_MAX_LENGTH = 120    # characters per chat message
CHAT_MIN_GAP = 0.7       # seconds a player must wait between two chat messages


class LobbyError(Exception):
    """A problem caused by the player's request. The message is sent back to them."""


class Room:
    def __init__(self, code, size, mode, language, settings: Settings, words: WordService, on_close, on_finish=None,
                 training=None):
        self.code = code
        self.size = size                  # players per team
        self.mode = mode                  # "random" (ranked), "custom", "tournament" or "training" (unranked)
        self.language = language
        self.settings = settings
        self.words = words
        self.on_close = on_close
        self.on_finish = on_finish        # async hook that records ranked results
        self.user_ids: dict[str, int] = {}  # connection id -> account id
        self.phase = "waiting"            # waiting -> countdown -> playing -> finished
        self.members: dict[str, Client] = {}
        self.teams: dict[str, str | None] = {}
        self.host_id = None
        self.match = None
        self.watchers: dict[str, Client] = {}   # spectators (tournament matches only)
        self.on_watchers_changed = None         # called when someone starts or stops watching (a tournament updates its bracket)
        self.start_message = None               # kept so late joiners and returning players can catch up
        self.training = training          # {"level": "solo" | "easy" | ..., "duration": seconds or None} in training mode
        self._last_bot_chat = 0.0
        self.bots: dict[str, dict] = {}   # practice opponents: id -> {"name", "avatar"}
        self.done = asyncio.get_running_loop().create_future()   # resolves to the winner when the room closes
        self._task = None

    # --- membership -------------------------------------------------------

    @property
    def ranked(self) -> bool:
        return self.mode == "random"

    def add(self, client: Client):
        if client.watching:                 # a spectator who joins a match stops watching the other one
            client.watching.remove_watcher(client)
        self.members[client.id] = client
        if client.user_id is not None:
            self.user_ids[client.id] = client.user_id
        self.teams[client.id] = None
        client.room = self

    def remove(self, client: Client):
        self.members.pop(client.id, None)
        client.room = None
        if self.phase == "waiting":
            self.teams.pop(client.id, None)  # once a match started, the player's score stays
            if self.host_id == client.id:
                self.host_id = next(iter(self.members), None)
            self.broadcast_state()
        if not self.members:
            if self._task:
                self._task.cancel()
            self.on_close(self)

    def set_team(self, client: Client, team: str):
        if self.phase != "waiting":
            raise LobbyError("The match has already started")
        taken = sum(1 for cid, t in self.teams.items() if t == team and cid != client.id)
        if taken >= self.size:
            raise LobbyError("That team is full")
        self.teams[client.id] = team
        self.broadcast_state()

    def assign_random_teams(self):
        ids = list(self.members)
        random.shuffle(ids)
        for position, client_id in enumerate(ids):
            self.teams[client_id] = "A" if position < self.size else "B"

    def is_ready(self) -> bool:
        assigned = list(self.teams.values())
        return assigned.count("A") == self.size and assigned.count("B") == self.size

    # --- lifecycle --------------------------------------------------------

    def start_by(self, client: Client):
        if client.id != self.host_id:
            raise LobbyError("Only the host can start the match")
        if self.phase != "waiting" or not self.is_ready():
            raise LobbyError(f"Both teams need exactly {self.size} players")
        self.start()

    def start(self):
        self.phase = "countdown"
        self._task = asyncio.create_task(self._run())

    def resolve(self):
        """Tell whoever waits on `done` (a tournament) how the match ended: 'A', 'B', 'draw' or None if aborted."""
        if not self.done.done():
            self.done.set_result(self.match.winner if self.match else None)

    def submit_word(self, client: Client, text: str):
        if self.phase == "playing":
            self.match.submit(client.id, text)

    def typo(self, client: Client):
        if self.phase == "playing":
            self.match.typo(client.id)

    def back_word(self, client: Client):
        if self.phase == "playing":
            self.match.back(client.id)

    def chat(self, client: Client, text: str):
        """A taunt from a player, shown to everyone in the room. Players only, a few messages per second at most."""
        if client.id not in self.members:
            return
        text = " ".join("".join(ch for ch in text if ch.isprintable()).split())[:CHAT_MAX_LENGTH]
        now = time.monotonic()
        if not text or now - client.last_chat < CHAT_MIN_GAP:
            return
        client.last_chat = now
        self.broadcast({"type": "chat", "from": client.id, "name": client.name, "team": self.teams.get(client.id), "text": text})
        if self.bots and self.phase in ("countdown", "playing") and self._bot_may_chat():
            asyncio.get_running_loop().call_later(random.uniform(0.8, 2.0), self._bot_say, random.choice(REPLIES))

    def _bot_may_chat(self) -> bool:
        if time.monotonic() - self._last_bot_chat < CHAT_COOLDOWN:
            return False
        self._last_bot_chat = time.monotonic()
        return True

    def _bot_chat_line(self, text: str):             # a bot taunt, if it has not talked too recently
        if self._bot_may_chat():
            self._bot_say(text)

    def _bot_say(self, text: str):
        if self.phase == "playing" and self.bots:
            self.broadcast({"type": "chat", "from": BOT_ID, "name": self.bots[BOT_ID]["name"], "team": self.teams[BOT_ID], "text": text})

    def add_training_bot(self):
        """Put a practice opponent on team B (not used for solo practice)."""
        level = BOT_LEVELS[self.training["level"]]
        avatar = {part: random.randrange(count) for part, count in AVATAR_CHOICES.items()}
        self.bots[BOT_ID] = {"name": level.label, "avatar": avatar}
        self.teams[BOT_ID] = "B"

    def skip_word(self, client: Client):
        if self.phase == "playing":
            self.match.skip(client.id)

    # --- spectators and returning players ---------------------------------

    def add_watcher(self, client: Client):
        if self.phase == "finished":
            raise LobbyError("That match is already over")
        self.watchers[client.id] = client
        client.watching = self
        if self.phase == "playing":                        # catch up on a match that is already running
            client.send(self.start_message)
            client.send(self.match.snapshot())
        self._watchers_changed()

    def remove_watcher(self, client: Client):
        if self.watchers.pop(client.id, None) is not None:
            self._watchers_changed()
        client.watching = None

    def _watchers_changed(self):
        self.broadcast({"type": "spectators", "count": len(self.watchers)})   # everyone in the arena sees the number
        if self.on_watchers_changed:
            self.on_watchers_changed()

    def resync(self, client: Client):
        """Send a player who just reconnected everything they need to carry on."""
        if self.phase == "waiting":
            client.send(self.state_message())
        elif self.phase == "playing":
            client.send({**self.start_message, "resume_index": self.match.position(client.id)})
            client.send(self.match.snapshot())

    async def _run(self):
        bot_task = None
        try:
            for seconds in range(self.settings.countdown, 0, -1):
                self.broadcast({"type": "countdown", "seconds": seconds})
                await asyncio.sleep(1)
            self._begin_match()
            if self.bots:
                bot_task = asyncio.create_task(run_bot(self.match, BOT_LEVELS[self.training["level"]], random.Random(), say=self._bot_chat_line))
            while not self.match.update():
                self.broadcast(self.match.snapshot())
                await asyncio.sleep(1 / self.settings.tick_rate)
            self.broadcast(self.match.snapshot())
            self.phase = "finished"
            changes = {}
            if self.ranked and self.on_finish:
                try:
                    changes = await self.on_finish(self)
                except Exception:
                    logging.exception("Could not record the ranked result")
            self.broadcast({**self.match.result(), "ratings": changes})
        finally:
            if bot_task:
                bot_task.cancel()
            self.on_close(self)

    def _begin_match(self):
        words = self.words.sample(random.Random(), self.settings.words_per_match)
        teams = {cid: team for cid, team in self.teams.items() if team}
        duration = (self.training or {}).get("duration") or self.settings.match_duration
        solo = self.training is not None and self.training["level"] == SOLO
        # Solo practice has nobody to pull against: the rope is much longer and only the timer ends the match.
        margin_per_player = self.settings.margin_per_player * (5 if solo else 1)
        self.match = Match(teams, words, duration, margin_per_player, rope_win=not solo)
        self.phase = "playing"
        self.start_message = {
            "type": "match_start",
            "size": self.size,
            "mode": self.mode,
            "ranked": self.ranked,
            "words": words,
            "duration": duration,
            "training": self.training,
            "players": self.player_list(),
        }
        self.broadcast(self.start_message)

    # --- messaging --------------------------------------------------------

    def player_list(self):
        players = [
            {"id": cid, "name": self.members[cid].name, "team": team, "avatar": self.members[cid].avatar}
            for cid, team in self.teams.items() if cid in self.members
        ]
        players += [{"id": bot_id, "name": bot["name"], "team": self.teams[bot_id], "avatar": bot["avatar"]}
                    for bot_id, bot in self.bots.items()]
        return players

    def broadcast(self, message: dict):
        text = json.dumps(message)  # serialize once, send to everyone
        for client in (*self.members.values(), *self.watchers.values()):
            client.send_raw(text)

    def broadcast_state(self):
        self.broadcast(self.state_message())

    def state_message(self) -> dict:
        return {
            "type": "room_state",
            "code": self.code,
            "mode": self.mode,
            "language": self.language,
            "size": self.size,
            "host": self.host_id,
            "players": self.player_list(),
        }
