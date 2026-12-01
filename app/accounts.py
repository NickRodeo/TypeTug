"""User accounts, login sessions and per-format ranked ratings (SQLite)."""
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from contextlib import contextmanager

from .config import AVATAR_CHOICES, DEFAULT_AVATAR

START_POINTS = 1000
K_FACTOR = 32                      # how many points one match can move
USERNAME = re.compile(r"^[A-Za-z0-9_]{3,16}$")
TIERS = [(1500, "Diamond"), (1300, "Platinum"), (1100, "Gold"), (900, "Silver"), (0, "Bronze")]

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE COLLATE NOCASE NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS ratings (
    user_id INTEGER NOT NULL REFERENCES users(id),
    size INTEGER NOT NULL,
    points INTEGER NOT NULL DEFAULT 1000,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, size));
"""


class AccountError(Exception):
    """A problem with the request (bad password, name taken). The message is shown to the user."""


def clean_avatar(saved: dict) -> dict:
    """Merge a saved avatar with the defaults and drop anything that is out of range (old looks, bad data)."""
    avatar = dict(DEFAULT_AVATAR)
    if "skin" not in saved:                      # saved with the old character maker: start fresh with the new one
        return avatar
    for part, count in AVATAR_CHOICES.items():
        value = saved.get(part)
        if isinstance(value, int) and 0 <= value < count:
            avatar[part] = value
    return avatar


def tier(points: int) -> str:
    return next(name for floor, name in TIERS if points >= floor)


def expected_score(own: float, other: float) -> float:
    """Elo: chance (0..1) that a side rated `own` beats a side rated `other`."""
    return 1 / (1 + 10 ** ((other - own) / 400))


def _hash(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}:{digest.hex()}"


def _verify(password: str, stored: str) -> bool:
    salt_hex, _ = stored.split(":")
    return hmac.compare_digest(_hash(password, bytes.fromhex(salt_hex)), stored)


class Accounts:
    """All methods are blocking. Call them with asyncio.to_thread from async code."""

    def __init__(self, path: str):
        self.path = path
        with self._db() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            with db:               # commit on success, roll back on error
                yield db
        finally:
            db.close()

    # --- accounts ---------------------------------------------------------

    def register(self, username: str, password: str) -> str:
        if not USERNAME.match(username):
            raise AccountError("Username must be 3-16 letters, numbers or underscores")
        if not 6 <= len(password) <= 64:
            raise AccountError("Password must be 6-64 characters")
        try:
            with self._db() as db:
                cursor = db.execute(
                    "INSERT INTO users (username, password_hash, avatar) VALUES (?, ?, ?)",
                    (username, _hash(password), json.dumps(DEFAULT_AVATAR)))
                return self._new_session(db, cursor.lastrowid)
        except sqlite3.IntegrityError:
            raise AccountError("That username is taken") from None

    def login(self, username: str, password: str) -> str:
        with self._db() as db:
            row = db.execute("SELECT id, password_hash FROM users WHERE username = ?", (username,)).fetchone()
            if row is None or not _verify(password, row["password_hash"]):
                raise AccountError("Wrong username or password")
            return self._new_session(db, row["id"])

    def user_for_token(self, token: str):
        with self._db() as db:
            row = db.execute(
                "SELECT users.id, username, avatar FROM sessions JOIN users ON users.id = user_id WHERE token = ?",
                (token,)).fetchone()
        return None if row is None else {"id": row["id"], "username": row["username"], "avatar": clean_avatar(json.loads(row["avatar"]))}

    def set_avatar(self, user_id: int, avatar: dict):
        with self._db() as db:
            db.execute("UPDATE users SET avatar = ? WHERE id = ?", (json.dumps(avatar), user_id))

    @staticmethod
    def _new_session(db, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        db.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, user_id))
        return token

    # --- ranked -----------------------------------------------------------

    def ratings(self, user_id: int) -> dict:
        """The player's rating in every format (1v1 to 5v5)."""
        result = {size: {"points": START_POINTS, "wins": 0, "losses": 0, "tier": tier(START_POINTS)} for size in range(1, 6)}
        with self._db() as db:
            for row in db.execute("SELECT size, points, wins, losses FROM ratings WHERE user_id = ?", (user_id,)):
                result[row["size"]] = {"points": row["points"], "wins": row["wins"], "losses": row["losses"], "tier": tier(row["points"])}
        return result

    def apply_result(self, size: int, team_a: list, team_b: list, winner: str) -> dict:
        """Update ratings for one format only. Returns {user_id: new rating info}."""
        if not team_a or not team_b:
            return {}
        everyone = team_a + team_b
        with self._db() as db:
            for user_id in everyone:
                db.execute("INSERT OR IGNORE INTO ratings (user_id, size) VALUES (?, ?)", (user_id, size))
            points = {u: db.execute("SELECT points FROM ratings WHERE user_id = ? AND size = ?", (u, size)).fetchone()[0] for u in everyone}
            average = lambda team: sum(points[u] for u in team) / len(team)
            score_a = {"A": 1, "B": 0}.get(winner, 0.5)
            delta = round(K_FACTOR * (score_a - expected_score(average(team_a), average(team_b))))
            results = {}
            for team, side in ((team_a, "A"), (team_b, "B")):
                sign = 1 if side == "A" else -1
                won, lost = int(winner == side), int(winner in ("A", "B") and winner != side)
                for user_id in team:
                    db.execute("UPDATE ratings SET points = MAX(0, points + ?), wins = wins + ?, losses = losses + ? WHERE user_id = ? AND size = ?",
                               (sign * delta, won, lost, user_id, size))
                    row = db.execute("SELECT points, wins, losses FROM ratings WHERE user_id = ? AND size = ?", (user_id, size)).fetchone()
                    results[user_id] = {"points": row["points"], "wins": row["wins"], "losses": row["losses"],
                                        "delta": row["points"] - points[user_id], "tier": tier(row["points"])}
            return results

    def leaderboard(self, size: int, limit: int = 20) -> list:
        with self._db() as db:
            rows = db.execute(
                "SELECT username, points, wins, losses FROM ratings JOIN users ON users.id = user_id "
                "WHERE size = ? ORDER BY points DESC, wins DESC LIMIT ?", (size, limit)).fetchall()
        return [{"username": r["username"], "points": r["points"], "wins": r["wins"], "losses": r["losses"], "tier": tier(r["points"])} for r in rows]
