#!/usr/bin/env python3
"""Little Heroes voice extras on the family Pi (127.0.0.1:5010 by default).

  POST /kokoro     {"text", "voice"?, "speed"?} -> {"wav": base64 WAV, "words": [[word, start, end], ...], "duration"}
                   Kokoro (kokoro-onnx, Apache 2.0) reads bedtime stories ahead of time. Word times are
                   estimated per sentence (each sentence is synthesised on its own, and its time is shared
                   out by word length), which is close enough to light up words as they are read.
  POST /moonshine  audio body (webm/ogg/mp4/wav) -> {"text"}
                   Moonshine (useful-moonshine-onnx, MIT) is a small, fast speech-to-text model for the
                   Read-Along reading check. ffmpeg turns the recording into 16 kHz mono first.
  GET  /health     {"kokoro": bool, "moonshine": bool}

Only the app server on the Pi calls this (server/storyAudioService.js, server/localAiService.js);
it listens on localhost. Installed by scripts/pi/setup-voice-extras.sh.
"""
import base64
import datetime
import importlib.util
import io
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOME = os.path.expanduser("~")
MODEL_DIR = os.environ.get("VOICE_EXTRAS_MODELS", os.path.join(HOME, "apps", "voice-extras", "models"))
KOKORO_MODEL = os.path.join(MODEL_DIR, "kokoro-v1.0.onnx")
KOKORO_VOICES = os.path.join(MODEL_DIR, "voices-v1.0.bin")
DEFAULT_VOICE = os.environ.get("KOKORO_VOICE", "af_heart")
MOONSHINE_MODEL = os.environ.get("MOONSHINE_MODEL", "moonshine/base")
ALERT_THRESHOLD = max(1, int(os.environ.get("VOICE_EXTRAS_ALERT_THRESHOLD", "3")))
ALERT_COOLDOWN_SEC = str(os.environ.get("VOICE_EXTRAS_ALERT_COOLDOWN_SEC", "600"))
MAX_TEXT = 6000
MAX_AUDIO = 6 * 1024 * 1024
WORD_RE = re.compile(r"[A-Za-z][A-Za-z'’]*")
SENTENCE_RE = re.compile(r"[^.!?]+[.!?]*[\"'”]?\s*")
VOICE_RE = re.compile(r"^[a-z]{2}_[a-z]{1,20}$")
REQUEST_ID_RE = re.compile(r"\A[A-Za-z0-9._-]{1,128}\Z")
TRACEPARENT_RE = re.compile(r"\A00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})\Z")
TRACESTATE_RE = re.compile(r"\A[\x20-\x7e]{1,512}\Z")
ZERO_TRACE_ID = "0" * 32
ZERO_SPAN_ID = "0" * 16
CTRL_RE = re.compile(r"[\r\n\t\x00-\x1f]")

_lock = threading.Lock()
_metrics_lock = threading.Lock()
_kokoro = None
_moonshine = None
_consecutive_errors = 0
_total_errors = 0
_last_lock_wait_ms = 0.0
_max_lock_wait_ms = 0.0
_total_lock_wait_ms = 0.0
_lock_acquisitions = 0


def log_json(severity, event, message="", **fields):
    sev = str(severity or "INFO").upper()
    entry = {
        "ts": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "severity": sev,
        "service": "voice-extras",
        "event": event,
        "message": str(message or event),
    }
    entry.update(fields)
    line = json.dumps(entry, separators=(",", ":")) + "\n"
    stream = sys.stderr if sev in ("WARNING", "ERROR", "CRITICAL") else sys.stdout
    stream.write(line)
    stream.flush()
    return entry


def _get_header(headers, name):
    if not headers:
        return None
    if hasattr(headers, "get"):
        val = headers.get(name)
        if val is not None:
            return val
    lower = name.lower()
    if hasattr(headers, "items"):
        for k, v in headers.items():
            if isinstance(k, str) and k.lower() == lower:
                return v
    return None


def extract_request_id(headers):
    raw = _get_header(headers, "X-Request-Id")
    if isinstance(raw, str):
        if not CTRL_RE.search(raw):
            clean = raw.strip()
            if clean and REQUEST_ID_RE.fullmatch(clean):
                return clean
    return str(uuid.uuid4())


