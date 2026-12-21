"""Auto-discover and run all AGY Python test modules in isolated subprocesses.

Running each test file in its own ``python -m pytest -v`` subprocess prevents
import-time ``sys.modules`` stubs (for example in ``test_health_and_errors.py``
and ``tests/test_parent_report_contract.py``) and FastAPI
``app.dependency_overrides`` from bleeding across test suites.
"""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys

SERVICE_DIR = Path(__file__).resolve().parent


def discover_test_files(service_dir: Path = SERVICE_DIR) -> list[Path]:
    """Return sorted relative paths of all ``test_*.py`` files in root and ``tests/``."""
    discovered: set[Path] = set()

    for path in service_dir.glob("test_*.py"):
        if path.is_file():
            discovered.add(path.relative_to(service_dir))

    tests_dir = service_dir / "tests"
    if tests_dir.is_dir():
        for path in tests_dir.rglob("test_*.py"):
            if not path.is_file():
                continue
            rel = path.relative_to(service_dir)
            if any(part == "__pycache__" or part.startswith(".") for part in rel.parts):
                continue
            discovered.add(rel)

    return sorted(discovered, key=lambda p: p.as_posix())


def _write_line(message: str, *, error: bool = False, flush: bool = False) -> None:
    stream = sys.stderr if error else sys.stdout
    stream.write(f"{message}\n")
    if flush:
        stream.flush()


def run_test_suite(service_dir: Path = SERVICE_DIR) -> int:
    """Discover and execute every AGY test module in an isolated pytest subprocess."""
    test_files = discover_test_files(service_dir)
    if not test_files:
        _write_line(
            f"ERROR: No test_*.py files discovered in {service_dir} or {service_dir / 'tests'}.",
            error=True,
        )
        return 1

    _write_line(f"Discovered {len(test_files)} AGY test modules:")
    for rel_path in test_files:
        _write_line(f"  - {rel_path.as_posix()}")

    failed: list[str] = []
    for rel_path in test_files:
        rel_str = rel_path.as_posix()
        _write_line(f"\n=== Running {rel_str} ===", flush=True)
        result = subprocess.run(
            [sys.executable, "-m", "pytest", "-v", rel_str],
            cwd=service_dir,
            check=False,
        )
        if result.returncode != 0:
            failed.append(rel_str)

    passed_count = len(test_files) - len(failed)
    _write_line(f"\nAGY test summary: {passed_count}/{len(test_files)} modules passed.")
    if failed:
        _write_line(f"Failed modules: {', '.join(failed)}", error=True)
        return 1
    return 0


def main() -> int:
    return run_test_suite()


if __name__ == "__main__":
    raise SystemExit(main())
