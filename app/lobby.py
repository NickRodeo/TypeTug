"""Tracks every connected client, the matchmaking queues and the open rooms."""
import asyncio
import secrets
from collections import defaultdict

from .accounts import Accounts
from .bot import BOT_LEVELS, SOLO
from .client import Client
from .config import MAX_TOURNAMENT_SIZE, MIN_TOURNAMENT_SIZE, Settings
from .room import LobbyError, Room
from .tournament import Tournament
from .words import WordService

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I to avoid typos


class Lobby:
    def __init__(self, settings: Settings, words: dict[str, WordService], accounts: Accounts | None = None):
        self.settings = settings
        self.words = words                       # one word service per language
        self.accounts = accounts
        self.clients: dict[str, Client] = {}
        self.online: dict[int, Client] = {}              # account id -> its Client (reused when the player reconnects)
        self._grace: dict[str, asyncio.Task] = {}        # dropped players who may still come back
        self.rooms: dict[str, Room] = {}
        self.tournaments: dict[str, Tournament] = {}
        self.queues: dict[tuple[int, str], list[Client]] = defaultdict(list)   # (size, language) -> waiting players

    # --- connection -------------------------------------------------------

    def connect(self, client: Client) -> Client:
        """Register a new connection and return the Client to use.

        If the account is already known (a second tab, or a player coming back after a dropped
        connection) the existing Client is reused, so its room, match and tournament carry on."""
        existing = self.online.get(client.user_id) if client.user_id is not None else None
        if existing:
            grace = self._grace.pop(existing.id, None)
            if grace:
                grace.cancel()
            existing.take_over()
            return existing
        self.clients[client.id] = client
        if client.user_id is not None:
            self.online[client.user_id] = client
        return client

    def disconnect(self, client: Client, generation=None):
        """A connection closed. Players in a room or tournament get a grace period to come back."""
        if generation is not None and generation != client.generation:
            return                                   # an older connection closing after a newer one took over
        client.connected = False
        self.cancel_queue(client)
        if client.watching:
            client.watching.remove_watcher(client)
        in_game = client.room or client.tournament
        if in_game and self.settings.reconnect_grace > 0:
            self._grace[client.id] = asyncio.create_task(self._expire(client))
        else:
            self._remove(client)

    async def _expire(self, client: Client):
        await asyncio.sleep(self.settings.reconnect_grace)
        self._grace.pop(client.id, None)
        if not client.connected:
            self._remove(client)

    def _remove(self, client: Client):
        self.leave(client)
        self.clients.pop(client.id, None)
        if self.online.get(client.user_id) is client:
            del self.online[client.user_id]

    def resync(self, client: Client):
        """Send a returning player the current state of their room or tournament."""
        if client.room:
            client.room.resync(client)
        elif client.tournament:
            client.tournament.send_state(client)

    def stats(self) -> dict:
        return {
            "clients": len(self.clients),
            "rooms": len(self.rooms),
            "tournaments": len(self.tournaments),
            "queued": sum(len(queue) for queue in self.queues.values()),
        }

    # --- random matchmaking (ranked) ---------------------------------------

    def enqueue(self, client: Client, size: int, language: str = "en"):
        self._require_idle(client)
        self._require_language(language)
        key = (size, language)
        queue = self.queues[key]
        queue.append(client)
        client.queue_key = key
        needed = 2 * size
        if len(queue) < needed:
            self._announce_queue(key)
            return
        players, self.queues[key] = queue[:needed], queue[needed:]
        room = self._new_room(size, "random", language)
        for player in players:
            player.queue_key = None
            room.add(player)
        room.assign_random_teams()
        room.start()

    def cancel_queue(self, client: Client):
        key = client.queue_key
        if key is None:
            return
        self.queues[key].remove(client)
        client.queue_key = None
        self._announce_queue(key)

    def _announce_queue(self, key):
        size, language = key
        queue = self.queues[key]
        for waiting in queue:
            waiting.send({"type": "queued", "size": size, "language": language, "waiting": len(queue), "needed": 2 * size})

    async def _record_ranked(self, room: Room) -> dict:
        """Called when a ranked match ends. Returns {connection id: new rating} for the result message."""
        if self.accounts is None:
            return {}
        team = lambda side: [room.user_ids[cid] for cid, t in room.teams.items() if t == side and cid in room.user_ids]
        outcome = await asyncio.to_thread(self.accounts.apply_result, room.size, team("A"), team("B"), room.match.winner)
        return {cid: outcome[uid] for cid, uid in room.user_ids.items() if uid in outcome}

    # --- custom rooms (unranked) -------------------------------------------

    def create_room(self, client: Client, size: int, language: str = "en"):
        self._require_idle(client)
        self._require_language(language)
        room = self._new_room(size, "custom", language)
        room.host_id = client.id
        room.add(client)
        room.broadcast_state()

    def join_room(self, client: Client, code: str):
        """Joins a private room or a tournament, whichever the code belongs to."""
        self._require_idle(client)
        tournament = self.tournaments.get(code.upper())
        if tournament:
            tournament.add(client)
            tournament.broadcast_state()
            return
        room = self.rooms.get(code.upper())
        if room is None or room.phase != "waiting":
            raise LobbyError("Room not found or already started")
        if len(room.members) >= 2 * room.size:
            raise LobbyError("Room is full")
        room.add(client)
        room.broadcast_state()

    def choose_team(self, client: Client, team: str):
        self._require_room(client).set_team(client, team)

    def start_room(self, client: Client):
        self._require_room(client).start_by(client)

    # --- training (unranked, one human against a bot or nobody) ------------------

    def start_training(self, client: Client, language: str = "en", level: str = "normal", duration: int | None = None):
        """A match for one player, so the controls and the screen can be learned without waiting for opponents."""
        self._require_idle(client)
        self._require_language(language)
        if level != SOLO and level not in BOT_LEVELS:
            raise LobbyError("Unknown training level")
        room = self._new_room(1, "training", language, training={"level": level, "duration": duration})
        room.host_id = client.id
        room.add(client)
        room.teams[client.id] = "A"
        if level != SOLO:
            room.add_training_bot()
        room.start()

    # --- tournaments (unranked, 1v1, single elimination) -------------------------

    def create_tournament(self, client: Client, capacity: int, language: str = "en"):
        self._require_idle(client)
        self._require_language(language)
        if not MIN_TOURNAMENT_SIZE <= capacity <= MAX_TOURNAMENT_SIZE:
            raise LobbyError(f"A tournament holds {MIN_TOURNAMENT_SIZE} to {MAX_TOURNAMENT_SIZE} players")
        tournament = Tournament(
            self._new_code(), capacity, language, self.settings,
            start_match=lambda a, b: self._start_bracket_match(a, b, language),
            on_close=self._close_tournament)
        self.tournaments[tournament.code] = tournament
        tournament.host_id = client.id
        tournament.add(client)
        tournament.broadcast_state()

    def start_tournament(self, client: Client):
        if client.tournament is None:
            raise LobbyError("You are not in a tournament")
        client.tournament.start_by(client)

    def _start_bracket_match(self, a: Client, b: Client, language: str) -> Room:
        room = self._new_room(1, "tournament", language)
        room.add(a)
        room.add(b)
        room.teams[a.id], room.teams[b.id] = "A", "B"
        room.start()
        return room

    def _close_tournament(self, tournament: Tournament):
        self.tournaments.pop(tournament.code, None)
        for player in tournament.players.values():
            player.tournament = None

    # --- spectating (tournament matches) -------------------------------------------
    # Anyone in a tournament who is not playing right now can watch: players waiting for their next
    # round and players who were knocked out. Watching never removes you from the tournament.

    def watch(self, client: Client, code: str):
        if client.room:
            raise LobbyError("Finish your own match first")
        if client.tournament is None:
            raise LobbyError("You can only watch matches of your tournament")
        room = self.rooms.get(code.upper())
        if room is None or not client.tournament.is_live(room.code):
            raise LobbyError("That match is not running")
        if client.watching:
            client.watching.remove_watcher(client)
        room.add_watcher(client)

    def unwatch(self, client: Client):
        """Stop spectating but stay in the tournament (unlike `leave`)."""
        if client.watching:
            client.watching.remove_watcher(client)

    def watch_next(self, client: Client):
        """Jump to another live match of the tournament: used to follow the action after a match ends."""
        if client.tournament is None:
            raise LobbyError("You can only watch matches of your tournament")
        current = client.watching.code if client.watching else None
        live = [code for code in client.tournament.live_rooms() if code != current]
        if not live:
            raise LobbyError("No other match is live right now")
        self.watch(client, live[0])

    # --- shared -----------------------------------------------------------

    def submit_word(self, client: Client, text: str):
        if client.room:
            client.room.submit_word(client, text)

    def typo(self, client: Client):
        if client.room:
            client.room.typo(client)

    def skip_word(self, client: Client):
        if client.room:
            client.room.skip_word(client)

    def chat(self, client: Client, text: str):
        if client.room:
            client.room.chat(client, text)

    def back_word(self, client: Client):
        if client.room:
            client.room.back_word(client)

    def leave(self, client: Client):
        self.cancel_queue(client)
        if client.watching:
            client.watching.remove_watcher(client)
        if client.room:
            client.room.remove(client)
        if client.tournament:
            client.tournament.remove(client)

    def _new_code(self) -> str:
        """A 4-character code that no room or tournament is using."""
        while True:
            code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
            if code not in self.rooms and code not in self.tournaments:
                return code

    def _new_room(self, size: int, mode: str, language: str, training=None) -> Room:
        code = self._new_code()
        room = Room(code, size, mode, language, self.settings, self.words[language],
                    on_close=self._close_room, on_finish=self._record_ranked, training=training)
        self.rooms[code] = room
        return room

    def _close_room(self, room: Room):
        """Called when a room ends. Safe to call more than once."""
        room.resolve()
        self.rooms.pop(room.code, None)
        for member in room.members.values():
            member.room = None
        for watcher in room.watchers.values():
            watcher.watching = None
        room.members.clear()
        room.watchers.clear()

    def _require_language(self, language: str):
        if language not in self.words:
            raise LobbyError("That language is not available")

    def _require_idle(self, client: Client):
        if client.room or client.queue_key or client.tournament:
            raise LobbyError("Leave your current room or queue first")

    def _require_room(self, client: Client) -> Room:
        if client.room is None:
            raise LobbyError("You are not in a room")
        return client.room
