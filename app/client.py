"""One connected player."""
import asyncio
import json
import time
import uuid

from .config import DEFAULT_AVATAR


class RateLimiter:
    """Token bucket: allows `rate` messages per second, with a small burst."""

    def __init__(self, rate: float, clock=time.monotonic):
        self._rate = rate
        self._tokens = rate
        self._clock = clock
        self._last = clock()

    def allow(self) -> bool:
        now = self._clock()
        self._tokens = min(self._rate, self._tokens + (now - self._last) * self._rate)
        self._last = now
        if self._tokens < 1:
            return False
        self._tokens -= 1
        return True


class Client:
    """Outgoing messages go into a queue and a separate task writes them to the socket.
    This way a slow client can never block a game loop that is broadcasting to everyone."""

    def __init__(self, name, settings, user_id=None, avatar=None):
        self.id = uuid.uuid4().hex[:8]     # id for this connection (shown to other players)
        self.user_id = user_id             # id of the account in the database
        self.name = name
        self.avatar = avatar or dict(DEFAULT_AVATAR)
        self._outbox_size = settings.outbox_size
        self.outbox = asyncio.Queue(maxsize=self._outbox_size)
        self.connected = True              # False while the player is disconnected but may still come back
        self.generation = 0                # increases with every new connection of this player
        self.kick = None                   # closes the current connection (set by the WebSocket endpoint)
        self.watching = None               # the room this player is spectating
        self.limiter = RateLimiter(settings.max_messages_per_second)
        self.room = None
        self.last_chat = 0.0               # when this player last sent a chat message (monotonic seconds)
        self.tournament = None
        self.queue_key = None              # (size, language) while searching for a match

    def take_over(self):
        """A new connection for this player: close the old one and start with a fresh outbox."""
        if self.kick:
            self.kick()
            self.kick = None
        self.generation += 1
        self.connected = True
        self.outbox = asyncio.Queue(maxsize=self._outbox_size)   # an old writer task can no longer steal messages

    def send(self, message: dict):
        self.send_raw(json.dumps(message))

    def send_raw(self, text: str):
        if not self.connected:
            return                         # nobody is listening; the player gets a fresh state on return
        if self.outbox.full():
            self.outbox.get_nowait()  # slow client: drop the oldest message, keep the newest
        self.outbox.put_nowait(text)
