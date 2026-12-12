"""Offline-testable policy for the bounded API capacity experiment."""
from collections import deque
from dataclasses import dataclass, field
import math
from urllib.parse import urlparse


STAGES = (10, 50, 100, 250, 500, 750, 1000)
HOLD_SECONDS = 120
SPAWN_RATE = 10
WINDOW_SECONDS = 10
BREACH_SECONDS = 30
MIN_SAMPLES = 20


def validate_target(value: str) -> str:
    value = value.strip().rstrip('/')
    parsed = urlparse(value)
    try:
        parsed.port
    except ValueError as exc:
        raise ValueError('Invalid target port') from exc
    loopback = parsed.hostname in ('localhost', '127.0.0.1', '::1')
    if (not parsed.hostname or parsed.path or parsed.query or parsed.fragment
            or parsed.username is not None or parsed.password is not None
            or not (parsed.scheme == 'https' or (parsed.scheme == 'http' and loopback))):
        raise ValueError('STRESS_API_URL must be an HTTPS origin, or HTTP loopback origin, without path/credentials')
    return value


@dataclass
class LoadPlan:
    index: int = 0
    entered_at: float = 0
    reached_at: float | None = None
    completed: list[int] = field(default_factory=list)

    @property
    def target(self) -> int | None:
        return STAGES[self.index] if self.index < len(STAGES) else None

    def advance(self, now: float, users: int) -> int | None:
        target = self.target
        if target is None:
            return None
        if users == target and self.reached_at is None:
            self.reached_at = now
        if users != target:
            self.reached_at = None
            if now - self.entered_at >= target / SPAWN_RATE + 60:
                raise RuntimeError('Load generator did not sustain the target user count')
        if self.reached_at is not None and now - self.reached_at >= HOLD_SECONDS:
            self.completed.append(target)
            self.index += 1
            self.entered_at = now
            self.reached_at = None
        return self.target


def _stats(samples: list[tuple[float, str, float, bool]]) -> dict:
    durations = sorted(sample[2] for sample in samples)
    count = len(samples)
    failures = sum(sample[3] for sample in samples)
    return {
        'requests': count, 'failures': failures,
        'error_rate': failures / count if count else 0,
        'rps': count / WINDOW_SECONDS,
        'p95_ms': durations[math.ceil(count * .95) - 1] if count else None,
        'p99_ms': durations[math.ceil(count * .99) - 1] if count else None,
    }


def _breaches(stats: dict) -> list[str]:
    if stats['requests'] < MIN_SAMPLES:
        return []
    reasons = []
    if stats['error_rate'] >= .05:
        reasons.append('error_rate')
    if stats['p95_ms'] >= 5000:
        reasons.append('p95_latency')
    return reasons


class WindowMetrics:
    def __init__(self):
        self.samples: deque[tuple[float, str, float, bool]] = deque()
        self.breach_since: float | None = None
        self.total_requests = 0
        self.total_failures = 0

    def record(self, now: float, route: str, duration: float, failed: bool) -> None:
        self.samples.append((now, route, duration, failed))
        self.total_requests += 1
        self.total_failures += int(failed)
        self._expire(now)

    def _expire(self, now: float) -> None:
        while self.samples and self.samples[0][0] <= now - WINDOW_SECONDS:
            self.samples.popleft()

    def snapshot(self, now: float) -> dict:
        self._expire(now)
        samples = list(self.samples)
        stats = _stats(samples)
        routes = {route: _stats([sample for sample in samples if sample[1] == route])
                  for route in sorted({sample[1] for sample in samples})}
        breaches = _breaches(stats)
        for route, route_stats in routes.items():
            breaches.extend(f'{route}:{reason}' for reason in _breaches(route_stats))
        if not breaches:
            self.breach_since = None
        elif self.breach_since is None:
            self.breach_since = now
        return {
            **stats, 'routes': routes, 'breaches': breaches,
            'breach_since': self.breach_since,
            'should_stop': self.breach_since is not None and now - self.breach_since >= BREACH_SECONDS,
        }
