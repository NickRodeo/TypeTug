"""Single-elimination 1v1 tournament. Each bracket match is an ordinary Room."""
import asyncio
import json
import random

from .client import Client
from .room import LobbyError


class Tournament:
    def __init__(self, code, capacity, language, settings, start_match, on_close):
        self.code = code
        self.capacity = capacity              # 4 or 8 players
        self.language = language
        self.settings = settings
        self.start_match = start_match        # callback: (client, client) -> Room
        self.on_close = on_close
        self.phase = "waiting"                # waiting -> running -> finished
        self.players: dict[str, Client] = {}  # players still connected
        self.names: dict[str, str] = {}       # everyone who ever joined, for the bracket
        self.forfeited: set[str] = set()      # players who left after the start
        self.host_id = None
        self.rounds: list[list[dict]] = []    # each match: {"a": id, "b": id, "winner": id, "status": ...}
        self.champion = None
        self._task = None

    # --- membership -------------------------------------------------------

    def add(self, client: Client):
        if self.phase != "waiting":
            raise LobbyError("The tournament has already started")
        if len(self.players) >= self.capacity:
            raise LobbyError("The tournament is full")
        self.players[client.id] = client
        self.names[client.id] = client.name
        client.tournament = self

    def remove(self, client: Client):
        client.tournament = None
        self.players.pop(client.id, None)
        if self.phase == "waiting":
            self.names.pop(client.id, None)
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
        if self.phase != "waiting" or len(self.players) != self.capacity:
            raise LobbyError(f"The tournament needs exactly {self.capacity} players")
        self.phase = "running"
        ids = list(self.players)
        random.shuffle(ids)
        self.rounds = [self._pair(ids)]
        self.broadcast_state()
        self._task = asyncio.create_task(self._run())

    @staticmethod
    def _pair(ids):
        return [{"a": ids[i], "b": ids[i + 1], "winner": None, "status": "waiting"} for i in range(0, len(ids), 2)]

    async def _run(self):
        try:
            while True:
                winners = await asyncio.gather(*(self._play(slot) for slot in self.rounds[-1]))
                if len(winners) == 1:
                    self.champion = winners[0]
                    break
                await asyncio.sleep(self.settings.tournament_break)
                self.rounds.append(self._pair(list(winners)))
                self.broadcast_state()
            self.phase = "finished"
            self.broadcast_state()
        finally:
            self.on_close(self)

    async def _play(self, slot) -> str:
        """Plays one bracket match and returns the winner's id. Draws are replayed."""
        a, b = slot["a"], slot["b"]
        while True:
            if a in self.forfeited or b in self.forfeited:
                winner = b if a in self.forfeited else a
                break
            room = self.start_match(self.players[a], self.players[b])
            slot["status"] = "playing"
            slot["room"] = room.code           # lets other players in the tournament watch this match
            self.broadcast_state()
            outcome = await room.done
            if outcome in ("A", "B"):
                winner = a if outcome == "A" else b
                if winner in self.forfeited:      # left right after winning
                    winner = b if winner == a else a
                break
        slot["winner"], slot["status"] = winner, "done"
        self.broadcast_state()
        return winner

    # --- messaging --------------------------------------------------------

    def is_live(self, room_code: str) -> bool:
        return any(slot.get("room") == room_code and slot["status"] == "playing"
                   for round_ in self.rounds for slot in round_)

    def send_state(self, client: Client):
        client.send(self.state_message())

    def broadcast_state(self):
        text = json.dumps(self.state_message())
        for client in self.players.values():
            client.send_raw(text)

    def state_message(self) -> dict:
        return {
            "type": "tournament_state",
            "code": self.code,
            "capacity": self.capacity,
            "language": self.language,
            "host": self.host_id,
            "phase": self.phase,
            "players": [{"id": cid, "name": name} for cid, name in self.names.items()],
            "rounds": self.rounds,
            "champion": self.champion,
        }
