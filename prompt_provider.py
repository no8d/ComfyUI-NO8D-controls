from __future__ import annotations

import urllib.parse


def clean_key(value):
    return str(value or "").strip().strip('"').strip("'").replace("\n", "").replace("\r", "").replace("\t", "")


def chat_endpoint(base_url):
    url = str(base_url or "").strip().strip('"').strip("'").rstrip("/")
    if not url:
        return ""
    if url.endswith("#"):
        return url[:-1].rstrip("/")
    if url.endswith("/models"):
        url = url[:-len("/models")].rstrip("/")
    if any(part in url for part in ("/chat/completions", "/v1/messages", "/completions")):
        return url
    if urllib.parse.urlparse(url).hostname == "api.openai.com" and "/v1" not in urllib.parse.urlparse(url).path:
        url += "/v1"
    return url + "/chat/completions"


def models_endpoint(base_url):
    url = chat_endpoint(base_url)
    for suffix in ("/chat/completions", "/v1/messages", "/completions"):
        if url.endswith(suffix):
            return url[:-len(suffix)].rstrip("/") + "/models"
    return url.rstrip("/") + "/models" if url else ""


def ollama_base_url(base_url):
    url = str(base_url or "").strip().strip('"').strip("'").rstrip("/") or "http://localhost:11434"
    return url[:-3].rstrip("/") if url.endswith("/v1") else url


def is_ark_url(base_url):
    try:
        host = (urllib.parse.urlparse(str(base_url or "")).hostname or "").lower()
    except Exception:
        return False
    return host.startswith("ark.") and host.endswith(".volces.com")


def configure_chat_payload(payload, base_url, model):
    """Apply documented provider options without changing other compatible APIs."""
    configured = dict(payload)
    model_name = str(model or "").strip().lower()
    if is_ark_url(base_url) and model_name.startswith("doubao-seed-"):
        configured["thinking"] = {"type": "disabled"}
    return configured
