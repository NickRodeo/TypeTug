from app.match import Match


class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def make_match(clock, size=1, duration=60, margin=10):
    teams = {f"a{i}": "A" for i in range(size)} | {f"b{i}": "B" for i in range(size)}
    return Match(teams, ["apple", "river", "stone"], duration, margin, clock)


def test_correct_word_moves_rope_toward_typists_team():
    match = make_match(FakeClock())
    assert match.submit("a0", "apple")
    assert match.rope == 0.5           # 5 chars / margin 10


def test_wrong_word_is_rejected():
    match = make_match(FakeClock())
    assert not match.submit("a0", "wrong")
    assert match.rope == 0


def test_words_must_be_typed_in_order():
    match = make_match(FakeClock())
    assert not match.submit("a0", "river")   # first word is "apple"


def test_team_wins_when_rope_reaches_the_line():
    match = make_match(FakeClock())
    match.submit("a0", "apple")
    match.submit("a0", "river")
    assert match.update()
    assert (match.winner, match.reason) == ("A", "rope")


def test_team_ahead_wins_when_time_runs_out():
    clock = FakeClock()
    match = make_match(clock, margin=100)
    match.submit("b0", "apple")
    clock.now = 61
    assert match.update()
    assert (match.winner, match.reason) == ("B", "time")


def test_equal_force_is_a_draw():
    clock = FakeClock()
    match = make_match(clock, margin=100)
    clock.now = 61
    match.update()
    assert match.winner == "draw"


def test_margin_scales_with_team_size():
    assert make_match(FakeClock(), size=1).margin == 10
    assert make_match(FakeClock(), size=5).margin == 50


def test_no_points_after_match_is_over():
    match = make_match(FakeClock())
    match.submit("a0", "apple")
    match.submit("a0", "river")
    match.update()
    assert not match.submit("b0", "apple")


def test_mvp_is_best_player_of_winning_team():
    match = make_match(FakeClock(), size=2, margin=5)   # team margin = 5 x 2 players = 10
    match.submit("a0", "apple")          # a0: 5 chars
    match.submit("a1", "apple")          # a1: 5 chars, then a typo
    match.typo("a1")
    match.update()
    assert match.winner == "A" and match.mvp() == "a0"


def test_skip_moves_on_without_scoring():
    match = make_match(FakeClock(), margin=100)
    match.skip("a0")
    assert not match.submit("a0", "apple")   # "apple" was skipped, the next word is "river"
    assert match.submit("a0", "river")
    assert match.rope == 0.05
    assert match.snapshot()["words_done"]["a0"] == 1   # only the correct word counts


# --- going back to a skipped word -------------------------------------------------------------

def test_back_reopens_the_word_that_was_just_skipped():
    match = make_match(FakeClock())
    match.skip("a0")
    assert match.position("a0") == 1
    assert match.back("a0")
    assert match.position("a0") == 0
    assert match.submit("a0", "apple")          # the corrected word scores


def test_back_cannot_reopen_a_word_that_already_scored():
    match = make_match(FakeClock(), margin=100)
    match.submit("a0", "apple")
    assert not match.back("a0")
    assert match.position("a0") == 1
    assert match.rope == 0.05                   # the score was not undone and cannot be earned twice


def test_back_only_goes_one_word_at_a_time():
    match = make_match(FakeClock())
    match.skip("a0")
    match.skip("a0")
    assert match.back("a0")
    assert match.position("a0") == 1
    assert match.back("a0")                     # the first word was skipped too, so it can be reopened
    assert not match.back("a0")


def test_back_after_moving_forward_again_only_reopens_the_latest_skip():
    match = make_match(FakeClock(), margin=100)
    match.skip("a0")                            # skips "apple"
    match.submit("a0", "river")                 # scores "river"
    assert not match.back("a0")                 # the previous word scored, so there is nothing to reopen


def test_back_is_ignored_after_the_match_ends():
    match = make_match(FakeClock())
    match.skip("a0")
    match.submit("a0", "river")
    match.submit("a0", "stone")
    match.update()
    assert match.winner is not None
    assert not match.back("a0")


def test_solo_practice_is_not_ended_by_the_rope():
    match = Match({"a0": "A"}, ["apple", "river", "stone"], 60, 10, FakeClock(), rope_win=False)
    match.submit("a0", "apple")
    match.submit("a0", "river")
    assert match.rope == 1.0
    assert not match.update()                   # only the timer can end it
