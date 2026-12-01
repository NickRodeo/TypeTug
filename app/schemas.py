"""Messages a client may send. Anything that does not match is rejected."""
from typing import Annotated, Literal, Union

from pydantic import BaseModel, Field, TypeAdapter

from .config import AVATAR_CHOICES, MAX_TEAM_SIZE


Language = Literal["en", "id"]


class Queue(BaseModel):
    type: Literal["queue"]
    size: int = Field(ge=1, le=MAX_TEAM_SIZE)
    language: Language = "en"


class CancelQueue(BaseModel):
    type: Literal["cancel_queue"]


class CreateRoom(BaseModel):
    type: Literal["create_room"]
    size: int = Field(ge=1, le=MAX_TEAM_SIZE)
    language: Language = "en"


class JoinRoom(BaseModel):
    type: Literal["join_room"]
    code: str = Field(min_length=4, max_length=4)


class ChooseTeam(BaseModel):
    type: Literal["choose_team"]
    team: Literal["A", "B"]


class StartMatch(BaseModel):
    type: Literal["start"]


class Leave(BaseModel):
    type: Literal["leave"]


class SubmitWord(BaseModel):
    type: Literal["word"]
    text: str = Field(max_length=32)


class CreateTournament(BaseModel):
    type: Literal["create_tournament"]
    capacity: Literal[4, 8]
    language: Language = "en"


class StartTournament(BaseModel):
    type: Literal["start_tournament"]


class Skip(BaseModel):
    type: Literal["skip"]


class Watch(BaseModel):
    type: Literal["watch"]
    room: str = Field(min_length=4, max_length=4)


class Typo(BaseModel):
    type: Literal["typo"]


class SetAvatar(BaseModel):
    type: Literal["avatar"]
    color: int = Field(ge=0, lt=AVATAR_CHOICES["color"])
    hat: int = Field(ge=0, lt=AVATAR_CHOICES["hat"])
    face: int = Field(ge=0, lt=AVATAR_CHOICES["face"])
    outfit: int = Field(ge=0, lt=AVATAR_CHOICES["outfit"])
    effect: int = Field(ge=0, lt=AVATAR_CHOICES["effect"])


ClientMessage = Annotated[
    Union[Queue, CancelQueue, CreateRoom, JoinRoom, ChooseTeam, StartMatch, Leave, SubmitWord, Typo, SetAvatar,
          CreateTournament, StartTournament, Skip, Watch],
    Field(discriminator="type"),
]
parse_message = TypeAdapter(ClientMessage).validate_json
