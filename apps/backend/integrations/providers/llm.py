"""Use the complete runtime llama adapter, including warmup and cancellation."""
import sys

from apps.backend.integrations import llm as _runtime

sys.modules[__name__] = _runtime
