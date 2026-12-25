#!/usr/bin/env python3
"""
Zero-dependency (Python 3 stdlib) project verifier for Dice Throne Lite.
Checks:
  1. Synchronized APP_VERSION across web/js/app.js, web/index.html, web/sw.js, and all 4 root .md headers.
  2. PWA manifest.webmanifest (relative start_url/scope, existing non-empty icons).
  3. Service Worker web/sw.js (all code .js/.css in PRECACHE_ASSETS, paths exist, navigate -> ./index.html).
  4. Asset manifest web/assets/manifest.json (paths exist, total asset budget <= 1024 KB).
  5. HTML & security lint (no sync telegram-web-app.js, no hardcoded bot tokens, all static getElementById match index.html).
  6. ESM import graph (relative imports resolve; js/engine/ imports zero forbidden layers/globals).
  7. Local HTTP smoke-test on 127.0.0.1:0 (HTTP 200 and non-empty body for every asset).
"""

from __future__ import annotations

import functools
import http.server
import json
import re
import socketserver
import subprocess
import sys
import threading
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"

MAX_REPO_FILE_BYTES = 1024 * 1024  # 1 MB hard cap for tracked/unignored repo files
FORBIDDEN_REPO_SUFFIXES = (".psd", ".xcf", ".ai", ".eps", ".tif", ".tiff", ".bmp", ".raw", ".pem", ".key")
# Populated during P2 rebranding ("Bone & Ash") to guard against legacy brand string regressions:
FORBIDDEN_LEGACY_BRAND_STRINGS: tuple[str, ...] = ()

errors: list[str] = []


def fail(msg: str) -> None:
    errors.append(msg)
    print(f"[FAIL] {msg}")


def ok(msg: str) -> None:
    print(f"[OK]   {msg}")


def check_versions() -> None:
    app_src = (WEB / "js" / "app.js").read_text(encoding="utf-8")
    m = re.search(r"APP_VERSION\s*=\s*['\"](v\d+\.\d+\.\d+)['\"]", app_src)
    if not m:
        fail("Could not parse APP_VERSION in web/js/app.js")
        return
    ver = m.group(1)
    ver_num = ver.lstrip("v")

    html = (WEB / "index.html").read_text(encoding="utf-8")
    css_assets = sorted(f.name for f in (WEB / "css").glob("*.css"))
    if not css_assets:
        fail("No CSS files found under web/css/")
    for asset in (*css_assets, "app.js"):
        if f"{asset}?v={ver_num}" not in html:
            fail(f"web/index.html missing ?v={ver_num} on {asset}")
    if f'id="home-version">{ver}<' not in html:
        fail(f"web/index.html #home-version does not match {ver}")

    # Verify <script type="importmap"> covers every web/js/**/*.js with ?v=<ver_num>
    im_match = re.search(
        r'<script\s+type=["\']importmap["\']\s*>(.*?)</script>', html, re.S
    )
    if not im_match:
        fail('web/index.html missing <script type="importmap"> for atomic ESM versioning')
    else:
        try:
            im_data = json.loads(im_match.group(1))
            imports = im_data.get("imports", {})
        except Exception as exc:
            fail(f"Invalid JSON in <script type='importmap'>: {exc}")
            imports = {}
        expected_js = sorted(
            "./" + f.relative_to(WEB).as_posix() for f in (WEB / "js").rglob("*.js")
        )
        for rel_js in expected_js:
            expected_target = f"{rel_js}?v={ver_num}"
            if imports.get(rel_js) != expected_target:
                fail(
                    f"importmap mismatch for {rel_js}: expected {expected_target!r}, got {imports.get(rel_js)!r}"
                )
        extra_keys = set(imports.keys()) - set(expected_js)
        for extra in sorted(extra_keys):
            fail(f"importmap has stale/unknown entry: {extra}")

    sw_text = (WEB / "sw.js").read_text(encoding="utf-8")
    for cache_var, prefix in (("CACHE_NAME", "dtl-code-"), ("ASSETS_CACHE_NAME", "dtl-assets-")):
        if f"{cache_var} = '{prefix}{ver}'" not in sw_text and f'{cache_var} = "{prefix}{ver}"' not in sw_text:
            fail(f"web/sw.js {cache_var} does not match {prefix}{ver}")

    am_data = json.loads((WEB / "assets" / "manifest.json").read_text(encoding="utf-8"))
    if am_data.get("appVersion") != ver:
        fail(f"web/assets/manifest.json appVersion ({am_data.get('appVersion')!r}) does not match {ver!r}")

    if "./sw.js?v=" not in app_src:
        fail("web/js/app.js must register versioned ./sw.js?v=... to avoid stale SW HTTP cache in WebView")

    for doc_name in ("GEMINI.md", "GAME_DESIGN.md", "ARCHITECTURE.md", "ROADMAP.md"):
        doc_path = ROOT / doc_name
        if not doc_path.is_file():
            fail(f"Missing SSOT doc: {doc_name}")
            continue
        header = "\n".join(doc_path.read_text(encoding="utf-8").splitlines()[:6])
        if f"`{ver}`" not in header:
            fail(f"{doc_name} header version does not match `{ver}`")

    ok(f"Synchronized version validated ({ver} across app.js, index.html, sw.js, assets/manifest.json, and 4 .md docs)")


