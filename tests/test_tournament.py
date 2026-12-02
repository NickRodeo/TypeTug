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


# --- brackets of any size ---------------------------------------------------------------

from app.tournament import bracket_size, first_round  # noqa: E402


@pytest.mark.parametrize("count", range(4, 33))
def test_first_round_fits_every_player_exactly_once(count):
    ids = [f"p{i}" for i in range(count)]
    slots = first_round(ids)
    assert len(slots) == bracket_size(count) // 2
    placed = [x for slot in slots for x in (slot["a"], slot["b"]) if x]
    assert sorted(placed) == sorted(ids)                      # nobody lost, nobody twice
    assert all(slot["a"] for slot in slots)                   # a slot never starts empty
    byes = sum(1 for slot in slots if slot["b"] is None)
    assert byes == bracket_size(count) - count                # exactly the missing players become byes


def test_twenty_players_get_twelve_byes_in_a_32_slot_bracket():
    slots = first_round([f"p{i}" for i in range(20)])
    assert len(slots) == 16
    assert sum(1 for slot in slots if slot["b"] is None) == 12


def test_twenty_player_tournament_plays_all_five_rounds():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        clients = [Client(f"p{i}", SETTINGS) for i in range(20)]
        for client in clients:
            lobby.connect(client)
        lobby.create_tournament(clients[0], 20, "en")
        code = json.loads(clients[0].outbox.get_nowait())["code"]
        for client in clients[1:]:
            lobby.join_room(client, code)
        log = {}
        bots = [asyncio.create_task(player(lobby, c, skill, log)) for skill, c in enumerate(clients)]
        lobby.start_tournament(clients[0])
        for _ in range(600):
            await asyncio.sleep(0.02)
            if lobby.stats()["tournaments"] == 0:
                break
        await asyncio.sleep(0.1)
        for bot in bots:
            bot.cancel()
        final = log["p0"]
        assert final["phase"] == "finished" and final["champion"] == clients[19].id
        assert [len(r) for r in final["rounds"]] == [16, 8, 4, 2, 1]
        assert sum(1 for slot in final["rounds"][0] if slot["status"] == "bye") == 12
        assert len(final["eliminated"]) == 19                 # everyone except the champion went out
        assert lobby.stats()["rooms"] == 0
    asyncio.run(scenario())


def test_tournament_rejects_a_21st_player_and_bad_sizes():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        clients = [Client(f"p{i}", SETTINGS) for i in range(21)]
        for client in clients:
            lobby.connect(client)
        with pytest.raises(LobbyError):
            lobby.create_tournament(clients[0], 3, "en")
        with pytest.raises(LobbyError):
            lobby.create_tournament(clients[0], 33, "en")
        lobby.create_tournament(clients[0], 20, "en")
        code = json.loads(clients[0].outbox.get_nowait())["code"]
        for client in clients[1:20]:
            lobby.join_room(client, code)
        with pytest.raises(LobbyError, match="full"):
            lobby.join_room(clients[20], code)
    asyncio.run(scenario())


def test_host_can_start_with_fewer_players_than_capacity():
    async def scenario():
        lobby = Lobby(SETTINGS, WORDS)
        clients = [Client(f"p{i}", SETTINGS) for i in range(5)]
        for client in clients:
            lobby.connect(client)
        lobby.create_tournament(clients[0], 20, "en")
        code = json.loads(clients[0].outbox.get_nowait())["code"]
        for client in clients[1:]:
            lobby.join_room(client, code)
        log = {}
        bots = [asyncio.create_task(player(lobby, c, skill, log)) for skill, c in enumerate(clients)]
        lobby.start_tournament(clients[0])
        for _ in range(400):
            await asyncio.sleep(0.02)
            if lobby.stats()["tournaments"] == 0:
                break
        await asyncio.sleep(0.1)
        for bot in bots:
            bot.cancel()
        assert log["p0"]["champion"] == clients[4].id         # 5 players: 3 byes, still a proper bracket
        assert [len(r) for r in log["p0"]["rounds"]] == [4, 2, 1]
    asyncio.run(scenario())


# --- spectating ---------------------------------------------------------------------------

SLOW = Settings(countdown=0, match_duration=3, tick_rate=20, margin_per_player=100, tournament_break=0.05, reconnect_grace=0)


def drain(client):
    messages = []
    while not client.outbox.empty():
        messages.append(json.loads(client.outbox.get_nowait()))
    return messages


async def running_tournament(count):
    """Starts a tournament whose matches stay live for a few seconds. Returns (lobby, clients, state)."""
    lobby = Lobby(SLOW, WORDS)
    clients = [Client(f"p{i}", SLOW) for i in range(count)]
    for client in clients:
        lobby.connect(client)
    lobby.create_tournament(clients[0], 8, "en")
    code = json.loads(clients[0].outbox.get_nowait())["code"]
    for client in clients[1:]:
        lobby.join_room(client, code)
    lobby.start_tournament(clients[0])
    await asyncio.sleep(0.15)
    tournament = clients[0].tournament
    return lobby, clients, tournament


def test_players_without_a_match_can_watch_and_stay_in_the_tournament():
    async def scenario():
        lobby, clients, tournament = await running_tournament(6)    # 8-slot bracket: 2 real matches, 2 byes
        try:
            idle = [c for c in clients if c.room is None]
            assert len(idle) == 2
            watcher = idle[0]
            live = tournament.live_rooms()
            assert len(live) == 2
            drain(watcher)
            lobby.watch(watcher, live[0])
            messages = drain(watcher)
            assert {"match_start", "tick"} <= {m["type"] for m in messages}       # caught up on the running match
            assert watcher.watching is lobby.rooms[live[0]]
            assert any(m["type"] == "spectators" and m["count"] == 1 for m in messages)
            state = [m for m in drain(idle[1]) if m["type"] == "tournament_state"][-1]
            assert [slot.get("watching") for r in state["rounds"] for slot in r if slot.get("room") == live[0]] == [1]

            lobby.unwatch(watcher)                                  # regression: used to kick the player out
            assert watcher.watching is None and watcher.tournament is tournament and watcher.id in tournament.players

            lobby.watch(watcher, live[0])                           # and they can watch again afterwards
            lobby.watch_next(watcher)                               # jump to the other live match
            assert watcher.watching is lobby.rooms[live[1]]
            lobby.watch_next(watcher)                               # and back: it always moves to a match you are not watching
            assert watcher.watching is lobby.rooms[live[0]]
        finally:
            for client in clients:
                lobby.disconnect(client)
    asyncio.run(scenario())


def test_playing_members_cannot_watch_and_outsiders_cannot_watch_at_all():
    async def scenario():
        lobby, clients, tournament = await running_tournament(6)
        try:
            playing = next(c for c in clients if c.room)
            with pytest.raises(LobbyError):
                lobby.watch(playing, tournament.live_rooms()[0])
            outsider = Client("outsider", SLOW)
            lobby.connect(outsider)
            with pytest.raises(LobbyError):
                lobby.watch(outsider, tournament.live_rooms()[0])
        finally:
            for client in clients:
                lobby.disconnect(client)
    asyncio.run(scenario())
