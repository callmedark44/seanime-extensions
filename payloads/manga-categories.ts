/**
 * Manga Categories
 * ----------------
 * Local-only custom categories for your manga (Priority, Updating, ...).
 * Nothing is sent to AniList. Everything lives in this plugin's own $storage,
 * which persists across restarts and is deleted if you uninstall the plugin.
 *
 * Storage layout:
 *   categories   -> string[]                       e.g. ["Priority", "Updating"]
 *   assignments  -> { [mediaId]: categoryName }    e.g. { "30013": "Priority" }
 *   titles       -> { [mediaId]: title }           cached so names show even offline
 */

function init() {
    $ui.register((ctx) => {
        const MAX_CATEGORIES = 12 // handlers are pre-registered, so we need an upper bound

        const tray = ctx.newTray({
            tooltipText: "Manga Categories",
            iconUrl: "https://seanime.rahim.app/logo_2.png",
            withContent: true,
        })

        // ---------- Persistent data ----------
        const storedCats = $storage.get<string[]>("categories")
        const categories = ctx.state<string[]>(storedCats && storedCats.length ? storedCats : ["Priority", "Updating"])
        const assignments = ctx.state<Record<string, string>>($storage.get<Record<string, string>>("assignments") || {})
        const titles = ctx.state<Record<string, string>>($storage.get<Record<string, string>>("titles") || {})
        // English titles read straight off the manga page (works for manga that are not in the collection,
        // e.g. custom-source manga). These take priority over titles from the collection.
        const pageTitles = ctx.state<Record<string, string>>($storage.get<Record<string, string>>("pageTitles") || {})

        // ---------- Session state ----------
        const currentMediaId = ctx.state<number>(0)
        const openCategory = ctx.state<string>("") // which category is expanded in the tray
        const manageOpen = ctx.state<boolean>(false) // whether the "edit categories" panel is shown
        const mangaPath = ctx.state<string>($storage.get<string>("mangaPath") || "/manga/entry")
        const MAX_OPEN = 100 // max manga clickable per expanded category
        const newCategoryRef = ctx.fieldRef<string>()

        function saveCategories(next: string[]) {
            categories.set(next)
            $storage.set("categories", next)
        }
        function saveAssignments(next: Record<string, string>) {
            assignments.set(next)
            $storage.set("assignments", next)
        }
        function saveTitles(next: Record<string, string>) {
            titles.set(next)
            $storage.set("titles", next)
        }

        // ---------- English title picking ----------
        // Order: official English title -> best English-looking synonym -> romaji -> userPreferred.
        // Titles arrive as pointer types, so everything is forced into plain strings.
        const ENGLISH_WORDS = [
            "the", "of", "a", "an", "in", "my", "is", "with", "who", "from", "for", "after",
            "as", "that", "and", "i", "me", "his", "her", "he", "she", "at", "on", "by",
            "you", "your", "world", "life", "love", "hero", "king", "girl", "boy",
        ]

        function englishScore(s: string): number {
            const words = s.toLowerCase().split(/[^a-z']+/)
            let score = 0
            for (let i = 0; i < words.length; i++) {
                if (ENGLISH_WORDS.indexOf(words[i]) !== -1) score++
            }
            return score
        }

        // Turn curly quotes / fancy dashes into plain ASCII so titles like
        // "The Brilliant Healer\u2019s New Life in the Shadows" aren't rejected.
        function normalize(s: string): string {
            return s
                .replace(/[\u2018\u2019\u02BC\u0060]/g, "'")
                .replace(/[\u201C\u201D]/g, '"')
                .replace(/[\u2010-\u2015]/g, "-")
                .replace(/\s+/g, " ")
                .trim()
        }

        function pickEnglishTitle(media: any): string {
            const t = media.title || {}
            const english = t.english ? normalize("" + t.english) : ""
            if (english) return english

            const romaji = t.romaji ? normalize("" + t.romaji) : ""
            const syns: string[] = []
            const rawSyns = media.synonyms || []
            for (let i = 0; i < rawSyns.length; i++) {
                const s = normalize("" + rawSyns[i])
                // Plain ASCII only (drops Japanese, Korean and accented French/Spanish/etc.)
                // and skip anything that is just the romaji title again
                if (s && /^[\x20-\x7E]+$/.test(s) && s.toLowerCase() !== romaji.toLowerCase()) syns.push(s)
            }

            let best = ""
            let bestScore = 0
            for (let i = 0; i < syns.length; i++) {
                const sc = englishScore(syns[i])
                if (sc > bestScore) {
                    best = syns[i]
                    bestScore = sc
                }
            }
            if (best) return best
            if (romaji) return romaji
            if (syns.length) return syns[0]
            return t.userPreferred ? "" + t.userPreferred : ""
        }

        // ---------- Title lookup (read-only use of Seanime's manga collection) ----------
        async function refreshTitles() {
            try {
                const collection = await ctx.manga.getCollection()
                const next: Record<string, string> = {}
                const existing = titles.get()
                for (const k in existing) next[k] = existing[k]
                const lists = (collection && collection.lists) || []
                for (let i = 0; i < lists.length; i++) {
                    const entries = lists[i].entries || []
                    for (let j = 0; j < entries.length; j++) {
                        const media = entries[j].media
                        if (media && media.id) {
                            const best = pickEnglishTitle(media)
                            next[String(media.id)] = best ? best : "Manga #" + media.id
                        }
                    }
                }
                saveTitles(next)
                applyPageTitle()
            } catch (err) {
                console.warn("manga-categories: could not read manga collection", err)
            }
        }

        function titleOf(id: string): string {
            const pt = pageTitles.get()[id]
            if (pt) return "" + pt
            const t = titles.get()[id]
            return t ? "" + t : "Manga #" + id
        }

        // For manga that are NOT in the collection (custom-source manga), read the page itself.
        // The italic line under the big title lists the alternative titles; we pick the English
        // one from it. Falls back to the plain <h1> text only if nothing better is found.
        function captureTitleFromPage(mediaId: number) {
            const key = String(mediaId)
            const run = async () => {
                try {
                    const dom: any = (ctx as any).dom
                    if (!dom || !dom.queryOne) {
                        console.warn("manga-categories: ctx.dom is not available")
                        return
                    }
                    if (currentMediaId.get() !== mediaId) return

                    const h1: any = await dom.queryOne("h1")
                    const h1Text = h1 && h1.getText ? normalize("" + ((await h1.getText()) || "")) : ""

                    // Look for the synonyms line: an italic element containing commas
                    let found = ""
                    const selectors = ["[class*='italic']", "p", "div"]
                    for (let si = 0; si < selectors.length && !found; si++) {
                        if (!dom.query) break
                        const els: any[] = (await dom.query(selectors[si])) || []
                        for (let i = 0; i < els.length && !found; i++) {
                            const raw = els[i].getText ? "" + ((await els[i].getText()) || "") : ""
                            if (raw.length > 400 || raw.indexOf(",") === -1) continue
                            // must look like a title list: contains the romaji heading's neighbour text
                            found = pickFromSynonymLine(raw, h1Text)
                        }
                    }
                    console.log("manga-categories: page title for " + key + " -> " + (found || "(none found)"))

                    if (currentMediaId.get() !== mediaId) return
                    if (found) {
                        const next: Record<string, string> = {}
                        const cur = pageTitles.get()
                        for (const k in cur) next[k] = cur[k]
                        next[key] = found
                        pageTitles.set(next)
                        $storage.set("pageTitles", next)
                        applyPageTitle()
                    } else if (h1Text && !titles.get()[key] && !pageTitles.get()[key]) {
                        // last resort so the tray shows something
                        const next: Record<string, string> = {}
                        const cur = titles.get()
                        for (const k in cur) next[k] = cur[k]
                        next[key] = h1Text
                        saveTitles(next)
                    }
                } catch (err) {
                    console.warn("manga-categories: could not read title from page", err)
                }
            }
            later(run, 900)
            later(run, 2500)
        }

        // "Le guérisseur de l'ombre, The Brilliant Healer's New Life in the Shadows, 一瞬で..."
        // -> keep only plain-ASCII entries (drops French/Japanese), then pick the most English-looking.
        function pickFromSynonymLine(line: string, h1Text: string): string {
            const parts = line.split(/,\s+/)
            let best = ""
            let bestScore = 0
            for (let i = 0; i < parts.length; i++) {
                const s = normalize(parts[i])
                if (!s || !/^[\x20-\x7E]+$/.test(s)) continue
                if (s.toLowerCase() === h1Text.toLowerCase()) continue
                const sc = englishScore(s)
                if (sc > bestScore) {
                    best = s
                    bestScore = sc
                }
            }
            return best
        }

        // Keep long titles from overflowing the tray
        function truncate(s: string, max: number): string {
            return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s
        }

        // ---------- Rewrite the big title on the manga page ----------
        // Replaces the <h1> text with the English title we picked. Fully guarded:
        // if the DOM API is missing or the layout differs, it silently does nothing.
        function later(fn: () => void, ms: number) {
            if ((ctx as any).setTimeout) (ctx as any).setTimeout(fn, ms)
            else fn()
        }

        function applyPageTitle() {
            const id = currentMediaId.get()
            if (!id) return
            const want = pageTitles.get()[String(id)] || titles.get()[String(id)]
            if (!want || want.indexOf("Manga #") === 0) return
            const dom: any = (ctx as any).dom
            if (!dom || !dom.queryOne) return
            const run = async () => {
                try {
                    const el: any = await dom.queryOne("h1")
                    if (!el) return
                    const text = el.getText ? await el.getText() : ""
                    if (("" + (text || "")).trim() === want) return
                    if (el.setText) el.setText(want)
                } catch (err) {
                    console.warn("manga-categories: could not rewrite page title", err)
                }
            }
            run()
        }

        // Re-apply whenever the page (re)renders its heading, e.g. after React redraws it
        try {
            const dom: any = (ctx as any).dom
            if (dom && dom.observe) {
                dom.observe("h1", () => {
                    if (currentMediaId.get()) applyPageTitle()
                })
            }
        } catch (err) {
            console.warn("manga-categories: dom.observe unavailable", err)
        }

        // ---------- Detect which manga page the user is on ----------
        // NOTE: the exact manga route should be confirmed in your install
        // (log e.pathname once). Anime pages are "/entry"; manga is expected
        // to contain "manga" and pass the media id as ?id=
        ctx.screen.onNavigate((e) => {
            const isManga = e.pathname.indexOf("manga") !== -1
            if (isManga && e.searchParams && e.searchParams.id) {
                const mid = parseInt(e.searchParams.id)
                currentMediaId.set(mid)
                captureTitleFromPage(mid)
                later(applyPageTitle, 600)
                later(applyPageTitle, 1800)
                // Remember the real manga page address so tray links can open it
                mangaPath.set(e.pathname)
                $storage.set("mangaPath", e.pathname)
            } else {
                currentMediaId.set(0)
            }
        })
        ctx.screen.loadCurrent()
        tray.onOpen(() => {
            ctx.screen.loadCurrent()
            refreshTitles()
        })
        refreshTitles()

        // ---------- Event handlers ----------
        // One handler per category slot (setCat0..setCatN / delCat0..delCatN)
        for (let slot = 0; slot < MAX_CATEGORIES; slot++) {
            ((i: number) => {
                // Toggle: assign the current manga to category i (or clear it if already there)
                ctx.registerEventHandler("setCat" + i, () => {
                    const id = currentMediaId.get()
                    const cat = categories.get()[i]
                    if (!id || !cat) return
                    const next: Record<string, string> = {}
                    const cur = assignments.get()
                    for (const k in cur) next[k] = cur[k]
                    if (next[String(id)] === cat) {
                        delete next[String(id)]
                        ctx.toast.info("Removed from " + cat)
                    } else {
                        next[String(id)] = cat
                        ctx.toast.success("Added to " + cat)
                    }
                    saveAssignments(next)
                })

                // Delete category i and un-assign everything in it
                ctx.registerEventHandler("delCat" + i, () => {
                    const cats = categories.get().slice()
                    const removed = cats[i]
                    if (removed === undefined) return
                    cats.splice(i, 1)
                    const next: Record<string, string> = {}
                    const cur = assignments.get()
                    for (const k in cur) {
                        if (cur[k] !== removed) next[k] = cur[k]
                    }
                    saveCategories(cats)
                    saveAssignments(next)
                    if (openCategory.get() === removed) openCategory.set("")
                    ctx.toast.info("Deleted category " + removed)
                })
            })(slot)
        }

        // Manga ids in a category, sorted by title (same order used when drawing the tray)
        function membersOf(cat: string): string[] {
            const cur = assignments.get()
            const ids: string[] = []
            for (const mid in cur) {
                if (cur[mid] === cat) ids.push(mid)
            }
            ids.sort((a, b) => {
                const ta = titleOf(a).toLowerCase()
                const tb = titleOf(b).toLowerCase()
                return ta < tb ? -1 : ta > tb ? 1 : 0
            })
            return ids
        }

        // Expand / collapse a category (viewCat0..viewCatN)
        for (let slot = 0; slot < MAX_CATEGORIES; slot++) {
            ((i: number) => {
                ctx.registerEventHandler("viewCat" + i, () => {
                    const cat = categories.get()[i]
                    if (cat === undefined) return
                    openCategory.set(openCategory.get() === cat ? "" : cat)
                })
            })(slot)
        }

        // Open a manga from the expanded category (openManga0..openMangaN)
        for (let slot = 0; slot < MAX_OPEN; slot++) {
            ((n: number) => {
                ctx.registerEventHandler("openManga" + n, () => {
                    const ids = membersOf(openCategory.get())
                    const id = ids[n]
                    if (!id) return
                    try {
                        ctx.screen.navigateTo(mangaPath.get(), { id: id })
                    } catch (err) {
                        console.warn("manga-categories: navigation failed", err)
                        ctx.toast.error("Couldn't open that manga from the tray")
                    }
                })
            })(slot)
        }

        ctx.registerEventHandler("toggleManage", () => {
            manageOpen.set(!manageOpen.get())
        })

        ctx.registerEventHandler("addCat", () => {
            const name = (newCategoryRef.current || "").trim()
            if (!name) return
            const cats = categories.get()
            if (cats.indexOf(name) !== -1) {
                ctx.toast.warning("Category already exists")
                return
            }
            if (cats.length >= MAX_CATEGORIES) {
                ctx.toast.warning("Max " + MAX_CATEGORIES + " categories")
                return
            }
            saveCategories(cats.concat([name]))
            newCategoryRef.setValue("")
        })

        ctx.registerEventHandler("clearCurrent", () => {
            const id = currentMediaId.get()
            if (!id) return
            const next: Record<string, string> = {}
            const cur = assignments.get()
            for (const k in cur) {
                if (k !== String(id)) next[k] = cur[k]
            }
            saveAssignments(next)
            ctx.toast.info("Category cleared")
        })

        // ---------- Styles ----------
        const cardStyle = {
            padding: "12px",
            borderRadius: "12px",
            border: "1px solid rgba(255,255,255,0.08)",
            background: "rgba(255,255,255,0.03)",
        }
        const sectionLabelStyle = {
            fontSize: "11px",
            fontWeight: 600,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            opacity: 0.5,
        }
        const mutedStyle = { fontSize: "12px", opacity: 0.55 }

        // ---------- Tray UI ----------
        tray.render(() => {
            const cats = categories.get()
            const assigned = assignments.get()
            const id = currentMediaId.get()
            const expanded = openCategory.get()
            const managing = manageOpen.get()
            const total = Object.keys(assigned).length

            const sections: any[] = []

            // ----- Header -----
            sections.push(
                tray.flex(
                    [
                        tray.text("Manga Categories", { style: { fontSize: "16px", fontWeight: 700 } }),
                        tray.badge(total + " sorted"),
                    ],
                    { gap: 2, style: { alignItems: "center", justifyContent: "space-between" } },
                ),
            )

            // ----- Current manga card -----
            if (id) {
                const currentCat = assigned[String(id)]
                const chips: any[] = []
                for (let i = 0; i < cats.length; i++) {
                    const active = currentCat === cats[i]
                    chips.push(
                        tray.button({
                            label: (active ? "✓ " : "") + cats[i],
                            onClick: "setCat" + i,
                            size: "sm",
                            intent: active ? "primary" : "gray-subtle",
                        }),
                    )
                }

                const cardItems: any[] = [
                    tray.text("Now viewing", { style: sectionLabelStyle }),
                    tray.text(truncate(titleOf(String(id)), 46), { style: { fontWeight: 600, fontSize: "14px" } }),
                    tray.text(currentCat ? "In: " + currentCat : "Not in any category", { style: mutedStyle }),
                    tray.flex(chips, { gap: 1, style: { flexWrap: "wrap" } }),
                ]
                if (currentCat) {
                    cardItems.push(
                        tray.button({ label: "Clear category", onClick: "clearCurrent", size: "sm", intent: "alert-subtle" }),
                    )
                }
                sections.push(tray.stack(cardItems, { gap: 2, style: cardStyle }))
            } else {
                sections.push(
                    tray.stack(
                        [tray.text("Open a manga page to assign it to a category.", { style: mutedStyle })],
                        { style: cardStyle },
                    ),
                )
            }

            // ----- Browse categories -----
            sections.push(tray.text("Your categories", { style: sectionLabelStyle }))
            if (cats.length === 0) {
                sections.push(tray.text("No categories yet. Add one below.", { style: mutedStyle }))
            }
            for (let i = 0; i < cats.length; i++) {
                const members = membersOf(cats[i])
                const isOpen = expanded === cats[i]
                const block: any[] = [
                    tray.button({
                        label: (isOpen ? "▾  " : "▸  ") + cats[i] + "   ·   " + members.length,
                        onClick: "viewCat" + i,
                        intent: isOpen ? "primary-subtle" : "gray-subtle",
                    }),
                ]
                if (isOpen) {
                    const list: any[] = []
                    if (members.length === 0) list.push(tray.text("Nothing here yet", { style: mutedStyle }))
                    for (let m = 0; m < members.length && m < MAX_OPEN; m++) {
                        list.push(
                            tray.button({
                                label: truncate(titleOf(members[m]), 40),
                                onClick: "openManga" + m,
                                size: "sm",
                                intent: "gray-subtle",
                            }),
                        )
                    }
                    if (members.length > MAX_OPEN) {
                        list.push(tray.text("…and " + (members.length - MAX_OPEN) + " more", { style: mutedStyle }))
                    }
                    block.push(
                        tray.stack(list, {
                            gap: 1,
                            style: { marginLeft: "8px", paddingLeft: "10px", borderLeft: "2px solid rgba(255,255,255,0.12)" },
                        }),
                    )
                }
                sections.push(tray.stack(block, { gap: 1 }))
            }

            // ----- Manage (collapsed by default) -----
            sections.push(
                tray.button({
                    label: managing ? "Done editing" : "Edit categories",
                    onClick: "toggleManage",
                    size: "sm",
                    intent: managing ? "primary-subtle" : "gray-subtle",
                }),
            )
            if (managing) {
                const manageItems: any[] = [
                    tray.text("Add a category", { style: sectionLabelStyle }),
                    tray.flex(
                        [
                            tray.input({ placeholder: "e.g. Plan to read", fieldRef: newCategoryRef, style: { flexGrow: 1 } }),
                            tray.button({ label: "Add", onClick: "addCat", intent: "primary" }),
                        ],
                        { gap: 1, style: { alignItems: "center" } },
                    ),
                ]
                if (cats.length) {
                    manageItems.push(tray.text("Delete a category", { style: sectionLabelStyle }))
                    const dels: any[] = []
                    for (let i = 0; i < cats.length; i++) {
                        dels.push(
                            tray.button({ label: "✕ " + cats[i], onClick: "delCat" + i, size: "sm", intent: "alert-subtle" }),
                        )
                    }
                    manageItems.push(tray.flex(dels, { gap: 1, style: { flexWrap: "wrap" } }))
                }
                sections.push(tray.stack(manageItems, { gap: 2, style: cardStyle }))
            }

            return tray.stack(sections, { gap: 3 })
        })
    })
}
