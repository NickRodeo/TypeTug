import asyncio
import json

from app.client import Client
from app.config import Settings
from app.lobby import Lobby
from app.room import LobbyError
from app.words import WordService
import pytest

SETTINGS = Settings(countdown=0, match_duration=0.3, tick_rate=50, margin_per_player=10, tournament_break=0.05, reconnect_grace=0)
LONG = Settings(countdown=0, match_duration=0.5, tick_rate=50, margin_per_player=100, tournament_break=0.05, reconnect_grace=0)
WORDS = {"en": WordService([f"word{chr(97 + i)}{chr(97 + j)}" for i in range(10) for j in range(10)])}


async def player(lobby, client, skill, log, seen=None):
    """A bot: reads its messages and types `skill` words when a match starts. Higher skill always wins."""
    while True:
        await asyncio.sleep(0.01)
        while not client.outbox.empty():
            message = json.loads(client.outbox.get_nowait())
            log[client.name] = message if message["type"] == "tournament_state" else log.get(client.name)
            if seen is not None:
                seen.setdefault(client.name, []).append(message["type"])
            if message["type"] == "match_start":
                for word in message["words"][:skill]:
                    lobby.submit_word(client, word)


def test_four_player_tournament_crowns_the_best_player():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        clients = [Client(f"p{i}", SETTINGS) for i in range(4)]
        for client in clients:
            lobby.connect(client)
        lobby.create_tournament(clients[0], 4, "en")
        code = json.loads(clients[0].outbox.get_nowait())["code"]
        with pytest.raises(LobbyError):
            lobby.start_tournament(clients[0])             # not full yet
        for client in clients[1:]:
            lobby.join_room(client, code)                  # same join box as private rooms
        log = {}
        bots = [asyncio.create_task(player(lobby, c, skill, log)) for skill, c in enumerate(clients)]
        lobby.start_tournament(clients[0])
        for _ in range(300):
            await asyncio.sleep(0.02)
            if lobby.stats()["tournaments"] == 0:
                break
        await asyncio.sleep(0.1)                           # let the bots read the final message
        for bot in bots:
            bot.cancel()
        final = log["p0"]
        assert final["phase"] == "finished" and final["champion"] == clients[3].id
        assert [len(r) for r in final["rounds"]] == [2, 1]
        assert lobby.stats() == {"clients": 4, "rooms": 0, "tournaments": 0, "queued": 0}
    asyncio.run(scenario())


def test_leaving_player_forfeits_and_empty_tournament_closes():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        host = Client("host", SETTINGS)
        lobby.connect(host)
        lobby.create_tournament(host, 4, "en")
        assert lobby.stats()["tournaments"] == 1
        lobby.disconnect(host)
        assert lobby.stats()["tournaments"] == 0
    asyncio.run(scenario())
