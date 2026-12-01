"""Builds the clean-word whitelists in app/data/ (dictionary_en.txt, dictionary_id.txt).

Run this only when you want to regenerate them (the results are committed):

    pip install -r tools/requirements.txt
    python tools/build_dictionaries.py

Why whitelists? wordfreq ranks words by how often they appear online, so its top list also holds
first names, cities, brands, chat slang, typos and (for Indonesian) lots of English. A word is only
allowed in a match when a real dictionary knows it too:

  English     Webster's Second International (via the `english-words` package), lowercase entries only.
              Proper nouns (john, london, muhammad) are capitalised there, so they are left out.
              Plurals and verb forms ("friends", "walked") are accepted when their base word is listed.
  Indonesian  Kateglo/KBBI base words shipped with Sastrawi. A word is accepted when it is a base word
              or when the Sastrawi stemmer reduces it to one ("pemimpin" -> "pimpin"). Words that are
              more common in English than in Indonesian ("ticket", "something") are dropped.

Both languages also lose first names (from the gender-guesser name list), so "muhammad", "julian" or
"tom" never show up, except everyday words that happen to be names too (KEEP_ENGLISH below).
"""
from pathlib import Path

from wordfreq import top_n_list, zipf_frequency

OUT = Path(__file__).resolve().parent.parent / "app" / "data"
TOP_N = 80000
MIN_LEN, MAX_LEN = 3, 10


# Everyday words that are also first names. Names are removed, but these stay.
KEEP_ENGLISH = {"will", "hope", "rose", "grace", "mark", "stone", "rich", "frank", "bill", "art", "faith", "joy", "dawn",
                "daisy", "amber", "olive", "jade", "ruby", "pearl", "violet", "lily", "ivy", "holly", "rick", "pat", "jack",
                "ray", "sue", "bob", "don", "ben", "gene", "carter", "foster", "drew", "dean", "grant", "mason", "page",
                "river", "sky", "summer", "autumn", "winter", "forest", "clay", "chase", "hunter", "cash", "king", "duke"}
INDONESIAN_COMMON = 4.8       # Indonesian words above this zipf frequency are never treated as names ("ada", "dan")


def first_names():
    import os
    import gender_guesser
    path = os.path.join(os.path.dirname(gender_guesser.__file__), "data", "nam_dict.txt")
    names = set()
    for line in open(path, encoding="latin-1"):
        if line.startswith("#") or not line.strip():
            continue
        parts = line[:30].split()
        if len(parts) >= 2 and parts[1].isalpha():
            names.add(parts[1].lower())
    return names


def plain(words):
    return [w for w in words if w.isascii() and w.isalpha() and w == w.lower() and MIN_LEN <= len(w) <= MAX_LEN]


# --- English ---------------------------------------------------------------------

def english_bases():
    """(lowercase entries, words that Webster also lists with a capital: Paris, Allan, March ...)"""
    from english_words import get_english_words_set
    entries = get_english_words_set(["web2"], lower=False, alpha=True)
    lower = {w for w in entries if w == w.lower()}
    capitalised = {w.lower() for w in entries if w != w.lower()}
    return lower, capitalised


def english_stems(word):
    """Possible base forms of a regular inflection: friends -> friend, walked -> walk, running -> run."""
    stems = []
    if word.endswith("ies"): stems.append(word[:-3] + "y")
    if word.endswith("es"): stems.append(word[:-2])
    if word.endswith("s") and not word.endswith("ss"): stems.append(word[:-1])
    for suffix in ("ed", "ing"):
        if word.endswith(suffix) and len(word) > len(suffix) + 2:
            base = word[: -len(suffix)]
            stems += [base, base + "e"]
            if len(base) > 2 and base[-1] == base[-2]:
                stems.append(base[:-1])
    if word.endswith("ier") or word.endswith("iest"):
        stems.append(word.rsplit("i", 1)[0] + "y")
    for suffix in ("er", "est", "ly"):
        if word.endswith(suffix) and len(word) > len(suffix) + 2:
            stems.append(word[: -len(suffix)])
    return stems


def build_english():
    bases, capitalised = english_bases()
    names = first_names() - KEEP_ENGLISH
    keep = []
    for word in plain(top_n_list("en", TOP_N)):
        if word in names or (word in capitalised and word not in KEEP_ENGLISH):
            continue                                   # a person, a place or a month, not a plain word
        if word in bases or any(stem in bases and len(stem) >= 3 for stem in english_stems(word)):
            keep.append(word)
    return keep


# --- Indonesian ------------------------------------------------------------------

def build_indonesian():
    from Sastrawi.Stemmer.StemmerFactory import StemmerFactory
    stemmer = StemmerFactory().create_stemmer()
    import Sastrawi
    roots_file = Path(Sastrawi.__file__).parent / "Stemmer" / "data" / "kata-dasar.txt"
    roots = {line.strip().lower() for line in roots_file.read_text().splitlines() if line.strip()}
    names = first_names()
    keep = []
    for word in plain(top_n_list("id", TOP_N)):
        if word in names and zipf_frequency(word, "id") < INDONESIAN_COMMON:
            continue                                   # a rare word that is really somebody's name
        if word not in roots and stemmer.stem(word) not in roots:
            continue
        if zipf_frequency(word, "en") > zipf_frequency(word, "id"):
            continue                                   # more English than Indonesian: not a "Bindo" word
        keep.append(word)
    return keep


def main():
    OUT.mkdir(exist_ok=True)
    for language, build in (("en", build_english), ("id", build_indonesian)):
        words = build()
        path = OUT / f"dictionary_{language}.txt"
        path.write_text("# Generated by tools/build_dictionaries.py. One lowercase word per line.\n" + "\n".join(words) + "\n")
        print(f"{language}: {len(words)} words -> {path}")


if __name__ == "__main__":
    main()
