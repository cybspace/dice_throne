#!/usr/bin/env python3
"""
Single-command release & git shipper for DICE THRONE: ДУЭЛИ.
Combines optional version bump, project verification, headless browser tests,
and git add/commit/push into one token-efficient invocation.

Usage:
  python scripts/ship.py -m "docs: update architecture notes"
  python scripts/ship.py --bump patch -m "add muted UI pluck sound"
  python scripts/ship.py --bump v0.8.0 -m "new season update"
  python scripts/ship.py --no-push -m "wip local commit"
"""

from __future__ import annotations

import argparse
import http.server
import os
import re
import socketserver
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def run_cmd(args: list[str], *, cwd: Path = ROOT) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def get_current_version() -> str:
    app_src = (WEB / "js" / "app.js").read_text(encoding="utf-8")
    m = re.search(r"APP_VERSION\s*=\s*['\"](v\d+\.\d+\.\d+)['\"]", app_src)
    if not m:
        raise SystemExit("[FAIL] Could not parse APP_VERSION from web/js/app.js")
    return m.group(1)


def resolve_next_version(spec: str) -> str:
    if re.fullmatch(r"v\d+\.\d+\.\d+", spec):
        return spec
    cur = get_current_version()
    major, minor, patch = (int(x) for x in cur.lstrip("v").split("."))
    if spec == "patch":
        return f"v{major}.{minor}.{patch + 1}"
    if spec == "minor":
        return f"v{major}.{minor + 1}.0"
    if spec == "major":
        return f"v{major + 1}.0.0"
    raise SystemExit(
        f"[FAIL] Invalid --bump value {spec!r}: expected patch, minor, major, or vX.Y.Z"
    )


def changed_files() -> list[str]:
    res = run_cmd(["git", "status", "--porcelain"])
    if res.returncode != 0:
        raise SystemExit(f"[FAIL] git status failed: {res.stderr.strip()}")
    files: list[str] = []
    for line in res.stdout.splitlines():
        if not line.strip():
            continue
        path_part = line[3:].strip()
        if " -> " in path_part:
            path_part = path_part.split(" -> ", 1)[1].strip()
        files.append(path_part.strip('"'))
    return files


def run_verify() -> None:
    res = run_cmd([sys.executable, str(ROOT / "tests" / "verify_project.py")])
    if res.returncode != 0:
        fails = [ln for ln in res.stdout.splitlines() if "[FAIL]" in ln]
        detail = "\n".join(fails) if fails else (res.stdout + "\n" + res.stderr).strip()
        raise SystemExit(f"[FAIL] verify_project.py failed:\n{detail}")


def find_browser() -> str | None:
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def run_browser_tests() -> str:
    browser = find_browser()
    if not browser:
        return "skipped (no Chrome/Edge)"

    class Handler(http.server.SimpleHTTPRequestHandler):
        extensions_map = {
            **http.server.SimpleHTTPRequestHandler.extensions_map,
            ".js": "application/javascript; charset=utf-8",
            ".svg": "image/svg+xml",
            ".mp3": "audio/mpeg",
            ".wav": "audio/wav",
        }

        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(WEB), **kwargs)

        def log_message(self, format, *args):
            pass

    class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        res = subprocess.run(
            [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--no-sandbox",
                "--virtual-time-budget=18000",
                "--dump-dom",
                f"http://127.0.0.1:{port}/test.html",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=35,
        )
        if res.returncode != 0 or "TESTS_PASSED" not in res.stdout:
            raise SystemExit(
                f"[FAIL] web/test.html failed in {os.path.basename(browser)} (rc={res.returncode})."
            )
        return f"passed ({os.path.basename(browser)})"
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Verify, optionally bump version, commit, and push in one command."
    )
    parser.add_argument("-m", "--message", help="Git commit message")
    parser.add_argument("positional_message", nargs="?", help="Optional positional commit message")
    parser.add_argument(
        "--bump",
        help="Bump APP_VERSION before committing: patch | minor | major | vX.Y.Z",
    )
    parser.add_argument(
        "--skip-verify",
        action="store_true",
        help="Skip tests/verify_project.py",
    )
    parser.add_argument(
        "--browser-tests",
        choices=("auto", "always", "never"),
        default="auto",
        help="Run web/test.html in headless Chrome/Edge (auto = when web/js or web/index.html changed)",
    )
    parser.add_argument(
        "--no-push",
        action="store_true",
        help="Commit locally without pushing to remote",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Run checks and print planned git action without modifying git",
    )
    args = parser.parse_args()

    msg = (args.message or args.positional_message or "").strip()
    if not msg:
        raise SystemExit('[FAIL] Commit message required: python scripts/ship.py -m "message"')

    bumped_ver: str | None = None
    if args.bump:
        bumped_ver = resolve_next_version(args.bump)
        if not args.dry_run:
            bump_res = run_cmd([sys.executable, str(ROOT / "scripts" / "bump_version.py"), bumped_ver])
            if bump_res.returncode != 0:
                raise SystemExit(
                    f"[FAIL] bump_version.py failed: {(bump_res.stdout + bump_res.stderr).strip()}"
                )
        if not msg.startswith(f"{bumped_ver}:") and not msg.startswith(f"{bumped_ver} "):
            msg = f"{bumped_ver}: {msg}"

    files = changed_files()
    if not files and not args.dry_run:
        print("[OK] Nothing to commit (working tree clean).")
        return 0

    if not args.skip_verify:
        run_verify()

    web_code_changed = any(
        f.startswith("web/js/") or f in ("web/index.html", "web/test.html") for f in files
    )
    browser_status = "skipped"
    if args.browser_tests == "always" or (args.browser_tests == "auto" and web_code_changed):
        browser_status = run_browser_tests()

    if args.dry_run:
        ver_note = f" (bump -> {bumped_ver})" if bumped_ver else ""
        print(
            f"[DRY-RUN] files={len(files)}{ver_note}, verify=ok, browser_tests={browser_status}, msg={msg!r}"
        )
        return 0

    add_res = run_cmd(["git", "add", "-A"])
    if add_res.returncode != 0:
        raise SystemExit(f"[FAIL] git add failed: {add_res.stderr.strip()}")

    commit_res = run_cmd(["git", "commit", "-m", msg])
    if commit_res.returncode != 0:
        detail = (commit_res.stdout + "\n" + commit_res.stderr).strip()
        raise SystemExit(f"[FAIL] git commit failed:\n{detail}")

    sha = run_cmd(["git", "rev-parse", "--short", "HEAD"]).stdout.strip()
    branch = run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip()

    push_status = "local only (--no-push)"
    if not args.no_push:
        push_res = run_cmd(["git", "push", "origin", branch])
        if push_res.returncode != 0:
            raise SystemExit(f"[FAIL] git push failed: {push_res.stderr.strip()}")
        push_status = f"pushed to origin/{branch}"

    ver_tag = f" | {bumped_ver}" if bumped_ver else ""
    print(f"[OK] {sha} ({push_status}){ver_tag} | {len(files)} file(s) | verify=ok | tests={browser_status}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
