#!/usr/bin/env python3
"""Check marketplace.json, extensions/*.json, payloads/, repository.json
and the README table agree with each other.

Stdlib only. Run from anywhere: python3 scripts/validate.py
Exits non-zero and prints one line per problem when they drift.
Malformed shapes are reported, never crashed on.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = "https://raw.githubusercontent.com/callmedark44/seanime-extensions/main"
SHARED_FIELDS = ("name", "version", "type", "author", "description",
                 "language", "lang", "icon", "website", "readme", "notes")
TYPES = {"plugin", "manga-provider", "anime-torrent-provider", "custom-source",
         "onlinestream-provider", "anime-provider"}
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
README_ROW_RE = re.compile(r"\| (.+?) \| `([^`]+)` \| (.+?) \| (.+?) \|")

errors = []


def err(msg):
    errors.append(msg)


def load(path):
    try:
        with path.open(encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:  # noqa: BLE001 - report and keep checking the rest
        err(f"{path.relative_to(ROOT)}: invalid JSON ({e})")
        return None


def main():
    manifests = {}
    names = {}
    ext_dir = ROOT / "extensions"
    for path in sorted(ext_dir.glob("*.json")) if ext_dir.is_dir() else []:
        m = load(path)
        if m is None:
            continue
        if not isinstance(m, dict):
            err(f"{path.name}: manifest is not a JSON object")
            continue
        mid = m.get("id")
        if mid != path.stem:
            err(f"{path.name}: id {mid!r} does not match filename")
            continue
        if mid in manifests:
            err(f"{path.name}: duplicate id {mid!r}")
            continue
        manifests[mid] = (path, m)
        if m.get("isDevelopment") is not False:
            err(f"{path.name}: isDevelopment must be false in the published marketplace")
        if "payload" in m:
            err(f"{path.name}: embedded payload duplicates payloadURI; remove it (drift + ~130KB per fetch)")
        if m.get("type") not in TYPES:
            err(f"{path.name}: unknown type {m.get('type')!r}")
        if not isinstance(m.get("version"), str) or not VERSION_RE.match(m["version"]):
            err(f"{path.name}: version {m.get('version')!r} is not x.y.z")
        for field in ("name", "author", "description", "language", "lang"):
            if not isinstance(m.get(field), str) or not m[field]:
                err(f"{path.name}: {field} missing or not a non-empty string")
        name = m.get("name")
        if isinstance(name, str):
            if name in names:
                err(f"{path.name}: display name {name!r} duplicates {names[name]}")
            names[name] = path.name
        if m.get("manifestURI") != f"{RAW}/extensions/{path.name}":
            err(f"{path.name}: manifestURI {m.get('manifestURI')!r} != {RAW}/extensions/{path.name}")
        payload_uri = m.get("payloadURI")
        if not isinstance(payload_uri, str) or not payload_uri.startswith(f"{RAW}/payloads/"):
            err(f"{path.name}: payloadURI {payload_uri!r} is not under {RAW}/payloads/")
        else:
            payload_name = payload_uri[len(f"{RAW}/payloads/"):]
            if "/" in payload_name or Path(payload_name).stem != mid:
                err(f"{path.name}: payloadURI file {payload_name!r} stem != id")
            elif not (ROOT / "payloads" / payload_name).is_file():
                err(f"{path.name}: payloadURI {payload_uri!r} has no matching file in payloads/")
            elif (ROOT / "payloads" / payload_name).stat().st_size == 0:
                err(f"payloads/{payload_name}: empty payload")
            lang_ext = {".ts": "typescript", ".js": "javascript"}.get(Path(payload_name).suffix)
            if lang_ext and m.get("language") != lang_ext:
                err(f"{path.name}: language {m.get('language')!r} != {lang_ext} for {payload_name}")
        icon = m.get("icon")
        if isinstance(icon, str) and icon.startswith(f"{RAW}/"):
            icon_path = ROOT / icon[len(RAW) + 1:]
            if not icon_path.is_file():
                err(f"{path.name}: icon {icon!r} has no matching file in repo")

    payload_dir = ROOT / "payloads"
    payload_files = {p.name for p in payload_dir.iterdir() if p.is_file()} if payload_dir.is_dir() else set()
    referenced = {m["payloadURI"].rsplit("/", 1)[-1] for _, m in manifests.values()
                  if isinstance(m.get("payloadURI"), str)}
    for name in sorted(payload_files - referenced):
        err(f"payloads/{name}: not referenced by any manifest")

    marketplace = load(ROOT / "marketplace.json")
    if not isinstance(marketplace, list):
        err("marketplace.json: not a JSON array")
        marketplace = []
    market_ids = []
    for entry in marketplace:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            err(f"marketplace.json: entry without string id: {entry!r:.80}")
            continue
        market_ids.append(entry["id"])
    if len(market_ids) != len(set(market_ids)):
        err("marketplace.json: duplicate ids")
    market_id_set = set(market_ids)
    for mid in sorted(set(manifests) - market_id_set):
        err(f"marketplace.json: missing entry for manifest {mid!r}")
    for mid in sorted(market_id_set - set(manifests)):
        err(f"marketplace.json: entry {mid!r} has no manifest in extensions/")
    for entry in marketplace:
        if not isinstance(entry, dict) or entry.get("id") not in manifests:
            continue
        _, m = manifests[entry["id"]]
        for field in SHARED_FIELDS:
            if entry.get(field, "") != m.get(field, ""):
                err(f"marketplace.json[{entry['id']}].{field}={entry.get(field)!r} != manifest {m.get(field)!r}")
        if entry.get("manifestURI") != m.get("manifestURI"):
            err(f"marketplace.json[{entry['id']}].manifestURI != manifest manifestURI")

    repository = load(ROOT / "repository.json")
    if not isinstance(repository, dict):
        err("repository.json: not a JSON object")
        repository = {}
    repo_urls = repository.get("urls", [])
    if not isinstance(repo_urls, list) or not all(isinstance(u, str) for u in repo_urls):
        err("repository.json: urls is not a list of strings")
        repo_urls = [u for u in repo_urls if isinstance(u, str)] if isinstance(repo_urls, list) else []
    if len(repo_urls) != len(set(repo_urls)):
        err("repository.json: duplicate urls")
    expected_urls = {
        f"{RAW}/extensions/{path.name}"
        for path, m in manifests.values()
        if m.get("type") != "plugin"
    }
    repo_url_set = set(repo_urls)
    for url in sorted(expected_urls - repo_url_set):
        err(f"repository.json: missing non-plugin manifest {url}")
    for url in sorted(repo_url_set - expected_urls):
        err(f"repository.json: unexpected url {url} (plugin or unknown manifest)")

    try:
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
    except OSError as e:
        err(f"README.md: unreadable ({e})")
        readme = ""
    rows = {}
    for line in readme.splitlines():
        match = README_ROW_RE.match(line)
        if match:
            if match.group(2) in rows:
                err(f"README.md: duplicate Contents row for {match.group(2)!r}")
            rows[match.group(2)] = (match.group(1), match.group(3), match.group(4))
    for mid, (_, m) in manifests.items():
        if mid not in rows:
            err(f"README.md: no Contents row for {mid!r}")
        elif rows[mid] != (m.get("name"), m.get("type"), m.get("author")):
            err(f"README.md: row for {mid!r} is {rows[mid]}, manifest has "
                f"{(m.get('name'), m.get('type'), m.get('author'))}")
    for mid in sorted(set(rows) - set(manifests)):
        err(f"README.md: Contents row {mid!r} has no manifest")

    if errors:
        print(f"{len(errors)} problem(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    print(f"OK: {len(manifests)} manifests, {len(marketplace)} marketplace entries, "
          f"{len(repo_urls)} repository urls, README table all agree")
    return 0


if __name__ == "__main__":
    sys.exit(main())
