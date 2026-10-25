"""Keep pipeline tests away from configured storage and external AI services."""

import os
import tempfile
import urllib.request
from pathlib import Path

import pytest


_sandbox = tempfile.TemporaryDirectory(prefix="klipin-python-tests-")
_env_names = (
    "KLIPIN_STORAGE_DIR", "KLIPIN_TEMP_DIR", "KLIPIN_UPLOAD_DIR", "KLIPIN_CACHE_DIR",
    "GROQ_API_KEY", "GEMINI_API_KEY",
)
_original_env = {name: os.environ.get(name) for name in _env_names}
for name in _env_names[:4]:
    os.environ[name] = str(Path(_sandbox.name) / name.lower())
for name in _env_names[4:]:
    os.environ.pop(name, None)


@pytest.fixture(autouse=True)
def no_external_ai(monkeypatch):
    def blocked(*args, **kwargs):
        raise AssertionError("Tests must inject an AI transport or model stub")

    monkeypatch.setattr(urllib.request, "urlopen", blocked)
    monkeypatch.setattr("backend_python.transcription.FASTER_WHISPER_AVAILABLE", False)


def pytest_unconfigure(config):
    for name, value in _original_env.items():
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value
    _sandbox.cleanup()
