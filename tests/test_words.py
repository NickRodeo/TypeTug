import random
from pathlib import Path

import pytest

from app.words import Blocklist, WordService, filter_words, load_blocklist, load_wordlist

DATA = Path(__file__).resolve().parent.parent / "app" / "data"


def test_filter_keeps_only_typeable_words_in_range():
    candidates = ["hi", "house", "don't", "x2y", "naïve", "extraordinarily", "river", "John"]
    assert filter_words(candidates, 3, 10) == ["house", "river"]


def test_blocklist_is_respected():
    assert filter_words(["house", "river"], 3, 10, blocklist={"river"}) == ["house"]


def test_blocklist_stems_catch_inflections_but_not_innocent_words():
    blocklist = Blocklist(["*fuck", "*bangsat", "rape", "ass"])
    for word in ["fucking", "motherfucker", "bangsatnya"]:
        assert word in blocklist
    for word in ["grape", "class", "assess", "scrape", "glass"]:
        assert word not in blocklist
    assert "rape" in blocklist and "ass" in blocklist


def test_dictionary_whitelist_drops_names_and_foreign_words():
    dictionary = frozenset({"house", "river", "tabah"})
    result = filter_words(["house", "muhammad", "river", "ticket", "tabah"], 3, 10, dictionary=dictionary)
    assert result == ["house", "river", "tabah"]


def test_same_seed_gives_same_words():
    service = WordService([f"word{chr(97 + i)}" for i in range(20)])
    assert service.sample(random.Random(1), 5) == service.sample(random.Random(1), 5)


def test_sample_has_no_repeats_and_respects_pool_size():
    service = WordService(["alpha", "bravo", "delta"])
    result = service.sample(random.Random(), 10)
    assert sorted(result) == ["alpha", "bravo", "delta"]


def test_empty_pool_is_an_error():
    with pytest.raises(ValueError):
        WordService([])


# --- the real data files ----------------------------------------------------------------

@pytest.fixture(scope="module")
def pools():
    blocklist = load_blocklist(DATA / "blocklist.txt")
    return {
        language: WordService.from_wordfreq(language, 3, 10, blocklist=blocklist,
                                            dictionary=load_wordlist(DATA / f"dictionary_{language}.txt"))
        for language in ("en", "id")
    }


def test_pools_are_big_enough_for_many_matches(pools):
    assert len(pools["en"]) > 10000 and len(pools["id"]) > 8000


@pytest.mark.parametrize("language, banned", [
    ("en", ["fuck", "fucking", "shit", "bitch", "penis", "muhammad", "john", "london", "tom", "obama", "trump"]),
    ("id", ["kontol", "memek", "anjing", "bangsat", "ngentot", "bajingan", "muhammad", "babi", "seks", "cok"]),
])
def test_no_profanity_or_names_in_pool(pools, language, banned):
    pool = set(pools[language]._pool)
    assert not pool & set(banned)


def test_indonesian_pool_has_no_english_or_names(pools):
    pool = set(pools["id"]._pool)
    assert not pool & {"ticket", "something", "please", "thank", "allan", "davidson", "julian", "malik", "xiao", "metrotv"}
    assert {"kata", "belajar", "sekolah", "rumah"} <= pool        # real Indonesian words are still there


def test_english_pool_keeps_ordinary_words(pools):
    assert {"house", "river", "friends", "walked", "will", "hope"} <= set(pools["en"]._pool)
