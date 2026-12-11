# Agent Verification Guide

For general repository conventions, deployment architecture, and Node/Firebase workflows, see `CLAUDE.md`.

## AGY Python Microservice (`little-heroes-agy-service/`)

Pull requests targeting `main` run the `agy-service` job in `.github/workflows/ci.yml` on Python 3.12. Run these exact commands from the repository root to reproduce the CI checks locally before pushing:

1. **Compile Python bytecode** (catches syntax errors across all Python files):
   ```bash
   python -m compileall -q little-heroes-agy-service
   ```

2. **Install Python dependencies** (ideally inside a Python 3.12 virtual environment):
   ```bash
   python -m pip install -r little-heroes-agy-service/requirements.txt
   ```

3. **Run FastAPI import and `/health` route smoke check** (runs without `GOOGLE_APPLICATION_CREDENTIALS`, Firestore connectivity, or API keys):
   ```bash
   PYTHONPATH=little-heroes-agy-service python -c "from fastapi import FastAPI; from main import app; assert isinstance(app, FastAPI); routes = {r.path for r in app.routes}; assert '/health' in routes, f'/health missing from {sorted(routes)}'"
   ```

4. **Build the Docker image** (validates `little-heroes-agy-service/Dockerfile` without pushing):
   ```bash
   docker build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```
   To mirror the CI Buildx invocation locally:
   ```bash
   docker buildx build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```
