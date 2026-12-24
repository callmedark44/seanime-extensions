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
| Nyaa | `nyaa` | anime-torrent-provider | Island |
| WeebCentral | `weebcentral` | manga-provider | Island |
| MangaDex | `mangadex` | manga-provider | Faddix |
| MangaDex (custom source) | `mangadex-source` | custom-source | jabifx |

## Notes

- Each extension remains the property of its original author. See the upstream `website` / `readme` fields and the source payloads in `payloads/`.
- `local-manga-anilist-sync` is a local-only template. It hardcodes a manga folder; edit `MANGA_DIR` in `payloads/local-manga-anilist-sync.ts` and the `readPaths` in `extensions/local-manga-anilist-sync.json` before use.
- No secrets or local paths from the original install are published. The local sync path has been replaced with `/mnt/your-drive/manga`.
- No warranty. Review third-party payloads before installing.

## Updating

1. Update the manifest in `extensions/<id>.json` and/or payload in `payloads/<id>.<ext>`.
2. Bump the manifest `version`.
3. Commit and push to `main`.
