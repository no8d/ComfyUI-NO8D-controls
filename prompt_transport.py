from __future__ import annotations

import contextlib
import hashlib
import json
import os
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .prompt_provider import chat_endpoint as _endpoint_from_base_url
from .prompt_provider import clean_key as _clean_key
from .prompt_provider import ollama_base_url as _ollama_base_url
from .prompt_provider import configure_chat_payload as _configure_chat_payload
from .prompt_provider import is_ark_url as _is_ark_url


_OPENAI_TIMEOUT = 120
_OLLAMA_TIMEOUT = 240
_RETRY_HTTP_CODES = {408, 429, 500, 502, 503, 504}
_ARK_BURST_RETRY_DELAY = 8.0
_ARK_REQUEST_LOCK = threading.Lock()


def _uses_streaming_chat(base_url):
    """Use Ark's SSE transport so long generations do not wait for one final response."""
    return _is_ark_url(base_url)


def _content_text(content):
    if isinstance(content, list):
        return "".join(part.get("text", "") if isinstance(part, dict) else str(part) for part in content)
    return str(content or "")


class _StreamingAPIError(RuntimeError):
    def __init__(self, error, had_content=False):
        self.error = error if isinstance(error, dict) else {"message": str(error)}
        self.code = str(self.error.get("code") or "").strip()
        self.error_type = str(self.error.get("type") or "").strip()
        self.had_content = bool(had_content)
        super().__init__(f"NO8D-Prompt: API streaming error: {self.error}")

    @property
    def retryable_burst(self):
        return not self.had_content and (
            self.code == "RequestBurstTooFast" or self.error_type == "TooManyRequests"
        )


def _read_chat_response(response, streaming=False):
    if not streaming:
        raw = response.read().decode("utf-8", errors="replace")
        parsed = json.loads(raw)
        choices = parsed.get("choices") or []
        if not choices:
            raise RuntimeError("NO8D-Prompt: API returned no choices")
        message = choices[0].get("message") or {}
        content = _content_text(message.get("content") or choices[0].get("text"))
        if not content.strip():
            raise RuntimeError("NO8D-Prompt: API returned empty content")
        return content

    parts = []
    had_generation = False
    for raw_line in response:
        line = raw_line.decode("utf-8", errors="replace").strip()
        if not line or line.startswith(":") or not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if not data or data == "[DONE]":
            if data == "[DONE]":
                break
            continue
        try:
            event = json.loads(data)
        except json.JSONDecodeError as exc:
            raise RuntimeError("NO8D-Prompt: API returned an invalid streaming event") from exc
        if isinstance(event, dict) and event.get("error"):
            raise _StreamingAPIError(event["error"], had_content=had_generation)
        choices = event.get("choices") or [] if isinstance(event, dict) else []
        if not choices:
            continue
        choice = choices[0]
        message = choice.get("delta") or choice.get("message") or {}
        if any(message.get(field) for field in ("content", "reasoning_content", "refusal", "tool_calls")):
            had_generation = True
        content = _content_text(message.get("content") or choice.get("text"))
        if content:
            parts.append(content)
    content = "".join(parts)
    if not content.strip():
        raise RuntimeError("NO8D-Prompt: API returned empty streaming content")
    return content


def _timeout_message(base_url, model):
    host = urllib.parse.urlparse(str(base_url or "")).hostname or str(base_url or "API")
    model_name = str(model or "unknown model").strip()
    message = (
        f"NO8D-Prompt: model {model_name} at {host} did not return data for {_OPENAI_TIMEOUT}s. "
        "The request was not repeated."
    )
    if _uses_streaming_chat(base_url):
        return message + " Check the Ark model status, account quota, and provider load, or select a faster available model."
    return message + " For image inputs, select a faster Vision model; for Qwen, prefer an Instruct variant over Thinking."


def _request_guard(base_url):
    if _uses_streaming_chat(base_url):
        return _ARK_REQUEST_LOCK
    return contextlib.nullcontext()


def _should_parallelize_requests(item_count, base_url, service_type):
    return (
        item_count > 1
        and not _uses_ollama_native(base_url, service_type)
        and not _is_local_url(base_url)
        and not _uses_streaming_chat(base_url)
    )


