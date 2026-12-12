"""Report real deployment prerequisites so the UI never promises unavailable actions."""
import os
from urllib.parse import urlparse
from apps.backend.integrations.email import get_email_service


def frontend_origin() -> str | None:
    value = os.environ.get('FRONTEND_URL', '').rstrip('/')
    parsed = urlparse(value)
    if parsed.scheme not in {'http', 'https'} or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in {'', '/'}:
        return None
    if parsed.scheme != 'https' and parsed.hostname not in {'localhost', '127.0.0.1'}:
        return None
    return value


def setup_email_ready() -> bool:
    try:
        service = get_email_service()
        return bool(service.enabled and service.config and frontend_origin())
    except RuntimeError:
        return False
