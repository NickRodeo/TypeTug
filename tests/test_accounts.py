import asyncio
import json
import os
import tempfile

import pytest

from app.accounts import Accounts, AccountError, expected_score, tier
from app.client import Client
from app.config import Settings
from app.lobby import Lobby
from app.words import WordService

FAST = Settings(countdown=0, match_duration=5, tick_rate=50, margin_per_player=40)
WORDS = {"en": WordService([f"word{chr(97 + i)}{chr(97 + j)}" for i in range(10) for j in range(10)])}


def new_accounts():
    return Accounts(os.path.join(tempfile.mkdtemp(), "test.db"))


def test_register_login_and_token_lookup():
    accounts = new_accounts()
    token = accounts.register("Budi_01", "secret123")
    assert accounts.user_for_token(token)["username"] == "Budi_01"
    assert accounts.user_for_token(accounts.login("budi_01", "secret123"))["username"] == "Budi_01"


def test_bad_credentials_are_rejected():
    accounts = new_accounts()
    accounts.register("budi", "secret123")
    for action in (lambda: accounts.register("BUDI", "secret123"),   # taken (case-insensitive)
                   lambda: accounts.register("x", "secret123"),      # too short
                   lambda: accounts.register("ani", "123"),          # weak password
                   lambda: accounts.login("budi", "wrong-password"),
                   lambda: accounts.login("nobody", "secret123")):
        with pytest.raises(AccountError):
            action()
    assert accounts.user_for_token("not-a-token") is None


def test_rating_changes_only_the_played_format():
    accounts = new_accounts()
    a = accounts.user_for_token(accounts.register("alice", "secret123"))["id"]
    b = accounts.user_for_token(accounts.register("bobby", "secret123"))["id"]
    result = accounts.apply_result(1, [a], [b], "A")
    assert result[a]["delta"] == 16 and result[b]["delta"] == -16     # equal ratings: K/2
    assert accounts.ratings(a)[1]["points"] == 1016
    assert accounts.ratings(a)[2]["points"] == 1000                   # 2v2 untouched
    assert accounts.ratings(b)[1]["losses"] == 1
    assert [row["username"] for row in accounts.leaderboard(1)] == ["alice", "bobby"]
    assert accounts.leaderboard(2) == []


def test_draw_moves_no_points_when_equal():
    accounts = new_accounts()
    a = accounts.user_for_token(accounts.register("alice", "secret123"))["id"]
    b = accounts.user_for_token(accounts.register("bobby", "secret123"))["id"]
    assert accounts.apply_result(1, [a], [b], "draw")[a]["delta"] == 0


def test_underdog_gains_more():
    assert expected_score(800, 1200) < 0.1
    assert tier(1000) == "Silver" and tier(1600) == "Diamond" and tier(100) == "Bronze"


def test_ranked_match_updates_ratings_and_reports_mvp():
    async def scenario():
        accounts = new_accounts()
        lobby = Lobby(FAST, WORDS, accounts)
        clients = []
        for name in ("alice", "bobby"):
            user = accounts.user_for_token(accounts.register(name, "secret123"))
            client = Client(name, FAST, user["id"])
            lobby.connect(client)
            lobby.enqueue(client, 1, "en")
            clients.append(client)
        await asyncio.sleep(0.2)
        messages = []
        while not clients[0].outbox.empty():
            messages.append(json.loads(clients[0].outbox.get_nowait()))
        start = next(m for m in messages if m["type"] == "match_start")
        for word in start["words"][:10]:                 # only the first player types
            lobby.submit_word(clients[0], word)
        await asyncio.sleep(0.2)
        end = None
        while not clients[0].outbox.empty():
            message = json.loads(clients[0].outbox.get_nowait())
            end = message if message["type"] == "match_end" else end
        assert end["reason"] == "rope" and end["mvp"] == clients[0].id
        assert end["ratings"][clients[0].id]["delta"] == 16
        assert end["ratings"][clients[1].id]["delta"] == -16
    asyncio.run(scenario())


def test_second_connection_of_an_account_replaces_the_first():
    async def scenario():
        lobby = Lobby(FAST, WORDS)
        closed = []
        first = lobby.connect(Client("a", FAST, user_id=1))
        first.kick = lambda: closed.append(True)
        second = lobby.connect(Client("a", FAST, user_id=1))
        assert second is first and closed == [True] and first.generation == 1
        assert lobby.stats()["clients"] == 1
    asyncio.run(scenario())
