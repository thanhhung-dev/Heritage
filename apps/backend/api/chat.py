"""Legacy import for the single public chat router and its SSE endpoint."""
import sys

from apps.backend.api.public.chat import router as _runtime

sys.modules[__name__] = _runtime