def extract_trace_context(headers):
    request_id = extract_request_id(headers)
    raw_tp = _get_header(headers, "traceparent")
    trace_id = None
    span_id = None
    trace_flags = "01"
    traceparent = None

    if isinstance(raw_tp, str) and not CTRL_RE.search(raw_tp):
        candidate = raw_tp.strip()
        match = TRACEPARENT_RE.fullmatch(candidate)
        if match and match.group(1) != ZERO_TRACE_ID and match.group(2) != ZERO_SPAN_ID:
            trace_id = match.group(1)
            span_id = match.group(2)
            trace_flags = match.group(3)
            traceparent = candidate

    if not trace_id or not span_id:
        trace_id = secrets.token_hex(16)
        span_id = secrets.token_hex(8)
        trace_flags = "01"
        traceparent = f"00-{trace_id}-{span_id}-{trace_flags}"

    raw_ts = _get_header(headers, "tracestate")
    tracestate = ""
    if isinstance(raw_ts, str) and not CTRL_RE.search(raw_ts):
        candidate_ts = raw_ts.strip()
        if candidate_ts and TRACESTATE_RE.fullmatch(candidate_ts):
            tracestate = candidate_ts

    return {
        "requestId": request_id,
        "traceId": trace_id,
        "spanId": span_id,
        "traceFlags": trace_flags,
        "traceparent": traceparent,
        "tracestate": tracestate,
    }


def _record_lock_wait(wait_ms):
    global _last_lock_wait_ms, _max_lock_wait_ms, _total_lock_wait_ms, _lock_acquisitions
    with _metrics_lock:
        _last_lock_wait_ms = wait_ms
        if wait_ms > _max_lock_wait_ms:
            _max_lock_wait_ms = wait_ms
        _total_lock_wait_ms += wait_ms
        _lock_acquisitions += 1


def _record_success():
    global _consecutive_errors
    with _metrics_lock:
        _consecutive_errors = 0


def _record_error():
    global _consecutive_errors, _total_errors
    with _metrics_lock:
        _consecutive_errors += 1
        _total_errors += 1
        return _consecutive_errors


def get_metrics():
    with _metrics_lock:
        avg_wait = round(_total_lock_wait_ms / _lock_acquisitions, 2) if _lock_acquisitions else 0.0
        return {
            "consecutiveErrors": _consecutive_errors,
            "totalErrors": _total_errors,
            "lockWaitMs": {
                "last": round(_last_lock_wait_ms, 2),
                "max": round(_max_lock_wait_ms, 2),
                "avg": avg_wait,
                "samples": _lock_acquisitions,
            },
        }


