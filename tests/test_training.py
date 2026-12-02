import asyncio
import json
import random

import pytest

from app.bot import BOT_LEVELS, seconds_for_word
from app.client import Client
from app.config import Settings
from app.lobby import Lobby
from app.room import LobbyError
from app.words import WordService

FAST = Settings(countdown=0, match_duration=0.5, tick_rate=50, reconnect_grace=0)
WORDS = {"en": WordService([f"word{chr(97 + i)}{chr(97 + j)}" for i in range(10) for j in range(10)])}


def drain(client):
    messages = []
    while not client.outbox.empty():
        messages.append(json.loads(client.outbox.get_nowait()))
    return messages


def test_bot_speed_matches_its_words_per_minute():
    rng = random.Random(1)
    level = BOT_LEVELS["normal"]                                   # 45 wpm = 3.75 characters per second
    seconds = [seconds_for_word("abcde", level, rng) for _ in range(2000)]
    average = sum(seconds) / len(seconds)
    assert abs(average - 6 / 3.75) < 0.05


def test_harder_bots_type_faster():
    speeds = [BOT_LEVELS[name].words_per_minute for name in ("easy", "normal", "hard", "insane")]
    assert speeds == sorted(speeds)


def test_training_against_a_bot_runs_a_full_match():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        player = Client("Ann", FAST)
        lobby.connect(player)
        lobby.start_training(player, "en", "insane")
        await asyncio.sleep(0.9)
        messages = drain(player)
        start = next(m for m in messages if m["type"] == "match_start")
        assert start["mode"] == "training" and not start["ranked"]
        assert {p["team"] for p in start["players"]} == {"A", "B"}
        assert any(p["id"] == "bot" for p in start["players"])
        assert messages[-1]["type"] == "match_end" and messages[-1]["ratings"] == {}
        assert lobby.stats()["rooms"] == 0
    asyncio.run(scenario())


def test_solo_training_has_no_opponent_and_no_rope_win():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        player = Client("Ann", FAST)
        lobby.connect(player)
        lobby.start_training(player, "en", "solo")
        await asyncio.sleep(0.2)
        room = player.room
        assert [p["id"] for p in room.player_list()] == [player.id]
        for word in room.match.words:                             # far more than even the long solo rope margin
            room.submit_word(player, word)
        assert room.match.rope == 1.0 and not room.match.update()
        await asyncio.sleep(0.6)
        assert drain(player)[-1]["type"] == "match_end"
    asyncio.run(scenario())


def test_leaving_training_closes_the_room():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        player = Client("Ann", Settings(countdown=0, match_duration=30, tick_rate=50, reconnect_grace=0))
        lobby.connect(player)
        lobby.start_training(player, "en", "easy", 30)
        await asyncio.sleep(0.1)
        assert lobby.stats()["rooms"] == 1
        lobby.leave(player)
        await asyncio.sleep(0.05)
        assert lobby.stats()["rooms"] == 0
    asyncio.run(scenario())


def test_training_needs_an_idle_player_and_a_known_level():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        player = Client("Ann", FAST)
        lobby.connect(player)
        with pytest.raises(LobbyError):
            lobby.start_training(player, "en", "godlike")
        lobby.start_training(player, "en", "easy")
        with pytest.raises(LobbyError):
            lobby.start_training(player, "en", "easy")
        lobby.leave(player)
    asyncio.run(scenario())


def test_going_back_over_the_network_path():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        player = Client("Ann", Settings(countdown=0, match_duration=30, tick_rate=50, reconnect_grace=0))
        lobby.connect(player)
        lobby.start_training(player, "en", "solo")
        await asyncio.sleep(0.1)
        match = player.room.match
        first = match.words[0]
        lobby.skip_word(player)
        lobby.back_word(player)
        lobby.submit_word(player, first)
        assert match.position(player.id) == 1 and match.rope > 0
        lobby.leave(player)
    asyncio.run(scenario())


# --- chat ----------------------------------------------------------------------------------------

def chats(client):
    return [m for m in drain(client) if m["type"] == "chat"]


def test_chat_reaches_everyone_in_the_room_and_is_cleaned_up():
    async def scenario():
        slow = Settings(countdown=0, match_duration=30, tick_rate=50, reconnect_grace=0)
        lobby = Lobby(slow, WORDS)
        ann, bob = Client("Ann", slow), Client("Bob", slow)
        for client in (ann, bob):
            lobby.connect(client)
        lobby.create_room(ann, 1, "en")
        lobby.join_room(bob, ann.room.code)
        lobby.choose_team(ann, "A")
        lobby.choose_team(bob, "B")
        lobby.start_room(ann)
        await asyncio.sleep(0.1)
        drain(ann), drain(bob)
        lobby.chat(ann, "  too\x00   slow!  ")
        for client in (ann, bob):
            [message] = chats(client)
            assert message["text"] == "too slow!" and message["name"] == "Ann" and message["team"] == "A"
        lobby.chat(ann, "again right away")                 # faster than the allowed rate: dropped
        assert chats(bob) == []
        lobby.leave(ann), lobby.leave(bob)
    asyncio.run(scenario())


def test_chat_is_ignored_from_people_outside_the_room():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        stranger = Client("Zed", FAST)
        lobby.connect(stranger)
        lobby.chat(stranger, "hello")                       # not in a room: nothing happens, no error
    asyncio.run(scenario())


def test_training_bot_answers_back():
    async def scenario():
        slow = Settings(countdown=0, match_duration=30, tick_rate=50, reconnect_grace=0)
        lobby = Lobby(slow, WORDS)
        player = Client("Ann", slow)
        lobby.connect(player)
        lobby.start_training(player, "en", "easy")
        await asyncio.sleep(0.1)
        drain(player)
        lobby.chat(player, "you are slow")
        assert [m["from"] for m in chats(player)] == [player.id]
        await asyncio.sleep(2.3)                           # the bot answers after one to two seconds
        assert [m["from"] for m in chats(player)] == ["bot"]
        lobby.leave(player)
    asyncio.run(scenario())