def check_manifest() -> None:
    manifest_path = WEB / "manifest.webmanifest"
    if not manifest_path.is_file():
        fail("Missing web/manifest.webmanifest")
        return
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    for field in ("start_url", "scope"):
        val = data.get(field, "")
        if not isinstance(val, str) or not val.startswith("./"):
            fail(f"manifest.webmanifest {field} must be relative './' (got {val!r})")
    icons = data.get("icons", [])
    if not icons:
        fail("manifest.webmanifest has no icons")
    for icon in icons:
        rel = icon.get("src", "").lstrip("./")
        p = WEB / rel
        if not p.is_file() or p.stat().st_size == 0:
            fail(f"Manifest icon missing or empty: {rel}")
    ok("manifest.webmanifest validated")


def check_sw() -> None:
    sw_path = WEB / "sw.js"
    if not sw_path.is_file():
        fail("Missing web/sw.js")
        return
    sw_text = sw_path.read_text(encoding="utf-8")

    if "req.mode === 'navigate'" not in sw_text or "./index.html" not in sw_text:
        fail("sw.js must map navigate requests to ./index.html")

    sw_code_only = re.sub(r"/\*.*?\*/", "", sw_text, flags=re.S)
    sw_code_only = re.sub(r"//.*", "", sw_code_only)
    if "cache.addAll(" in sw_code_only:
        fail("sw.js must NOT use bare cache.addAll() (reads stale WebView HTTP cache); fetch with _swv + cache: 'no-store'")
    if "cache: 'no-store'" not in sw_code_only and 'cache: "no-store"' not in sw_code_only:
        fail("sw.js must bypass WebView HTTP cache via { cache: 'no-store' }")

    m = re.search(r"PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw_text, re.S)
    if not m:
        fail("Could not parse PRECACHE_ASSETS array in web/sw.js")
        return

    precache_entries = re.findall(r"['\"]([^'\"]+)['\"]", m.group(1))
    precache_set = set()
    for entry in precache_entries:
        if entry == "./":
            continue
        norm = entry.lstrip("./")
        precache_set.add(norm)
        target = WEB / norm
        if not target.is_file():
            fail(f"sw.js PRECACHE_ASSETS path does not exist: {entry}")

    # Every code file under web/js/ and web/css/ must be precached
    for folder in ("js", "css"):
        for f in (WEB / folder).rglob("*"):
            if f.is_file() and f.suffix in (".js", ".css"):
                rel = f.relative_to(WEB).as_posix()
                if rel not in precache_set:
                    fail(f"Code file missing from sw.js PRECACHE_ASSETS: ./{rel}")

    ok(f"sw.js validated ({len(precache_set)} precached paths)")


def check_asset_manifest() -> None:
    am_path = WEB / "assets" / "manifest.json"
    if not am_path.is_file():
        fail("Missing web/assets/manifest.json")
        return
    data = json.loads(am_path.read_text(encoding="utf-8"))
    budget_kb = data.get("budgetKb", 1024)
    preload_bytes = 0
    for item in data.get("preload", []):
        rel = item.get("path", "").lstrip("./")
        p = WEB / rel
        if not p.is_file() or p.stat().st_size == 0:
            fail(f"Asset manifest preload entry missing/empty: {rel}")
        else:
            preload_bytes += p.stat().st_size
    if preload_bytes > budget_kb * 1024:
        fail(f"Preload asset budget exceeded: {preload_bytes / 1024:.1f} KB > {budget_kb} KB")

    lazy_bytes = 0
    for item in data.get("lazy", []):
        rel = item.get("path", "").lstrip("./")
        p = WEB / rel
        if not p.is_file() or p.stat().st_size == 0:
            fail(f"Asset manifest lazy entry missing/empty: {rel}")
        else:
            lazy_bytes += p.stat().st_size
    if preload_bytes + lazy_bytes > budget_kb * 1024:
        fail(
            f"Total asset budget exceeded: {(preload_bytes + lazy_bytes) / 1024:.1f} KB > {budget_kb} KB"
        )

    stream_budget_kb = data.get("streamBudgetKb", 960)
    stream_bytes = 0
    for item in data.get("stream", []):
        rel = item.get("path", "").lstrip("./")
        p = WEB / rel
        if not p.is_file() or p.stat().st_size == 0:
            fail(f"Asset manifest stream entry missing/empty: {rel}")
        else:
            stream_bytes += p.stat().st_size
    if stream_bytes > stream_budget_kb * 1024:
        fail(
            f"Stream asset budget exceeded: {stream_bytes / 1024:.1f} KB > {stream_budget_kb} KB"
        )

    # Validate sprite.svg XML and verify every icon/crestIcon referenced in js/data/*.js exists
    sprite_path = WEB / "assets" / "icons" / "sprite.svg"
    try:
        root = ET.parse(sprite_path).getroot()
        symbol_ids = {el.attrib["id"] for el in root.iter() if el.tag.endswith("symbol") and "id" in el.attrib}
    except Exception as exc:
        fail(f"Invalid XML in web/assets/icons/sprite.svg: {exc}")
        symbol_ids = set()

    if symbol_ids:
        for data_js in (WEB / "js" / "data").glob("*.js"):
            src = data_js.read_text(encoding="utf-8")
            for icon_id in re.findall(r"(?:icon|crestIcon)\s*:\s*['\"]([a-z0-9-]+)['\"]", src):
                if icon_id not in symbol_ids:
                    fail(f"Missing SVG symbol #{icon_id} referenced in {data_js.relative_to(ROOT)}")

    stream_info = f", stream {stream_bytes / 1024:.1f} KB / {stream_budget_kb} KB" if data.get("stream") else ""
    ok(
        f"assets/manifest.json & sprite.svg validated (preload {preload_bytes / 1024:.1f} KB + lazy {lazy_bytes / 1024:.1f} KB = {(preload_bytes + lazy_bytes) / 1024:.1f} KB / {budget_kb} KB{stream_info}, {len(symbol_ids)} symbols)"
    )


def check_html_and_ids() -> None:
    index_path = WEB / "index.html"
    html = index_path.read_text(encoding="utf-8")

    if "telegram-web-app.js" in html:
        fail("index.html must NOT load telegram-web-app.js synchronously!")

    html_ids = set(re.findall(r'\bid=["\']([^"\']+)["\']', html))
    bot_token_re = re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{30,}\b")

    for js_file in (WEB / "js").rglob("*.js"):
        src = js_file.read_text(encoding="utf-8")
        if bot_token_re.search(src):
            fail(f"Possible hardcoded Telegram bot token in {js_file.relative_to(ROOT)}")

        for found_id in re.findall(r"document\.getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", src):
            if found_id == "svg-sprite-host":
                continue  # dynamically created by asset-store.js
            if found_id not in html_ids:
                fail(
                    f"getElementById('{found_id}') in {js_file.relative_to(ROOT)} not found in web/index.html"
                )

    ok("HTML, security lint, and getElementById cross-check passed")


def check_esm_graph_and_engine_purity() -> None:
    import_re = re.compile(r"(?:import|export)\s+[^'\"]*?from\s+['\"](\.[^'\"]+)['\"]")
    forbidden_engine_tokens = (
        "window.",
        "document.",
        "localStorage",
        "sessionStorage",
        "WebSocket",
        "RTCPeerConnection",
        "AudioContext",
        "Telegram",
        "Math.random",
    )

    for js_file in list((WEB / "js").rglob("*.js")) + list((WEB / "tests").rglob("*.js")):
        src = js_file.read_text(encoding="utf-8")
        rel_posix = js_file.relative_to(WEB).as_posix()

        for target in import_re.findall(src):
            resolved = (js_file.parent / target).resolve()
            if not resolved.is_file():
                fail(f"Broken ESM import in {rel_posix}: {target}")
            if rel_posix.startswith("js/engine/"):
                res_rel = resolved.relative_to(WEB).as_posix()
                if not (res_rel.startswith("js/engine/") or res_rel.startswith("js/data/")):
                    fail(f"Engine layer violation: {rel_posix} imports {res_rel}")

        if rel_posix.startswith("js/engine/"):
            code_only = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
            code_only = re.sub(r"//.*", "", code_only)
            for tok in forbidden_engine_tokens:
                if tok in code_only:
                    fail(f"Headless engine purity violation: '{tok}' found in {rel_posix}")

    ok("ESM import graph and headless js/engine/ purity verified")


def check_http_smoke() -> None:
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(WEB), **kwargs)

        def log_message(self, format, *args):
            pass

    class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True

    server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        checked = 0
        for f in WEB.rglob("*"):
            if not f.is_file():
                continue
            rel = f.relative_to(WEB).as_posix()
            url = f"http://127.0.0.1:{port}/{rel}"
            with opener.open(url, timeout=5) as resp:
                body = resp.read()
                if resp.status != 200 or len(body) == 0:
                    fail(f"HTTP smoke failed for /{rel}: status={resp.status}, bytes={len(body)}")
            checked += 1
        ok(f"Local HTTP smoke-test passed ({checked} files served with HTTP 200)")
    finally:
        server.shutdown()
        server.server_close()


