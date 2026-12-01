"""Application settings.

Every value can be overridden with an environment variable
of the same name in upper case, e.g. MATCH_DURATION=90.
"""
import os
from dataclasses import dataclass, fields

MAX_TEAM_SIZE = 5  # biggest supported format is 5v5
MIN_TOURNAMENT_SIZE = 4    # a bracket needs at least this many players to start
MAX_TOURNAMENT_SIZE = 32   # and never holds more than this many

# How many options each part of a character has (the frontend lists in character.js must match these numbers).
AVATAR_CHOICES = {"skin": 6, "hair": 9, "hair_color": 8, "face": 5, "hat": 8, "jersey": 8, "accessory": 6, "effect": 5}
DEFAULT_AVATAR = dict.fromkeys(AVATAR_CHOICES, 0)


@dataclass(frozen=True)
class Settings:
    tick_rate: int = 20                  # state broadcasts per second
    match_duration: float = 60.0         # seconds
    countdown: int = 3                   # seconds before a match starts
    word_languages: str = "en,id"        # comma-separated wordfreq language codes
    word_min_length: int = 3
    word_max_length: int = 10
    words_per_match: int = 300
    margin_per_player: int = 120         # characters of lead needed to win, per player on a team (longer rope = longer match)
    max_messages_per_second: int = 30    # per-client rate limit
    heartbeat_interval: float = 10.0     # seconds between WebSocket pings
    outbox_size: int = 64                # max queued outgoing messages per client
    reconnect_grace: float = 30.0        # seconds a dropped player has to come back to their match
    tournament_break: float = 5.0        # seconds between tournament rounds
    database_path: str = "tugtype.db"    # SQLite file for accounts and ratings

    @classmethod
    def from_env(cls) -> "Settings":
        values = {}
        for field in fields(cls):
            raw = os.getenv(field.name.upper())
            if raw is not None:
                values[field.name] = field.type(raw)
        return cls(**values)