def resolve_alert_script():
    candidates = []
    env_override = os.environ.get("PI_ALERT_HELPER", "").strip()
    if env_override:
        candidates.append(env_override)
    candidates.append(os.path.join(HOME, "bin", "notify-pi-alert.sh"))
    candidates.append(os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "notify-pi-alert.sh")))
    for candidate in candidates:
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def notify_repeated_errors(path, error_type, consecutive, request_id, trace_id=None, span_id=None):
    script = resolve_alert_script()
    trace_fields = {}
    if trace_id:
        trace_fields["traceId"] = trace_id
    if span_id:
        trace_fields["spanId"] = span_id
    if not script:
        log_json(
            "WARNING",
            "voice_extras_alert_skipped",
            message="notify-pi-alert.sh not found or not executable",
            path=path,
            consecutiveErrors=consecutive,
            requestId=request_id,
            **trace_fields,
        )
        return False
    msg = (
        f"voice_extras.py hit {consecutive} consecutive HTTP 500 errors "
        f"(latest: {path}, {error_type}, requestId={request_id}). "
        f"Check journalctl --user -u little-heroes-voice-extras."
    )
    try:
        proc = subprocess.run(
            [
                script,
                "--key",
                "voice-extras-500",
                "--title",
                "Pi voice-extras repeated HTTP 500 errors",
                "--message",
                msg,
                "--cooldown",
                ALERT_COOLDOWN_SEC,
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode == 0:
            log_json(
                "WARNING",
                "voice_extras_alert_sent",
                message="Triggered Pi alert for consecutive HTTP 500 errors",
                path=path,
                consecutiveErrors=consecutive,
                requestId=request_id,
                alertKey="voice-extras-500",
                **trace_fields,
            )
            return True
        log_json(
            "ERROR",
            "voice_extras_alert_failed",
            message="notify-pi-alert.sh exited non-zero",
            path=path,
            consecutiveErrors=consecutive,
            requestId=request_id,
            returncode=proc.returncode,
            stderr=(proc.stderr or "")[:300],
            **trace_fields,
        )
        return False
    except Exception as alert_err:
        log_json(
            "ERROR",
            "voice_extras_alert_failed",
            message="Failed to invoke notify-pi-alert.sh",
            path=path,
            consecutiveErrors=consecutive,
            requestId=request_id,
            error=str(alert_err)[:300],
            **trace_fields,
        )
        return False


def kokoro():
    global _kokoro
    if _kokoro is None:
        from kokoro_onnx import Kokoro
        _kokoro = Kokoro(KOKORO_MODEL, KOKORO_VOICES)
    return _kokoro


def moonshine():
    global _moonshine
    if _moonshine is None:
        import moonshine_onnx
        _moonshine = moonshine_onnx
    return _moonshine


def available():
    ffmpeg_ok = shutil.which("ffmpeg") is not None
    kokoro_ok = os.path.exists(KOKORO_MODEL) and os.path.exists(KOKORO_VOICES)
    moonshine_pkg = False
    try:
        moonshine_pkg = importlib.util.find_spec("moonshine_onnx") is not None
    except Exception:
        pass
    metrics = get_metrics()
    return {
        "kokoro": kokoro_ok,
        "moonshine": moonshine_pkg and ffmpeg_ok,
        "ffmpeg": ffmpeg_ok,
        "modelsLoaded": {
            "kokoro": _kokoro is not None,
            "moonshine": _moonshine is not None,
        },
        "consecutiveErrors": metrics["consecutiveErrors"],
        "totalErrors": metrics["totalErrors"],
        "lockWaitMs": metrics["lockWaitMs"],
    }


def split_sentences(text):
    parts = [p.strip() for p in SENTENCE_RE.findall(text) if p.strip()]
    return parts or [text.strip()]


def read_story(text, voice, speed):
    import numpy as np
    import soundfile as sf
    engine = kokoro()
    chunks, words, t, rate = [], [], 0.0, 24000
    for sentence in split_sentences(text):
        samples, rate = engine.create(sentence, voice=voice, speed=speed, lang="en-us")
        seconds = len(samples) / float(rate)
        found = WORD_RE.findall(sentence)
        weights = [len(w) + 2 for w in found]
        total = float(sum(weights)) or 1.0
        lead = min(0.15, seconds * 0.05)  # Kokoro starts each sentence with a short breath
        span = max(0.0, seconds - lead * 2)
        pos = t + lead
        for w, weight in zip(found, weights):
            dur = span * weight / total
            words.append([w, round(pos, 3), round(pos + dur, 3)])
            pos += dur
        chunks.append(samples)
        pause = np.zeros(int(rate * 0.25), dtype=samples.dtype)  # a calm gap between sentences
        chunks.append(pause)
        t += seconds + 0.25
    audio = np.concatenate(chunks) if chunks else np.zeros(1)
    buf = io.BytesIO()
    sf.write(buf, audio, rate, format="WAV", subtype="PCM_16")
    return {"wav": base64.b64encode(buf.getvalue()).decode("ascii"), "words": words, "duration": round(t, 3)}


def transcribe(audio_bytes):
    import numpy as np
    pcm = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
        input=audio_bytes, capture_output=True, timeout=30, check=True,
    ).stdout
    samples = np.frombuffer(pcm, dtype=np.float32)
    if samples.size < 1600:
        return ""
    result = moonshine().transcribe(samples[np.newaxis, :], MOONSHINE_MODEL)
    return " ".join(result).strip() if isinstance(result, list) else str(result).strip()


class Handler(BaseHTTPRequestHandler):
    server_version = "LittleHeroesVoiceExtras/1"

    def _ensure_trace_ctx(self):
        ctx = getattr(self, "_trace_ctx", None)
        if ctx is None:
            ctx = extract_trace_context(getattr(self, "headers", None))
            self._trace_ctx = ctx
            self._request_id = ctx["requestId"]
        return ctx

    def log_message(self, fmt, *args):
        msg = fmt % args if args else str(fmt)
        ctx = self._ensure_trace_ctx()
        log_json(
            "INFO",
            "http_access",
            message=msg,
            client=self.address_string(),
            path=getattr(self, "path", None),
            requestId=ctx["requestId"],
            traceId=ctx["traceId"],
            spanId=ctx["spanId"],
        )

    def send_json(self, status, data):
        ctx = self._ensure_trace_ctx()
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        req_id = ctx.get("requestId")
        if isinstance(req_id, str) and not CTRL_RE.search(req_id) and REQUEST_ID_RE.fullmatch(req_id):
            self.send_header("X-Request-Id", req_id)
        tp = ctx.get("traceparent")
        if isinstance(tp, str) and not CTRL_RE.search(tp) and TRACEPARENT_RE.fullmatch(tp):
            self.send_header("traceparent", tp)
        self.end_headers()
        self.wfile.write(body)

    def read_body(self, limit):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > limit:
            return None
        return self.rfile.read(length)

    def do_GET(self):
        self._trace_ctx = extract_trace_context(self.headers)
        self._request_id = self._trace_ctx["requestId"]
        if self.path == "/health":
            return self.send_json(200, available())
        self.send_json(404, {"error": "not found"})

    def do_POST(self):
        self._trace_ctx = extract_trace_context(self.headers)
        self._request_id = self._trace_ctx["requestId"]
        trace_id = self._trace_ctx["traceId"]
        span_id = self._trace_ctx["spanId"]
        lock_wait_ms = 0.0
        render_ms = 0.0
        render_start = None
        try:
            if self.path == "/kokoro":
                raw = self.read_body(64 * 1024)
                data = json.loads(raw or b"{}")
                text = str(data.get("text") or "").strip()[:MAX_TEXT]
                if not text:
                    log_json(
                        "WARNING",
                        "voice_extras_request",
                        message="POST /kokoro 400",
                        path=self.path,
                        status=400,
                        lockWaitMs=0.0,
                        renderMs=0.0,
                        requestId=self._request_id,
                        traceId=trace_id,
                        spanId=span_id,
                    )
                    return self.send_json(400, {"error": "text is required"})
                voice = str(data.get("voice") or DEFAULT_VOICE)
                voice = voice if VOICE_RE.match(voice) else DEFAULT_VOICE
                speed = min(1.3, max(0.6, float(data.get("speed") or 0.9)))
                wait_start = time.monotonic()
                with _lock:  # one story at a time: the Pi has 4 cores and 4 GB
                    lock_wait_ms = round((time.monotonic() - wait_start) * 1000.0, 2)
                    _record_lock_wait(lock_wait_ms)
                    render_start = time.monotonic()
                    result = read_story(text, voice, speed)
                    render_ms = round((time.monotonic() - render_start) * 1000.0, 2)
                _record_success()
                log_json(
                    "INFO",
                    "voice_extras_request",
                    message="POST /kokoro 200",
                    path=self.path,
                    status=200,
                    lockWaitMs=lock_wait_ms,
                    renderMs=render_ms,
                    requestId=self._request_id,
                    traceId=trace_id,
                    spanId=span_id,
                )
                return self.send_json(200, result)
            if self.path == "/moonshine":
                raw = self.read_body(MAX_AUDIO)
                if not raw:
                    log_json(
                        "WARNING",
                        "voice_extras_request",
                        message="POST /moonshine 400",
                        path=self.path,
                        status=400,
                        lockWaitMs=0.0,
                        renderMs=0.0,
                        requestId=self._request_id,
                        traceId=trace_id,
                        spanId=span_id,
                    )
                    return self.send_json(400, {"error": "send the recording as the body"})
                wait_start = time.monotonic()
                with _lock:
                    lock_wait_ms = round((time.monotonic() - wait_start) * 1000.0, 2)
                    _record_lock_wait(lock_wait_ms)
                    render_start = time.monotonic()
                    transcript = transcribe(raw)
                    render_ms = round((time.monotonic() - render_start) * 1000.0, 2)
                _record_success()
                log_json(
                    "INFO",
                    "voice_extras_request",
                    message="POST /moonshine 200",
                    path=self.path,
                    status=200,
                    lockWaitMs=lock_wait_ms,
                    renderMs=render_ms,
                    requestId=self._request_id,
                    traceId=trace_id,
                    spanId=span_id,
                )
                return self.send_json(200, {"text": transcript})
            self.send_json(404, {"error": "not found"})
        except Exception as err:  # never crash the service on one bad request
            if render_start is not None and render_ms == 0.0:
                render_ms = round((time.monotonic() - render_start) * 1000.0, 2)
            consecutive = _record_error()
            tb = traceback.format_exc()
            log_json(
                "ERROR",
                "voice_extras_error",
                message=f"POST {self.path} 500: {type(err).__name__}",
                path=self.path,
                status=500,
                lockWaitMs=lock_wait_ms,
                renderMs=render_ms,
                requestId=self._request_id,
                traceId=trace_id,
                spanId=span_id,
                errorType=type(err).__name__,
                error=str(err)[:300],
                traceback=tb,
                consecutiveErrors=consecutive,
            )
            if consecutive >= ALERT_THRESHOLD:
                notify_repeated_errors(
                    self.path,
                    type(err).__name__,
                    consecutive,
                    self._request_id,
                    trace_id=trace_id,
                    span_id=span_id,
                )
            self.send_json(500, {"error": "Internal voice extras error", "requestId": self._request_id})


if __name__ == "__main__":
    host = os.environ.get("VOICE_EXTRAS_HOST", "127.0.0.1")
    port = int(os.environ.get("VOICE_EXTRAS_PORT", "5010"))
    ThreadingHTTPServer((host, port), Handler).serve_forever()