def check_repo_hygiene() -> None:
    files: list[Path] = []
    try:
        res = subprocess.run(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                rel = line.strip()
                if not rel:
                    continue
                p = ROOT / rel
                if p.is_file():
                    files.append(p)
        else:
            files = [p for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts]
    except Exception:
        files = [p for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts]

    oversized: list[str] = []
    for p in files:
        rel = p.relative_to(ROOT).as_posix()
        size = p.stat().st_size
        if size > MAX_REPO_FILE_BYTES:
            oversized.append(f"{rel} ({size / 1024:.1f} KB)")
        lower = rel.lower()
        if lower.endswith(FORBIDDEN_REPO_SUFFIXES) or lower.endswith(".local.md") or lower.endswith(".notes.md") or Path(rel).name == ".env" or Path(rel).name.startswith(".env."):
            fail(f"Forbidden local note/secret/raw-art file in repo: {rel}")

    for item in oversized:
        fail(f"Oversized file (> 1024 KB) tracked/unignored in repo: {item}")

    if FORBIDDEN_LEGACY_BRAND_STRINGS:
        text_exts = {".html", ".js", ".css", ".json", ".webmanifest", ".md", ".toml", ".yml", ".yaml"}
        for p in files:
            if p.suffix.lower() not in text_exts:
                continue
            rel = p.relative_to(ROOT).as_posix()
            if rel == "tests/verify_project.py":
                continue
            try:
                content = p.read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue
            for forbidden in FORBIDDEN_LEGACY_BRAND_STRINGS:
                if forbidden.lower() in content.lower():
                    fail(f"Forbidden legacy brand string {forbidden!r} found in {rel}")

    ok(f"Repository hygiene validated ({len(files)} tracked/unignored files <= 1024 KB)")


def main() -> int:
    check_versions()
    check_manifest()
    check_sw()
    check_asset_manifest()
    check_html_and_ids()
    check_esm_graph_and_engine_purity()
    check_repo_hygiene()
    check_http_smoke()

    if errors:
        print(f"\nVerification FAILED with {len(errors)} error(s).")
        return 1
    print("\nALL VERIFICATION CHECKS PASSED.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
