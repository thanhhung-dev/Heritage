from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field

ResourceId = Annotated[int, Field(gt=0, lt=2**63, strict=True)]


class AdminWrite(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, allow_inf_nan=False)
