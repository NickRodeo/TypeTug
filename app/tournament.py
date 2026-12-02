"""Single-elimination 1v1 tournament for 4 to 32 players. Each bracket match is an ordinary Room.

The bracket is padded up to the next power of two. Players who have no opponent in round 1 get a bye and
move straight on, so any number of players works: 20 players -> a 32-slot bracket where 4 matches are
played in round 1 and 12 players wait for round 2.
"""
import asyncio
import json
import random

from .client import Client
from .config import MAX_TOURNAMENT_SIZE, MIN_TOURNAMENT_SIZE
from .room import LobbyError


def bracket_size(players: int) -> int:
    """Smallest power of two that fits `players`."""
    size = 2
    while size < players:
        size *= 2
    return size


def first_round(ids):
    """Pair players for round 1. Every slot gets at least one player; the extra slots become byes."""
    slots = bracket_size(len(ids)) // 2
    return [{"a": ids[i], "b": ids[slots + i] if slots + i < len(ids) else None, "winner": None, "status": "waiting"}
            for i in range(slots)]


def next_round(winners):
    return [{"a": winners[i], "b": winners[i + 1], "winner": None, "status": "waiting"} for i in range(0, len(winners), 2)]


class Tournament:
    def __init__(self, code, capacity, language, settings, start_match, on_close):
        self.code = code
        self.capacity = capacity              # most players that may join (MIN_TOURNAMENT_SIZE..MAX_TOURNAMENT_SIZE)
        self.language = language
        self.settings = settings
        self.start_match = start_match        # callback: (client, client) -> Room
        self.on_close = on_close
        self.phase = "waiting"                # waiting -> running -> finished
        self.players: dict[str, Client] = {}  # players still connected
        self.names: dict[str, str] = {}       # everyone who ever joined, for the bracket
        self.avatars: dict[str, dict] = {}    # look of every player, so the bracket can show faces
        self.forfeited: set[str] = set()      # players who left after the start
        self.eliminated: list[str] = []       # players who lost a match, in the order they went out
        self.host_id = None
        self.rounds: list[list[dict]] = []    # each match: {"a": id, "b": id or None, "winner": id, "status": ...}
        self.rooms: dict[str, object] = {}    # room code -> Room, for matches that are (or were) live
        self.champion = None
        self.total_rounds = 0
        self._task = None

    # --- membership -------------------------------------------------------

    def add(self, client: Client):
        if self.phase != "waiting":
            raise LobbyError("The tournament has already started")
        if len(self.players) >= self.capacity:
            raise LobbyError("The tournament is full")
        self.players[client.id] = client
        self.names[client.id] = client.name
        self.avatars[client.id] = client.avatar
        client.tournament = self

    def remove(self, client: Client):
        client.tournament = None
        self.players.pop(client.id, None)
        if self.phase == "waiting":
            self.names.pop(client.id, None)
            self.avatars.pop(client.id, None)
            if self.host_id == client.id:
                self.host_id = next(iter(self.players), None)
        else:
            self.forfeited.add(client.id)     # the opponent advances
        if not self.players:
            if self._task:
                self._task.cancel()
            self.on_close(self)
        else:
            self.broadcast_state()

    # --- lifecycle --------------------------------------------------------

    def start_by(self, client: Client):
        if client.id != self.host_id:
            raise LobbyError("Only the host can start the tournament")
        if self.phase != "waiting":
            raise LobbyError("The tournament has already started")
        if not MIN_TOURNAMENT_SIZE <= len(self.players) <= self.capacity:
            raise LobbyError(f"The tournament needs at least {MIN_TOURNAMENT_SIZE} players")
        self.phase = "running"
        ids = list(self.players)
        random.shuffle(ids)
        self.total_rounds = bracket_size(len(ids)).bit_length() - 1
        self.rounds = [first_round(ids)]
        self.broadcast_state()
        self._task = asyncio.create_task(self._run())

    async def _run(self):
        try:
            while True:
                winners = await asyncio.gather(*(self._play(slot) for slot in self.rounds[-1]))
                if len(winners) == 1:
                    self.champion = winners[0]
                    break
                await asyncio.sleep(self.settings.tournament_break)
                self.rounds.append(next_round(list(winners)))
                self.broadcast_state()
            self.phase = "finished"
            self.broadcast_state()
        finally:
            self.on_close(self)

    async def _play(self, slot) -> str:
        """Plays one bracket match and returns the winner's id. Draws are replayed."""
        a, b = slot["a"], slot["b"]
        if b is None:                              # bye: nobody to play, move on
            slot["winner"], slot["status"] = a, "bye"
            self.broadcast_state()
            return a
        while True:
            if a in self.forfeited or b in self.forfeited:
                winner = b if a in self.forfeited else a
                break
            room = self.start_match(self.players[a], self.players[b])
            slot["status"] = "playing"
            slot["room"] = room.code           # lets other players in the tournament watch this match
            self.rooms[room.code] = room
            room.on_watchers_changed = self.broadcast_state
            self.broadcast_state()
            outcome = await room.done
            self.rooms.pop(room.code, None)
            if outcome in ("A", "B"):
                winner = a if outcome == "A" else b
                if winner in self.forfeited:      # left right after winning
                    winner = b if winner == a else a
                break
        loser = b if winner == a else a
        if loser not in self.eliminated:
            self.eliminated.append(loser)
        slot["winner"], slot["status"] = winner, "done"
        slot.pop("room", None)
        self.broadcast_state()
        return winner

    # --- spectating -------------------------------------------------------

    def is_live(self, room_code: str) -> bool:
        return any(slot.get("room") == room_code and slot["status"] == "playing"
                   for round_ in self.rounds for slot in round_)

    def live_rooms(self) -> list[str]:
        """Codes of the bracket matches that are being played right now, earliest slot first."""
        return [slot["room"] for round_ in self.rounds for slot in round_
                if slot["status"] == "playing" and slot.get("room") in self.rooms]

    # --- messaging --------------------------------------------------------

    def send_state(self, client: Client):
        client.send(self.state_message())

    def broadcast_state(self):
        text = json.dumps(self.state_message())
        for client in self.players.values():
            client.send_raw(text)

    def _slot_view(self, slot) -> dict:
        view = dict(slot)
        room = self.rooms.get(slot.get("room"))
        if room is not None:
            view["watching"] = len(room.watchers)      # how many people are spectating this match
        return view

    def state_message(self) -> dict:
        return {
            "type": "tournament_state",
            "code": self.code,
            "capacity": self.capacity,
            "min_players": MIN_TOURNAMENT_SIZE,
            "language": self.language,
            "host": self.host_id,
            "phase": self.phase,
            "players": [{"id": cid, "name": name, "avatar": self.avatars.get(cid)} for cid, name in self.names.items()],
            "total_rounds": self.total_rounds,
            "rounds": [[self._slot_view(slot) for slot in round_] for round_ in self.rounds],
            "eliminated": [*self.eliminated, *(cid for cid in self.forfeited if cid not in self.eliminated)],
            "champion": self.champion,
        }
