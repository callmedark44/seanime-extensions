// Local Manga -> AniList Sync (Seanime plugin)
//
// Scans your local manga directory, finds each folder's AniList entry and adds it to
// your AniList manga list (status: Planning) so it shows up in Seanime.
//   - Exact title matches are added automatically (can be switched off in the tray).
//   - Uncertain matches go to a review list in the tray: pick the right one or ignore.
//   - Decisions are remembered, so each folder is resolved only once.
//   - Runs shortly after startup, every 6 hours, and on demand ("Scan now").
//
// IMPORTANT: MANGA_DIR must match "allow.readPaths" in the manifest.

declare const $ui: any
declare const $os: any
declare const $anilist: any
declare const $storage: any
declare const fetch: any

function init() {
    $ui.register((ctx: any) => {
        // ---------------------------------------------------------------- config
        const MANGA_DIR = "/mnt/your-drive/manga"
        const AUTO_ACCEPT_SCORE = 0.97 // similarity needed to add without asking
        const REVIEW_MIN_SCORE = 0.45 // below this, a candidate is shown as "weak"
        const SCAN_CRON = "0 */6 * * *"
        const STARTUP_DELAY_MS = 15000
        const MAX_CANDIDATES = 3

        // ---------------------------------------------------------------- state
        type Candidate = { id: number; label: string; score: number }
        type ReviewItem = { folder: string; candidates: Candidate[] }

        const status = ctx.state("Idle")
        const lastRun = ctx.state("never")
        const review = ctx.state([] as ReviewItem[])
        const autoAdd = ctx.state(($storage.get("autoAdd") as boolean | undefined) !== false)
        let running = false

        const tray = ctx.newTray({
            tooltipText: "Local manga sync",
            iconUrl: "https://seanime.rahim.app/logo_2.png",
            withContent: true,
        })

        // ---------------------------------------------------------------- storage
        // folder name -> AniList media id (-1 = ignored). Stored as ONE value because
        // $storage treats dots in key paths as nesting and folder names contain dots.
        const loadMap = (): Record<string, number> => $storage.get("folderMap") || {}
        const saveMap = (m: Record<string, number>) => $storage.set("folderMap", m)

        // ---------------------------------------------------------------- matching
        const norm = (s: string): string =>
            (s || "")
                .toLowerCase()
                .normalize("NFKD")
                .replace(/[\u0300-\u036f]/g, "")
                .replace(/[^a-z0-9\u00c0-\uffff]+/g, "")

        const cleanName = (folder: string): string => {
            const c = folder
                .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
                .replace(/_+/g, " ")
                .replace(/\s+/g, " ")
                .trim()
            return c || folder
        }

        const dice = (a: string, b: string): number => {
            if (!a || !b) return 0
            if (a === b) return 1
            if (a.length < 2 || b.length < 2) return 0
            const grams: Record<string, number> = {}
            for (let i = 0; i < a.length - 1; i++) {
                const g = a.substr(i, 2)
                grams[g] = (grams[g] || 0) + 1
            }
            let hits = 0
            for (let i = 0; i < b.length - 1; i++) {
                const g = b.substr(i, 2)
                if (grams[g] > 0) {
                    grams[g]--
                    hits++
                }
            }
            return (2 * hits) / (a.length - 1 + (b.length - 1))
        }

        const titlesOf = (m: any): string[] => {
            const t = m.title || {}
            return [t.romaji, t.english, t.userPreferred, t.native, ...(m.synonyms || [])].filter(Boolean)
        }

        const scoreMedia = (folderNorm: string, m: any): number => {
            let best = 0
            for (const t of titlesOf(m)) best = Math.max(best, dice(folderNorm, norm(t)))
            return best
        }

        const labelOf = (m: any): string => {
            const t = m.title || {}
            const name = t.english || t.romaji || t.userPreferred || "Unknown"
            const year = m.startDate && m.startDate.year ? ` (${m.startDate.year})` : ""
            return name + year
        }

        // Search route: Seanime's built-in $anilist.listManga first. If it throws (for example
        // "no cached data available"), fall back to calling AniList's public GraphQL API directly.
        // Once the built-in route has failed, direct is used for the rest of the scan.
        let useDirect = false
        let lastRoute = "builtin"

        const sleep = (ms: number) => new Promise<void>((resolve) => ctx.setTimeout(() => resolve(), ms))
        let lastDirectAt = 0
        // AniList's public limit is low (about 30 requests/min as far as I know) and Seanime's own
        // requests share it, so stay slow. The gap also grows automatically after every 429.
        let directGapMs = 2500
        const MAX_GAP_MS = 8000

        const searchDirect = async (query: string): Promise<any[]> => {
            for (let attempt = 0; attempt < 3; attempt++) {
                const wait = directGapMs - (Date.now() - lastDirectAt)
                if (wait > 0) await sleep(wait)
                lastDirectAt = Date.now()

                const res: any = await fetch("https://graphql.anilist.co", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "Accept": "application/json" },
                    body: JSON.stringify({
                        query: "query($s:String){Page(page:1,perPage:12){media(search:$s,type:MANGA){id format title{romaji english native} synonyms startDate{year}}}}",
                        variables: { s: query },
                    }),
                })

                if (res.status === 429) {
                    // Rate limited: wait as long as AniList asks (capped), then retry
                    let retryAfter = 20
                    try {
                        const h = res.headers && res.headers.get ? Number(res.headers.get("Retry-After")) : 0
                        if (h > 0) retryAfter = h
                    } catch (_) { /* keep default */ }
                    console.log("[local-manga-sync] AniList rate limit, waiting " + retryAfter + "s")
                    directGapMs = Math.min(MAX_GAP_MS, Math.round(directGapMs * 1.5))
                    status.set(`Rate limited by AniList, waiting ${retryAfter}s (progress is kept)`)
                    await sleep((Math.min(retryAfter, 65) + 1) * 1000)
                    continue
                }

                let body: any
                try {
                    body = await res.json()
                } catch (e: any) {
                    throw new Error("AniList returned an unreadable response (HTTP " + res.status + ")")
                }
                if (body && body.errors) {
                    throw new Error("AniList API (HTTP " + res.status + "): " + JSON.stringify(body.errors[0]))
                }
                return (body && body.data && body.data.Page && body.data.Page.media) || []
            }
            throw new Error("AniList rate limit (HTTP 429) persisted after 3 tries")
        }

        const searchAniList = async (query: string): Promise<any[]> => {
            if (!useDirect) {
                try {
                    const res: any = $anilist.listManga(
                        1, query, 12,
                        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
                    )
                    const page = (res && (res.Page || res.page)) || {}
                    lastRoute = "builtin"
                    return page.media || []
                } catch (e: any) {
                    console.log("[local-manga-sync] built-in search failed (" + e + "), switching to direct AniList API")
                    useDirect = true
                }
            }
            lastRoute = "direct"
            return await searchDirect(query)
        }

        const rank = async (folder: string): Promise<Candidate[]> => {
            const q = cleanName(folder)
            // Try the full name first. If AniList finds nothing, retry with looser queries:
            // first 4 words, the name minus its last 2 letters ("Tokyo Ghoulre" -> "Tokyo Ghoul",
            // for titles whose ":re"/"2" suffix lost its punctuation), then the first word.
            const queries: string[] = [q]
            const words = q.split(" ")
            const addQuery = (x: string) => {
                const t = x.trim()
                if (t.length >= 3 && queries.indexOf(t) === -1) queries.push(t)
            }
            addQuery(words.slice(0, 4).join(" "))
            if (q.length > 6) addQuery(q.slice(0, -2))
            if (words.length > 1) addQuery(words[0])

            let media: any[] = []
            for (const query of queries) {
                media = await searchAniList(query)
                if (media.length > 0) break
            }
            const fn = norm(q)
            return media
                // light novels share titles with their manga adaptations; skip them
                .filter((m) => m.format !== "NOVEL")
                .map((m) => ({ id: m.id as number, label: labelOf(m), score: scoreMedia(fn, m) }))
                .sort((a, b) => b.score - a.score)
        }

        // ---------------------------------------------------------------- AniList helpers
        const listedIds = async (): Promise<Record<number, boolean>> => {
            const out: Record<number, boolean> = {}
            const col: any = await ctx.manga.getCollection()
            const lists = (col && (col.lists || (col.MediaListCollection && col.MediaListCollection.lists))) || []
            for (const l of lists) {
                for (const e of l.entries || []) {
                    if (e && e.media) out[e.media.id] = true
                }
            }
            return out
        }

        const addToAniList = (ids: number[]) => {
            if (ids.length === 0) return
            $anilist.addMediaToCollection(ids)
            $anilist.refreshMangaCollection()
        }

        // ---------------------------------------------------------------- main scan
        const readFolders = (): string[] => {
            const entries: any[] = $os.readDir(MANGA_DIR)
            return entries
                .filter((e) => (typeof e.isDir === "function" ? e.isDir() : true))
                .map((e) => e.name() as string)
                .sort()
        }

        const run = async (manual: boolean) => {
            if (running) return
            running = true
            useDirect = false // retry built-in route each scan
            try {
                status.set("Scanning...")
                let folders: string[]
                try {
                    folders = readFolders()
                } catch (e: any) {
                    status.set("Cannot read manga folder: " + e)
                    if (manual) ctx.toast.error("Cannot read " + MANGA_DIR)
                    return
                }

                console.log("[local-manga-sync] folders found: " + folders.length)
                if (folders.length === 0) {
                    status.set("0 folders found in " + MANGA_DIR + " (check MANGA_DIR and the manifest readPaths)")
                    lastRun.set(new Date().toLocaleString())
                    ctx.toast.error("Local manga sync: 0 folders found in " + MANGA_DIR)
                    return
                }

                let listed: Record<number, boolean> = {}
                let listedOk = true
                try {
                    listed = await listedIds()
                } catch (e: any) {
                    listedOk = false // unknown list state: review-only, never auto-add
                    console.log("[local-manga-sync] could not read manga collection: " + e)
                }
                const map = loadMap()
                const pendingAdds: Record<string, number> = {}
                const newReview: ReviewItem[] = []
                let errors = 0
                let consecutiveErrors = 0
                let firstError = ""

                let position = 0
                for (const folder of folders) {
                    position++
                    if (map[folder] !== undefined) continue // already resolved or ignored
                    status.set(`Scanning ${position}/${folders.length}: ${folder}`)

                    if (errors >= 3 && errors === consecutiveErrors) break // AniList unreachable, stop early

                    let ranked: Candidate[]
                    try {
                        ranked = await rank(folder)
                        consecutiveErrors = 0
                    } catch (e: any) {
                        errors++
                        consecutiveErrors++
                        if (!firstError) firstError = String(e)
                        console.log("[local-manga-sync] lookup failed for '" + folder + "': " + e)
                        continue // try again on the next scan
                    }

                    const best = ranked[0]
                    const clearWinner = best && (!ranked[1] || best.score - ranked[1].score >= 0.02 || ranked[1].id === best.id)
                    if (!best) {
                        newReview.push({ folder, candidates: [] })
                    } else if (clearWinner && best.score >= AUTO_ACCEPT_SCORE && listedOk && listed[best.id]) {
                        map[folder] = best.id // already on the list, just remember it
                    } else if (clearWinner && best.score >= AUTO_ACCEPT_SCORE && listedOk && autoAdd.get()) {
                        pendingAdds[folder] = best.id
                    } else {
                        newReview.push({ folder, candidates: ranked.slice(0, MAX_CANDIDATES) })
                    }
                }

                const folderNames = Object.keys(pendingAdds)
                if (folderNames.length > 0) {
                    try {
                        const ids = folderNames.map((f) => pendingAdds[f]).filter((v, i, a) => a.indexOf(v) === i)
                        addToAniList(ids)
                        for (const f of folderNames) map[f] = pendingAdds[f]
                    } catch (e: any) {
                        errors++
                        status.set("AniList add failed: " + e)
                        for (const f of folderNames) {
                            // fall back to manual review so nothing gets lost
                            newReview.push({ folder: f, candidates: [] })
                        }
                    }
                }

                saveMap(map)
                review.set(newReview)
                tray.updateBadge({ number: newReview.length, intent: "warning" })
                lastRun.set(new Date().toLocaleString())
                const skipped = folders.length - folderNames.length - newReview.length - errors
                status.set(
                    `${folders.length} folders: ${folderNames.length} added, ${newReview.length} need review, ` +
                    `${skipped} already handled (search route: ${lastRoute})` +
                    (errors ? `, ${errors} lookup errors (will retry). First error: ${firstError}` : ""),
                )
                if (errors > 0) {
                    ctx.toast.error(`Local manga sync: ${errors}/${folders.length} lookups failed: ${firstError}`)
                } else if (manual || folderNames.length > 0) {
                    ctx.toast.success(
                        `Local manga sync: ${folders.length} folders, ${folderNames.length} added, ` +
                        `${newReview.length} to review, ${skipped} already handled`,
                    )
                }
            } finally {
                running = false
            }
        }

        // ---------------------------------------------------------------- review actions
        const accept = (folder: string, mediaId: number) => {
            try {
                addToAniList([mediaId])
                const map = loadMap()
                map[folder] = mediaId
                saveMap(map)
                const left = review.get().filter((r: ReviewItem) => r.folder !== folder)
                review.set(left)
                tray.updateBadge({ number: left.length, intent: "warning" })
                ctx.toast.success("Added " + folder)
            } catch (e: any) {
                ctx.toast.error("Failed to add: " + e)
            }
        }

        const ignore = (folder: string) => {
            const map = loadMap()
            map[folder] = -1
            saveMap(map)
            const left = review.get().filter((r: ReviewItem) => r.folder !== folder)
            review.set(left)
            tray.updateBadge({ number: left.length, intent: "warning" })
        }

        // ---------------------------------------------------------------- UI
        ctx.registerEventHandler("scan-now", () => {
            run(true)
        })
        ctx.registerEventHandler("toggle-auto", () => {
            const next = !autoAdd.get()
            autoAdd.set(next)
            $storage.set("autoAdd", next)
        })
        ctx.registerEventHandler("forget-all", () => {
            saveMap({})
            review.set([])
            tray.updateBadge({ number: 0 })
            status.set("Decisions cleared. Next scan re-checks every folder.")
        })

        tray.render(() => {
            const items: ReviewItem[] = review.get()

            const reviewRows = items.map((item) =>
                tray.stack([
                    tray.text(item.folder),
                    ...(item.candidates.length === 0
                        ? [tray.text("No match found on AniList")]
                        : item.candidates.map((c) =>
                            tray.button(`${c.label}  ${Math.round(c.score * 100)}%`, {
                                size: "sm",
                                intent: "primary-subtle",
                                onClick: ctx.eventHandler("accept-" + item.folder + "-" + c.id, () => accept(item.folder, c.id)),
                            }),
                        )),
                    tray.button("Ignore this folder", {
                        size: "sm",
                        intent: "gray-subtle",
                        onClick: ctx.eventHandler("ignore-" + item.folder, () => ignore(item.folder)),
                    }),
                ]),
            )

            return tray.stack([
                tray.text("Status: " + status.get()),
                tray.text("Last scan: " + lastRun.get()),
                tray.button("Scan now", { onClick: "scan-now", intent: "primary" }),
                tray.button("Auto-add exact matches: " + (autoAdd.get() ? "ON" : "OFF"), {
                    onClick: "toggle-auto",
                    intent: "gray-subtle",
                    size: "sm",
                }),
                tray.text(items.length ? `Needs review (${items.length}):` : "Nothing needs review."),
                ...reviewRows,
                tray.button("Forget all decisions", { onClick: "forget-all", intent: "alert-subtle", size: "sm" }),
            ])
        })

        // ---------------------------------------------------------------- schedule
        ctx.cron.add("local-manga-sync", SCAN_CRON, () => {
            run(false)
        })
        ctx.cron.start()
        ctx.setTimeout(() => {
            run(false)
        }, STARTUP_DELAY_MS)
    })
}
