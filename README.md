# Seanime Extensions Marketplace

A personal marketplace and repository for Seanime extensions and plugins.

## Use it in Seanime

1. Open **Settings → Extensions → Marketplace**.
2. Set the marketplace URL to:

```
https://raw.githubusercontent.com/callmedark44/seanime-extensions/main/marketplace.json
```

3. Browse and install individual extensions.

For extensions only, you can import the repository URL:

```
https://raw.githubusercontent.com/callmedark44/seanime-extensions/main/repository.json
```

Seanime does not install plugins from a repository URL; install plugins individually from the marketplace.

## Contents

| Name | ID | Type | Author |
| --- | --- | --- | --- |
| Anilist Autopause | `anilist-autopause` | plugin | nnotwen |
| Anilist Favorites | `anilist-favorites` | plugin | nnotwen |
| AniList Notifications Kolex06-Version | `AniList-Notifications-Kolex06-Version` | plugin | Kolex06 |
| Anilist Private | `anilist-private` | plugin | nnotwen |
| AniList Timetable | `anilist-timetable` | plugin | rinkerbel |
| Anilist Watch Order | `anilist-watch-order` | plugin | nnotwen |
| AnimeThemes Player (NEW) | `animethemes-new` | plugin | jabifx & Kaktus |
| Characters info+ | `characters-info-plus` | plugin | Pal |
| Friend stats | `friend-stats` | plugin | Kaktus |
| Local Manga AniList Sync | `local-manga-anilist-sync` | plugin | Hanekawa |
| Manga Categories | `manga-categories` | plugin | addregin |
| Marketplace+ | `Marketplace-Plus` | plugin | bas1874 |
| Alternative Titles | `alternative-titles` | plugin | nnotwen |
| Nyaa | `nyaa` | anime-torrent-provider | Island |
| WeebCentral | `weebcentral` | manga-provider | Island |
| MangaDex | `mangadex` | manga-provider | Faddix |
| MangaDex (custom source) | `mangadex-source` | custom-source | jabifx |

## Notes

- Each extension remains the property of its original author. See the upstream `website` / `readme` fields and the source payloads in `payloads/`.
- `local-manga-anilist-sync` is a local-only template and does not work as
  published: it hardcodes the placeholder folder `/mnt/your-drive/manga`.
  Before use, edit `MANGA_DIR` in `payloads/local-manga-anilist-sync.ts` and
  the matching `readPaths` in `extensions/local-manga-anilist-sync.json` to
  your own manga folder (both must agree, or Seanime will refuse the reads).
- No secrets or real local paths from the original install are published;
  `/mnt/your-drive/manga` above is a placeholder, not a real path.
- Payloads are vendored copies of other authors' work; see `SOURCES.md` for
  per-extension attribution. Upstream commits are not pinned, so check the
  upstream project before trusting an update.
- No warranty. Review third-party payloads before installing.

## Updating

1. Update the manifest in `extensions/<id>.json` and/or payload in `payloads/<id>.<ext>`.
2. Bump the manifest `version`, and mirror it (plus any name/type/author
   change) in `marketplace.json` and the Contents table above.
3. Run `python3 scripts/validate.py` — it checks that `marketplace.json`,
   the manifests, `payloads/`, `repository.json` (non-plugin manifests only)
   and the Contents table all agree. CI runs the same check.
4. Commit and push to `main`.
