#!/usr/bin/env python3
"""Check marketplace.json, extensions/*.json, payloads/, repository.json
and the README table agree with each other.

Stdlib only. Run from anywhere: python3 scripts/validate.py
Exits non-zero and prints one line per problem when they drift.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = "https://raw.githubusercontent.com/callmedark44/seanime-extensions/main"
SHARED_FIELDS = ("name", "version", "type", "author", "description", "language", "lang")

errors = []


def err(msg):
    errors.append(msg)


def load(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001 - report and keep checking the rest
        err(f"{path.relative_to(ROOT)}: invalid JSON ({e})")
        return None


manifests = {}
for path in sorted((ROOT / "extensions").glob("*.json")):
    m = load(path)
    if m is None:
        continue
    mid = m.get("id")
    if mid != path.stem:
        err(f"{path.name}: id {mid!r} does not match filename")
    if mid in manifests:
        err(f"{path.name}: duplicate id {mid!r}")
    manifests[mid] = (path, m)
    if not isinstance(m.get("isDevelopment"), bool):
        err(f"{path.name}: isDevelopment missing or not a boolean")
    if m.get("manifestURI") != f"{RAW}/extensions/{path.name}":
        err(f"{path.name}: manifestURI {m.get('manifestURI')!r} != {RAW}/extensions/{path.name}")
    payload_uri = m.get("payloadURI", "")
    payload_name = payload_uri.rsplit("/", 1)[-1]
    if not payload_uri.startswith(f"{RAW}/payloads/") or not (ROOT / "payloads" / payload_name).is_file():
        err(f"{path.name}: payloadURI {payload_uri!r} has no matching file in payloads/")

payload_files = {p.name for p in (ROOT / "payloads").iterdir() if p.is_file()}
referenced = {m.get("payloadURI", "").rsplit("/", 1)[-1] for _, m in manifests.values()}
for name in sorted(payload_files - referenced):
    err(f"payloads/{name}: not referenced by any manifest")

marketplace = load(ROOT / "marketplace.json") or []
market_ids = [e.get("id") for e in marketplace]
if len(market_ids) != len(set(market_ids)):
    err("marketplace.json: duplicate ids")
for mid in sorted(set(manifests) - set(market_ids)):
    err(f"marketplace.json: missing entry for manifest {mid!r}")
for mid in sorted(set(market_ids) - set(manifests)):
    err(f"marketplace.json: entry {mid!r} has no manifest in extensions/")
for entry in marketplace:
    if entry.get("id") not in manifests:
        continue
    _, m = manifests[entry["id"]]
    for field in SHARED_FIELDS:
        if entry.get(field) != m.get(field):
            err(f"marketplace.json[{entry['id']}].{field}={entry.get(field)!r} != manifest {m.get(field)!r}")
    if entry.get("manifestURI") != m.get("manifestURI"):
        err(f"marketplace.json[{entry['id']}].manifestURI != manifest manifestURI")

# repository.json is the extensions-only import: Seanime does not install
# plugins from a repository URL, so it must list every non-plugin manifest
# and no plugins.
repository = load(ROOT / "repository.json") or {}
repo_urls = repository.get("urls", [])
expected_urls = {
    f"{RAW}/extensions/{path.name}"
    for path, m in manifests.values()
    if m.get("type") != "plugin"
}
for url in sorted(expected_urls - set(repo_urls)):
    err(f"repository.json: missing non-plugin manifest {url}")
for url in sorted(set(repo_urls) - expected_urls):
    err(f"repository.json: unexpected url {url} (plugin or unknown manifest)")

readme = (ROOT / "README.md").read_text(encoding="utf-8")
rows = {}
for line in readme.splitlines():
    match = re.match(r"\| (.+?) \| `([^`]+)` \| (.+?) \| (.+?) \|", line)
    if match:
        rows[match.group(2)] = (match.group(1), match.group(3), match.group(4))
for mid, (_, m) in manifests.items():
    if mid not in rows:
        err(f"README.md: no Contents row for {mid!r}")
    elif rows[mid][1:] != (m.get("type"), m.get("author")):
        err(f"README.md: row for {mid!r} has type/author {rows[mid][1:]}, manifest has {(m.get('type'), m.get('author'))}")
for mid in sorted(set(rows) - set(manifests)):
    err(f"README.md: Contents row {mid!r} has no manifest")

if errors:
    print(f"{len(errors)} problem(s):")
    for e in errors:
        print(f"  - {e}")
    sys.exit(1)
print(f"OK: {len(manifests)} manifests, {len(marketplace)} marketplace entries, "
      f"{len(repo_urls)} repository urls, README table all agree")
