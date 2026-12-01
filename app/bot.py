"""Practice opponents for training mode.

A bot is not a connection: it is a small asyncio task that "types" the same words as the human
player, at a chosen speed, through the same Match.submit() the real players use. The server stays
the only authority on the rope, so a bot is held to exactly the same rules as everybody else.
"""
import asyncio
import random
from dataclasses import dataclass

BOT_ID = "bot"
SOLO = "solo"          # practice without an opponent


@dataclass(frozen=True)
class BotLevel:
    label: str
    words_per_minute: int
    accuracy: float        # chance that a word is typed correctly; otherwise the bot skips it


BOT_LEVELS = {
    "easy": BotLevel("Easy bot", 25, 0.97),
    "normal": BotLevel("Normal bot", 45, 0.95),
    "hard": BotLevel("Hard bot", 70, 0.93),
    "insane": BotLevel("Insane bot", 100, 0.92),
}


def seconds_for_word(word: str, level: BotLevel, rng: random.Random) -> float:
    """Typing time for one word plus its space, with some human variation.

    One "word" in a wpm figure is 5 characters, so a bot at W wpm types W * 5 / 60 characters per second."""
    characters = len(word) + 1
    return characters * 12 / level.words_per_minute * rng.uniform(0.75, 1.25)


async def run_bot(match, level: BotLevel, rng: random.Random, bot_id: str = BOT_ID):
    """Type the match's words one after another until the match is over."""
    for word in match.words:
        await asyncio.sleep(seconds_for_word(word, level, rng))
        if match.winner is not None:
            return
        if rng.random() < level.accuracy:
            match.submit(bot_id, word)
        else:
            match.typo(bot_id)
            match.skip(bot_id)
