#!/usr/bin/env python3
"""
Atomic APP_VERSION bumper for DICE THRONE: ДУЭЛИ.
Synchronously updates:
  - web/js/app.js (APP_VERSION)
  - web/index.html (?v= on CSS/JS, #home-version, and full <script type="importmap"> rebuilt from web/js/**/*.js)
  - web/sw.js (CACHE_NAME, ASSETS_CACHE_NAME)
  - web/assets/manifest.json (appVersion)
  - GEMINI.md, GAME_DESIGN.md, ARCHITECTURE.md, ROADMAP.md (header version badges)

Usage:
  python scripts/bump_version.py v0.6.4
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def bump(ver: str) -> None:
    if not re.fullmatch(r"v\d+\.\d+\.\d+", ver):
        raise SystemExit(f"Invalid version {ver!r}: expected format vX.Y.Z (e.g. v0.6.4)")
    ver_num = ver.lstrip("v")

    # 1. web/js/app.js
    app_path = WEB / "js" / "app.js"
    app_src = app_path.read_text(encoding="utf-8")
    app_new, n = re.subn(
        r"(APP_VERSION\s*=\s*['\"])v\d+\.\d+\.\d+(['\"])",
        rf"\g<1>{ver}\g<2>",
        app_src,
        count=1,
    )
    if n != 1:
        raise SystemExit("Failed to update APP_VERSION in web/js/app.js")
    app_path.write_text(app_new, encoding="utf-8")

    # 2. web/index.html (CSS/JS query params, #home-version, and complete importmap)
    html_path = WEB / "index.html"
    html = html_path.read_text(encoding="utf-8")
    css_assets = sorted(f.name for f in (WEB / "css").glob("*.css"))
    for asset in (*css_assets, "app.js"):
        html = re.sub(
            rf"({re.escape(asset)}\?v=)\d+\.\d+\.\d+",
            rf"\g<1>{ver_num}",
            html,
        )
    html = re.sub(
        r'(<span\s+id="home-version">)v\d+\.\d+\.\d+(</span>)',
        rf"\g<1>{ver}\g<2>",
        html,
    )

    js_files = sorted(
        "./" + f.relative_to(WEB).as_posix() for f in (WEB / "js").rglob("*.js")
    )
    import_lines = [f'      "{rel}": "{rel}?v={ver_num}"' for rel in js_files]
    importmap_block = (
        '<script type="importmap">\n'
        "  {\n"
        '    "imports": {\n'
        + ",\n".join(import_lines)
        + "\n    }\n"
        "  }\n"
        "  </script>"
    )
    html, n = re.subn(
        r'<script\s+type=["\']importmap["\']\s*>.*?</script>',
        importmap_block,
        html,
        count=1,
        flags=re.S,
    )
    if n != 1:
        raise SystemExit("Failed to update <script type='importmap'> in web/index.html")
    html_path.write_text(html, encoding="utf-8")

    # 3. web/sw.js
    sw_path = WEB / "sw.js"
    sw_src = sw_path.read_text(encoding="utf-8")
    sw_src = re.sub(
        r"(CACHE_NAME\s*=\s*['\"]dtl-code-)v\d+\.\d+\.\d+(['\"])",
        rf"\g<1>{ver}\g<2>",
        sw_src,
    )
    sw_src = re.sub(
        r"(ASSETS_CACHE_NAME\s*=\s*['\"]dtl-assets-)v\d+\.\d+\.\d+(['\"])",
        rf"\g<1>{ver}\g<2>",
        sw_src,
    )
    sw_path.write_text(sw_src, encoding="utf-8")

    # 4. web/assets/manifest.json
    am_path = WEB / "assets" / "manifest.json"
    am_data = json.loads(am_path.read_text(encoding="utf-8"))
    am_data["appVersion"] = ver
    am_path.write_text(json.dumps(am_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 5. Root SSOT markdown headers
    for doc_name in ("GEMINI.md", "GAME_DESIGN.md", "ARCHITECTURE.md", "ROADMAP.md"):
        doc_path = ROOT / doc_name
        lines = doc_path.read_text(encoding="utf-8").splitlines(keepends=True)
        updated = False
        for i in range(min(6, len(lines))):
            if re.search(r"`v\d+\.\d+\.\d+`", lines[i]):
                lines[i] = re.sub(r"`v\d+\.\d+\.\d+`", f"`{ver}`", lines[i], count=1)
                updated = True
                break
        if not updated:
            raise SystemExit(f"Could not find version badge in top 6 lines of {doc_name}")
        doc_path.write_text("".join(lines), encoding="utf-8")

    print(f"Bumped project version to {ver} ({len(js_files)} ESM modules in importmap).")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/bump_version.py vX.Y.Z")
    bump(sys.argv[1])