def _is_local_url(url):
    try:
        host = urllib.parse.urlparse(str(url or "")).hostname or ""
    except Exception:
        return False
    return host in {"localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"}


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _urlopen(request, timeout, base_url=""):
    target = base_url or getattr(request, "full_url", "")
    if _is_local_url(target):
        return _NO_PROXY_OPENER.open(request, timeout=timeout)
    return urllib.request.urlopen(request, timeout=timeout)


def _uses_ollama_native(base_url, service_type):
    if str(service_type or "").strip().lower() != "ollama":
        return False
    url = str(base_url or "").strip().strip('"').strip("'").rstrip("/")
    return not url.endswith("/v1") and "/v1/" not in url


def _safe_int(value, default):
    try:
        return int(value)
    except Exception:
        return default


def _safe_float(value, default):
    try:
        return float(value)
    except Exception:
        return default


def _strip_data_url_prefix(data_url):
    text = str(data_url or "")
    if "," in text and text.lower().startswith("data:image"):
        return text.split(",", 1)[1]
    return text


def _ollama_messages_from_openai(messages):
    output = []
    for message in messages:
        role = message.get("role") or "user"
        content = message.get("content")
        if isinstance(content, list):
            text_parts = []
            images = []
            for item in content:
                if not isinstance(item, dict):
                    text_parts.append(str(item))
                    continue
                if item.get("type") == "text":
                    text_parts.append(str(item.get("text") or ""))
                elif item.get("type") == "image_url":
                    url = (item.get("image_url") or {}).get("url")
                    if url:
                        images.append(_strip_data_url_prefix(url))
            clean = {"role": role, "content": "\n".join(part for part in text_parts if part).strip()}
            if images:
                clean["images"] = images
            output.append(clean)
        else:
            output.append({"role": role, "content": str(content or "")})
    return output


def _ollama_response_schema(response_format):
    if not isinstance(response_format, dict):
        return None
    if response_format.get("type") == "json_schema":
        json_schema = response_format.get("json_schema")
        if isinstance(json_schema, dict):
            schema = json_schema.get("schema")
            return schema if isinstance(schema, dict) else None
    return response_format if response_format.get("type") == "object" else None


def _ollama_chat(
    base_url,
    model,
    messages,
    temperature,
    max_tokens,
    seed=0,
    response_format=None,
):
    base = _ollama_base_url(base_url)
    if not str(model or "").strip():
        raise ValueError("NO8D-Prompt: model is empty")
    endpoint = base + "/api/chat"
    payload = {
        "model": str(model).strip(),
        "messages": _ollama_messages_from_openai(messages),
        "stream": False,
        # Vision prompt generation needs the final structured answer, not a
        # separately budgeted reasoning trace. Ollama ignores this for models
        # such as GPT-OSS whose thinking level cannot be disabled.
        "think": False,
        "options": {
            "temperature": _safe_float(temperature, 0.7),
            "num_predict": _safe_int(max_tokens, 800),
        },
    }
    schema = _ollama_response_schema(response_format)
    if schema is not None:
        payload["format"] = schema
    seed = _safe_int(seed, 0)
    if seed:
        payload["options"]["seed"] = seed
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(endpoint, data=data, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with _urlopen(request, timeout=_OLLAMA_TIMEOUT, base_url=base) as response:
            raw = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"NO8D-Prompt: Ollama HTTP {exc.code}: {body[:800]}") from exc
    except (TimeoutError, socket.timeout) as exc:
        raise RuntimeError(f"NO8D-Prompt: Ollama request timed out after {_OLLAMA_TIMEOUT}s") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"NO8D-Prompt: Ollama request failed: {exc.reason}") from exc
    parsed = json.loads(raw)
    message = parsed.get("message") if isinstance(parsed, dict) else None
    content = (message or {}).get("content") if isinstance(message, dict) else ""
    if not str(content or "").strip():
        thinking = (message or {}).get("thinking") if isinstance(message, dict) else ""
        done_reason = parsed.get("done_reason") if isinstance(parsed, dict) else None
        eval_count = parsed.get("eval_count") if isinstance(parsed, dict) else None
        details = [f"model={str(model).strip()}"]
        if done_reason:
            details.append(f"done_reason={done_reason}")
        if eval_count is not None:
            details.append(f"eval_count={eval_count}")
        if str(thinking or ""):
            details.append(f"thinking_chars={len(str(thinking))}")
        hint = (
            " The model produced reasoning but no final answer; use an instruct vision model "
            "or increase the output-token limit."
            if str(thinking or "")
            else " Use a vision-capable instruct model and check its output-token limit."
        )
        raise RuntimeError(
            f"NO8D-Prompt: Ollama returned empty content ({', '.join(details)}).{hint}"
        )
    return str(content)


