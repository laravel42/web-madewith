"""Trace every LLM call a worker makes, with its full prompt and reply.

One JSON line per call in workers/logs/llm/<YYYY-MM-DD>.jsonl (UTC day), the same file and
format as src/admin/api/llm-trace.mjs, read by the admin's Logs page.

    import llm_trace
    llm_trace.install()          # every OpenAI-client call (chat completions, responses) is logged
    llm_trace.record(...)        # for calls made another way (the Claude CLI)

install() also caps the thinking of every LM Studio chat call at LLM_REASONING_BUDGET tokens (.env,
default 1024; 0 turns it off), sent as `thinking: {"type": "enabled", "budget_tokens": N}`, which
LM Studio 0.4 honours on /v1/chat/completions alongside a JSON schema. A call that already sets
`thinking` in extra_body keeps its own. Same rule as reasoningBudget() in src/admin/api/seo.mjs.

The endpoint is written as its host only; no API key or header is ever written. Tracing never
raises: a failure to log must not break the call it records.
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

LOG_DIR = Path(__file__).resolve().parents[1] / "logs" / "llm"
SOURCE = Path(sys.argv[0]).name if sys.argv and sys.argv[0] else "python"
_installed = False


def _host(url: str) -> str:
    try:
        return urlparse(str(url)).netloc or str(url)
    except Exception:
        return str(url)


def _caller() -> str:
    """The worker function that made the call: the first frame outside openai and this module."""
    for frame in reversed(traceback.extract_stack()[:-1]):
        path = frame.filename.replace("\\", "/")
        if "/site-packages/" in path or path.endswith("llm_trace.py"):
            continue
        return f"{Path(path).stem}.{frame.name}:{frame.lineno}"
    return ""


def record(*, provider: str, model: str, prompt, response="", ms: int | None = None, error: str | None = None,
           endpoint: str = "", usage=None, params=None, caller: str | None = None, source: str | None = None) -> None:
    """Append one call to today's log."""
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        now = datetime.now(timezone.utc)
        line = json.dumps({
            "id": str(uuid.uuid4()), "at": now.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "source": source or SOURCE, "caller": caller if caller is not None else _caller(),
            "provider": provider, "endpoint": _host(endpoint), "model": model or "",
            "prompt": prompt, "response": response if isinstance(response, str) else json.dumps(response, default=str),
            "ms": ms, "ok": not error, "error": (str(error)[:2000] if error else None),
            "usage": usage, "params": params,
        }, ensure_ascii=False, default=str) + "\n"
        # One os.write per line: O_APPEND keeps lines from parallel threads and processes whole.
        fd = os.open(LOG_DIR / f"{now:%Y-%m-%d}.jsonl", os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
        try:
            os.write(fd, line.encode("utf-8"))
        finally:
            os.close(fd)
    except Exception:
        pass


def _usage(resp):
    try:
        u = getattr(resp, "usage", None)
        return u.model_dump() if hasattr(u, "model_dump") else u
    except Exception:
        return None


def _provider(base_url: str) -> str:
    host = _host(base_url)
    if "localhost" in host or "127.0.0.1" in host:
        return "lmstudio"
    if "openai.com" in host:
        return "openai"
    if "openrouter" in host:
        return "openrouter"
    if "neon.tech" in host:
        return "neon"
    if "googleapis" in host:
        return "gemini"
    return host


def reasoning_budget() -> int:
    """LLM_REASONING_BUDGET (default 1024); 0 or less turns the cap off."""
    raw = os.getenv("LLM_REASONING_BUDGET", "")
    try:
        n = int(raw) if raw.strip() else 1024
    except ValueError:
        n = 1024
    return max(n, 0)


PARAMS = ("temperature", "max_tokens", "max_completion_tokens", "max_output_tokens", "top_p", "reasoning_effort", "stream")


def install() -> None:
    """Wrap the OpenAI client's chat-completions and responses calls (all clients, all threads)."""
    global _installed
    if _installed:
        return
    try:
        from openai.resources.chat.completions import Completions
        from openai.resources.responses import Responses
    except Exception:
        return
    _installed = True

    def wrap(cls, kind: str):
        original = cls.create

        def create(self, *args, **kwargs):
            base = str(getattr(self._client, "base_url", ""))
            budget = reasoning_budget()
            if kind == "chat" and budget and _provider(base) == "lmstudio":
                extra = dict(kwargs.get("extra_body") or {})
                extra.setdefault("thinking", {"type": "enabled", "budget_tokens": budget})
                kwargs["extra_body"] = extra
            prompt = kwargs.get("messages") if kind == "chat" else {"instructions": kwargs.get("instructions"), "input": kwargs.get("input")}
            params = {k: kwargs[k] for k in PARAMS if k in kwargs}
            if "response_format" in kwargs:
                params["response_format"] = (kwargs["response_format"] or {}).get("type") if isinstance(kwargs["response_format"], dict) else str(kwargs["response_format"])
            thinking = (kwargs.get("extra_body") or {}).get("thinking")
            if isinstance(thinking, dict):
                params["reasoning_budget"] = thinking.get("budget_tokens")
            info = dict(provider=_provider(base), endpoint=base, model=str(kwargs.get("model", "")), prompt=prompt, params=params or None, caller=_caller())
            t0 = time.monotonic()
            try:
                resp = original(self, *args, **kwargs)
            except Exception as exc:
                record(**info, ms=round((time.monotonic() - t0) * 1000), error=f"{type(exc).__name__}: {exc}")
                raise
            ms = round((time.monotonic() - t0) * 1000)
            if kwargs.get("stream"):
                record(**info, response="(streamed; not captured)", ms=ms)
                return resp
            try:
                if kind == "chat":
                    msg = resp.choices[0].message
                    text = msg.content or ""
                    reasoning = getattr(msg, "reasoning_content", None) or getattr(msg, "reasoning", None)
                    if reasoning:
                        text = f"[reasoning]\n{reasoning}\n[/reasoning]\n{text}"
                else:
                    text = getattr(resp, "output_text", "") or ""
            except Exception:
                text = str(resp)[:20000]
            record(**info, response=text, ms=ms, usage=_usage(resp))
            return resp

        cls.create = create

    wrap(Completions, "chat")
    wrap(Responses, "responses")
