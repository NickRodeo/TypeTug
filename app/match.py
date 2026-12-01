"""Game rules for one match. Pure logic: no networking, no asyncio.

Rope position runs from -1 to +1.
  +1 -> Team A pulled the rope to their side and wins
  -1 -> Team B pulled the rope to their side and wins
Each correct word adds force equal to its length to the typist's team.
"""
import time

TEAMS = ("A", "B")


class Match:
    def __init__(self, teams, words, duration, margin_per_player, clock=time.monotonic, rope_win=True):
        self.teams = teams                       # {player_id: "A" | "B"}
        self.words = words                       # same list for every player, so it is fair
        self.duration = duration
        self.rope_win = rope_win                 # False in solo practice: only the timer ends the match
        self._clock = clock
        self._started_at = clock()
        team_sizes = [list(teams.values()).count(team) for team in TEAMS]
        self.margin = margin_per_player * max(max(team_sizes), 1)
        self._words_done = dict.fromkeys(teams, 0)   # correct words per player
        self._position = dict.fromkeys(teams, 0)     # index of each player's next word (skipped words count too)
        self._skipped = {player: [] for player in teams}   # indexes of words each player skipped, in order
        self._force = {"A": 0, "B": 0}
        self._chars = dict.fromkeys(teams, 0)      # correct characters per player
        self._mistakes = dict.fromkeys(teams, 0)   # typos per player (reported by the client)
        self.winner = None                       # "A", "B" or "draw" once finished
        self.reason = None                       # "rope" or "time"

    @property
    def rope(self) -> float:
        lead = (self._force["A"] - self._force["B"]) / self.margin
        return max(-1.0, min(1.0, lead))

    @property
    def time_left(self) -> float:
        return max(0.0, self.duration - (self._clock() - self._started_at))

    def submit(self, player_id, typed) -> bool:
        """Count a typed word if it is the player's next word. Returns True if accepted."""
        if self.winner is not None or player_id not in self.teams:
            return False
        index = self._position[player_id]
        if index >= len(self.words) or typed != self.words[index]:
            return False
        self._position[player_id] += 1
        self._words_done[player_id] += 1
        self._force[self.teams[player_id]] += len(typed)
        self._chars[player_id] += len(typed)
        return True

    def skip(self, player_id):
        """The player pressed space on an unfinished or wrong word: move on to the next word without scoring."""
        if self.winner is None and player_id in self._position and self._position[player_id] < len(self.words):
            self._skipped[player_id].append(self._position[player_id])
            self._position[player_id] += 1

    def back(self, player_id) -> bool:
        """The player erased the space after a skipped word and wants to fix it.

        Only the most recent word can be reopened, and only if it was skipped. A word that already
        scored stays scored, so nobody can score the same word twice. Returns True if the player moved back."""
        if self.winner is not None or player_id not in self._position:
            return False
        skipped = self._skipped[player_id]
        if not skipped or skipped[-1] != self._position[player_id] - 1:
            return False
        self._position[player_id] = skipped.pop()
        return True

    def position(self, player_id) -> int:
        return self._position.get(player_id, 0)

    def typo(self, player_id):
        if self.winner is None and player_id in self._mistakes:
            self._mistakes[player_id] += 1

    def update(self) -> bool:
        """Check the end conditions. Returns True once the match is over."""
        if self.winner is None:
            if self.rope_win and abs(self.rope) >= 1:
                self._finish("A" if self.rope > 0 else "B", "rope")
            elif self.time_left <= 0:
                lead = self._force["A"] - self._force["B"]
                self._finish("A" if lead > 0 else "B" if lead < 0 else "draw", "time")
        return self.winner is not None

    def _finish(self, winner, reason):
        self.winner, self.reason = winner, reason

    def snapshot(self) -> dict:
        return {
            "type": "tick",
            "rope": round(self.rope, 3),
            "time_left": round(self.time_left, 1),
            "words_done": self._words_done,
            "mistakes": self._mistakes,
        }

    def mvp(self):
        """Best player of the winning team (of everyone on a draw): characters typed minus a typo penalty."""
        pool = [p for p, team in self.teams.items() if team == self.winner] or list(self.teams)
        return max(pool, key=lambda p: self._chars[p] - 2 * self._mistakes[p], default=None)

    def result(self) -> dict:
        return {"type": "match_end", "winner": self.winner, "reason": self.reason, "mvp": self.mvp()}
