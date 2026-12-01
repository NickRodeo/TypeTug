import asyncio
import json

from app.client import Client
from app.config import Settings
from app.lobby import Lobby
from app.words import WordService
from tests.test_tournament import LONG, player

WORDS = {"en": WordService([f"word{chr(97 + i)}{chr(97 + j)}" for i in range(10) for j in range(10)])}
SETTINGS = Settings(countdown=0, match_duration=5, tick_rate=50, margin_per_player=1000, reconnect_grace=0.3)


def drain(client):
    messages = []
    while not client.outbox.empty():
        messages.append(json.loads(client.outbox.get_nowait()))
    return messages


def test_player_can_reconnect_into_a_running_match():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        a = lobby.connect(Client("a", SETTINGS, user_id=1))
        b = lobby.connect(Client("b", SETTINGS, user_id=2))
        lobby.enqueue(a, 1, "en")
        lobby.enqueue(b, 1, "en")
        await asyncio.sleep(0.1)
        words = next(m for m in drain(a) if m["type"] == "match_start")["words"]
        lobby.submit_word(a, words[0])
        generation = a.generation
        lobby.disconnect(a, generation)                       # the connection drops
        assert a.room is not None and not a.connected         # but the player is still in the match

        again = lobby.connect(Client("a", SETTINGS, user_id=1))
        assert again is a and a.connected and a.generation == generation + 1
        lobby.resync(a)
        messages = drain(a)
        start = next(m for m in messages if m["type"] == "match_start")
        assert start["resume_index"] == 1                     # carries on from the second word
        assert any(m["type"] == "tick" for m in messages)

        lobby.disconnect(a, generation)                       # the OLD connection closing late is ignored
        assert a.connected
        await asyncio.sleep(0.5)                              # the grace period passes, the player stays
        assert a.room is not None
    asyncio.run(scenario())


def test_player_who_does_not_return_is_removed_after_the_grace_period():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        host = lobby.connect(Client("host", SETTINGS, user_id=1))
        lobby.create_room(host, 1, "en")
        lobby.disconnect(host, host.generation)
        assert lobby.stats()["rooms"] == 1                    # still waiting for them
        await asyncio.sleep(0.5)
        assert lobby.stats() == {"clients": 0, "rooms": 0, "tournaments": 0, "queued": 0}
    asyncio.run(scenario())


def test_eliminated_player_can_watch_the_final():
    async def scenario():
        lobby = Lobby(LONG, WORDS)
        clients = [lobby.connect(Client(f"p{i}", LONG)) for i in range(4)]
        lobby.create_tournament(clients[0], 4, "en")
        code = next(iter(lobby.tournaments))
        for client in clients[1:]:
            lobby.join_room(client, code)
        seen = {}
        bots = [asyncio.create_task(player(lobby, c, skill, {}, seen)) for skill, c in enumerate(clients)]
        lobby.start_tournament(clients[0])
        tournament = lobby.tournaments[code]
        watcher = None
        for _ in range(400):                                  # wait until the final is running
            await asyncio.sleep(0.01)
            if len(tournament.rounds) == 2 and tournament.rounds[1][0]["status"] == "playing":
                final = tournament.rounds[1][0]
                watcher = next(c for c in clients if c.id not in (final["a"], final["b"]))
                lobby.watch(watcher, final["room"])
                break
        assert watcher is not None
        await asyncio.sleep(0.8)
        for bot in bots:
            bot.cancel()
        types = seen[watcher.name]
        assert "match_start" in types and "match_end" in types
        assert watcher.watching is None                       # the room closed, spectating ended
    asyncio.run(scenario())
