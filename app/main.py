"""Entry point: HTTP for the static site and accounts, one WebSocket endpoint for the game."""
import asyncio
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from .accounts import AccountError, Accounts
from .client import Client
from .config import Settings
from .lobby import Lobby
from .room import LobbyError
from .schemas import (Back, CancelQueue, Chat, ChooseTeam, CreateRoom, CreateTournament, JoinRoom, Leave,
                      Queue, SetAvatar, Skip, StartMatch, StartTournament, StartTraining, SubmitWord, Typo, Unwatch, Watch, WatchNext,
                      parse_message)
from .words import WordService, load_blocklist, load_wordlist

ROOT = Path(__file__).resolve().parent.parent
MAX_MESSAGE_LENGTH = 512

settings = Settings.from_env()
DATA = ROOT / "app" / "data"
blocklist = load_blocklist(DATA / "blocklist.txt")
words = {
    language: WordService.from_wordfreq(language, settings.word_min_length, settings.word_max_length,
                                        blocklist=blocklist, dictionary=load_wordlist(DATA / f"dictionary_{language}.txt"))
    for language in settings.word_languages.split(",")
}
accounts = Accounts(settings.database_path)
lobby = Lobby(settings, words, accounts)
app = FastAPI(title="TugType")


# --- HTTP: accounts and leaderboard -----------------------------------------

class Credentials(BaseModel):
    username: str = Field(max_length=32)
    password: str = Field(max_length=128)


@app.post("/api/register")
async def register(body: Credentials):
    try:
        return {"token": await asyncio.to_thread(accounts.register, body.username, body.password)}
    except AccountError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.post("/api/login")
async def login(body: Credentials):
    try:
        return {"token": await asyncio.to_thread(accounts.login, body.username, body.password)}
    except AccountError as error:
        raise HTTPException(status_code=401, detail=str(error))


@app.get("/api/leaderboard")
async def leaderboard(size: int = Query(1, ge=1, le=5)):
    return await asyncio.to_thread(accounts.leaderboard, size)


@app.get("/stats")
def stats():
    return lobby.stats()


# --- WebSocket: the game ------------------------------------------------------

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str = ""):
    await ws.accept()
    user = await asyncio.to_thread(accounts.user_for_token, token)
    if user is None:
        await ws.close(code=4401)             # not logged in
        return
    ratings = await asyncio.to_thread(accounts.ratings, user["id"])
    fresh = Client(user["username"], settings, user["id"], user["avatar"])
    client = lobby.connect(fresh)             # the same Client again if this player is reconnecting
    generation = client.generation
    client.kick = lambda: asyncio.ensure_future(ws.close(code=4409))   # a newer connection replaces this one
    resumed = client is not fresh
    client.send({"type": "welcome", "id": client.id, "name": client.name, "avatar": client.avatar,
                 "ratings": ratings, "resumed": resumed})
    lobby.resync(client)
    writer = asyncio.create_task(write_loop(ws, client))
    try:
        while True:
            await handle_message(client, await ws.receive_text())
    except WebSocketDisconnect:
        pass
    finally:
        writer.cancel()
        lobby.disconnect(client, generation)


async def write_loop(ws: WebSocket, client: Client):
    """Sends queued messages to the socket, one at a time."""
    try:
        while True:
            await ws.send_text(await client.outbox.get())
    except Exception:
        pass  # connection is gone; the receive loop will clean up


async def handle_message(client: Client, raw: str):
    if len(raw) > MAX_MESSAGE_LENGTH or not client.limiter.allow():
        return  # drop silently so a flood does not cause a flood of replies
    try:
        message = parse_message(raw)
    except ValidationError:
        client.send({"type": "error", "message": "Invalid message"})
        return
    try:
        await dispatch(client, message)
    except LobbyError as error:
        client.send({"type": "error", "message": str(error)})


async def dispatch(client: Client, message):
    match message:
        case Queue():
            lobby.enqueue(client, message.size, message.language)
        case CancelQueue():
            lobby.cancel_queue(client)
        case CreateRoom():
            lobby.create_room(client, message.size, message.language)
        case JoinRoom():
            lobby.join_room(client, message.code)
        case ChooseTeam():
            lobby.choose_team(client, message.team)
        case StartMatch():
            lobby.start_room(client)
        case Leave():
            lobby.leave(client)
        case SubmitWord():
            lobby.submit_word(client, message.text)
        case CreateTournament():
            lobby.create_tournament(client, message.capacity, message.language)
        case StartTournament():
            lobby.start_tournament(client)
        case Skip():
            lobby.skip_word(client)
        case Back():
            lobby.back_word(client)
        case Chat():
            lobby.chat(client, message.text)
        case StartTraining():
            lobby.start_training(client, message.language, message.level, message.duration)
        case Watch():
            lobby.watch(client, message.room)
        case Unwatch():
            lobby.unwatch(client)
        case WatchNext():
            lobby.watch_next(client)
        case Typo():
            lobby.typo(client)
        case SetAvatar():
            avatar = message.model_dump(exclude={"type"})
            await asyncio.to_thread(accounts.set_avatar, client.user_id, avatar)
            client.avatar = avatar
            client.send({"type": "avatar_saved", "avatar": avatar})


# Mounted last so it does not shadow the routes above.
app.mount("/", StaticFiles(directory=ROOT / "static", html=True), name="static")
