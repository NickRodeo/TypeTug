"""Word generation.

Words are never hardcoded in the source. A frequency-ranked dictionary (wordfreq) is loaded once at
startup, cleaned, and sampled randomly for every match. A word only makes it into the pool when:

  1. it is plain lowercase ASCII letters in the configured length range,
  2. a real dictionary for that language also knows it (app/data/dictionary_<lang>.txt). This removes
     first names, places, brands, chat slang and, for Indonesian, English words that wordfreq mixes in,
  3. it is not on the blocklist (app/data/blocklist.txt): profanity, sexual and insulting words.
"""
import random
from pathlib import Path


def load_wordlist(path: Path):
    """Read a one-word-per-line file. '#' lines are comments. A missing file means 'no list'."""
    if not path.exists():
        return None
    return frozenset(line.strip().lower() for line in path.read_text().splitlines()
                     if line.strip() and not line.startswith("#"))


class Blocklist:
    """Exact words plus stems. A line starting with '*' blocks every word that contains the stem."""

    def __init__(self, entries=()):
        entries = {entry.strip().lower() for entry in entries if entry.strip()}
        self.words = frozenset(e for e in entries if not e.startswith("*"))
        self.stems = tuple(sorted(e[1:] for e in entries if e.startswith("*") and len(e) > 4))

    def __contains__(self, word: str) -> bool:
        return word in self.words or any(stem in word for stem in self.stems)

    def __bool__(self):
        return bool(self.words or self.stems)


def load_blocklist(path: Path) -> Blocklist:
    return Blocklist(load_wordlist(path) or ())


def filter_words(candidates, min_length, max_length, blocklist=frozenset(), dictionary=None):
    """Keep only plain lowercase words that are easy to type, real, and safe to show."""
    if not isinstance(blocklist, Blocklist):
        blocklist = Blocklist(blocklist)
    return [
        word for word in candidates
        if word.isascii() and word.isalpha() and word == word.lower()
        and min_length <= len(word) <= max_length
        and (dictionary is None or word in dictionary)
        and word not in blocklist
    ]


class WordService:
    def __init__(self, words):
        if not words:
            raise ValueError("The word pool is empty. Check the language and length settings.")
        self._pool = list(words)

    def __len__(self):
        return len(self._pool)

    @classmethod
    def from_wordfreq(cls, language, min_length, max_length, top_n=30000, blocklist=frozenset(), dictionary=None):
        from wordfreq import top_n_list  # imported here so tests do not need the package
        candidates = top_n_list(language, top_n)
        return cls(filter_words(candidates, min_length, max_length, blocklist, dictionary))

    def sample(self, rng: random.Random, count: int):
        """Random words without repeats. Using the same rng seed gives the same words."""
        return rng.sample(self._pool, min(count, len(self._pool)))
