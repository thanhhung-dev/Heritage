from urllib.parse import unquote, urlsplit

def safe_asset_reference(value: str) -> str:
    if (not value or value != value.strip() or len(value) > 2048
            or any(ord(c) < 32 or ord(c) == 127 for c in value) or "\\" in value):
        raise ValueError("Invalid asset reference")
    try:
        parsed = urlsplit(value)
        decoded = unquote(parsed.path)
        if (parsed.scheme not in {"", "http", "https"} or parsed.username or parsed.password
                or parsed.query or parsed.fragment or (parsed.scheme and not parsed.hostname)
                or (not parsed.scheme and (parsed.netloc or value.startswith("/")))
                or any(part in {".", "..", ""} for part in decoded.lstrip("/").split("/"))
                or "%" in decoded or "\\" in decoded or any(ord(c) < 32 for c in decoded)):
            raise ValueError("Unsafe asset path or URL")
    except ValueError:
        raise ValueError("Asset references must be safe object keys or HTTP(S) URLs without credentials/query/fragment") from None
    return value