def _send_chat_completion(base_url, endpoint, data, headers, streaming, model):
    last_http_error = None
    for attempt in range(2):
        request = urllib.request.Request(endpoint, data=data, headers=headers, method="POST")
        try:
            with _urlopen(request, timeout=_OPENAI_TIMEOUT, base_url=base_url or endpoint) as response:
                return _read_chat_response(response, streaming)
        except _StreamingAPIError as exc:
            if exc.retryable_burst and attempt == 0:
                time.sleep(_ARK_BURST_RETRY_DELAY)
                continue
            if exc.retryable_burst:
                raise RuntimeError(
                    f"NO8D-Prompt: Ark rejected model {model} with {exc.code or exc.error_type} after one paced retry. "
                    "Wait briefly before running again, reduce simultaneous prompt jobs, or check the Ark endpoint capacity."
                ) from exc
            raise
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            last_http_error = (exc, body)
            if exc.code in _RETRY_HTTP_CODES and attempt == 0:
                time.sleep(_ARK_BURST_RETRY_DELAY if _uses_streaming_chat(base_url) else 1.2)
                continue
            hint = ""
            if "Model does not exist" in body or "model" in body.lower():
                hint = " Please open NO8D Prompt API Manager, validate the service again, and select an available model. Image reverse prompting also requires a vision-capable model."
            raise RuntimeError(f"NO8D-Prompt: API HTTP {exc.code}: {body[:800]}{hint}") from exc
        except (TimeoutError, socket.timeout) as exc:
            raise RuntimeError(_timeout_message(base_url, model)) from exc
        except urllib.error.URLError as exc:
            if attempt == 0:
                time.sleep(1.0)
                continue
            raise RuntimeError(f"NO8D-Prompt: API request failed: {exc.reason}") from exc
    else:
        exc, body = last_http_error
        raise RuntimeError(f"NO8D-Prompt: API HTTP {exc.code}: {body[:800]}") from exc

    raise RuntimeError("NO8D-Prompt: API request ended without a response")


def _chat_completion(base_url, api_key, model, messages, temperature, max_tokens, seed=0, service_type="openai_compatible", response_format=None):
    if _uses_ollama_native(base_url, service_type):
        return _ollama_chat(
            base_url,
            model,
            messages,
            temperature,
            max_tokens,
            seed,
            response_format,
        )

    endpoint = _endpoint_from_base_url(base_url)
    if not endpoint:
        raise ValueError("NO8D-Prompt: API base URL is empty")
    if not str(model or "").strip():
        raise ValueError("NO8D-Prompt: model is empty")

    streaming = _uses_streaming_chat(base_url)
    payload = _configure_chat_payload({
        "model": str(model).strip(),
        "messages": messages,
        "temperature": _safe_float(temperature, 0.7),
        "max_tokens": _safe_int(max_tokens, 800),
        "stream": streaming,
    }, base_url, model)
    if response_format:
        payload["response_format"] = response_format
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    key = _clean_key(api_key) or _clean_key(os.getenv("NO8D_PROMPT_API_KEY")) or _clean_key(os.getenv("OPENAI_API_KEY"))
    if key:
        headers["Authorization"] = f"Bearer {key}"
    with _request_guard(base_url):
        return _send_chat_completion(base_url, endpoint, data, headers, streaming, model)


def _supports_native_json_schema(base_url):
    try:
        host = (urllib.parse.urlparse(str(base_url or "")).hostname or "").lower()
    except Exception:
        return False
    return (host.startswith("ark.") and host.endswith(".volces.com")) or host == "api.siliconflow.cn"


def _api_key_fingerprint(api_key):
    key = _clean_key(api_key)
    if not key:
        return ""
    return hashlib.sha1(key.encode("utf-8")).hexdigest()
