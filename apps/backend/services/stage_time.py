"""One log line per chat stage. No user text."""
from __future__ import annotations

import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager

log = logging.getLogger("heritage.chat_stage")


@contextmanager
def stage_timer(stage: str) -> Iterator[None]:
    started = time.perf_counter()
    try:
        yield
    finally:
        log.info("chat_stage stage=%s seconds=%.3f", stage, time.perf_counter() - started)
