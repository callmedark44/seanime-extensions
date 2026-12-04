const BASE_URL = "https://weebcentral.com"
const ID_PATTERN = /^[A-Za-z0-9_-]{3,64}$/

function isValidId(id) {
    return typeof id === "string" && ID_PATTERN.test(id)
}

function isHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url)
}

class Provider {
    constructor() {
        this.url = BASE_URL
        this.imageHeaders = {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0",
            "Referer": "https://weebcentral.com/",
        }
    }

    getSettings() {
        return {
            supportsMultiLanguage: false,
            supportsMultiScanlator: false,
        }
    }

    async search(opts) {
        const query = ((opts && opts.query) || "").trim()
        if (!query) return []

        const variants = [query]
        const commaIndex = query.indexOf(",")
        if (commaIndex > 0) {
            variants.push(query.slice(0, commaIndex).trim())
        }
        const words = query.split(/\s+/).filter(Boolean)
        if (words.length > 3) {
            variants.push(words.slice(0, 3).join(" "))
        }

        for (const variant of new Set(variants)) {
            const results = await this.searchVariant(variant)
            if (results.length > 0) return results
        }

        return []
    }

    async searchVariant(query) {
        const url = this.url + "/search/data?author=&text=" + encodeURIComponent(query) +
            "&sort=Best%20Match&order=Ascending&official=Any&display_mode=Full%20Display"
        const res = await fetch(url, { headers: this.imageHeaders })
        if (res.status !== 200) {
            throw new Error("WeebCentral search failed: HTTP " + res.status)
        }

        const $ = LoadDoc(await res.text())
        if (!$) throw new Error("WeebCentral: failed to parse search response")
        const results = []

        $("article.bg-base-300").each((i, el) => {
            const links = el.find('a[href*="/series/"]')
            const coverLink = links.first()
            const titleLink = links.eq(1)
            const href = coverLink.attr("href") || titleLink.attr("href") || ""
            const match = href.match(/\/series\/([^\/?#]+)/)
            if (!match || !isValidId(match[1])) return

            const title = (titleLink.text() || "").trim()
            if (!title) return

            const image = el.find("picture img").first().attr("src") || ""
            results.push({
                id: match[1],
                title: title,
                synonyms: [title],
                image: isHttpUrl(image) ? image : "",
                imageHeaders: this.imageHeaders,
            })
        })

        return results
    }

    async findChapters(mangaId) {
        if (!isValidId(mangaId)) return []

        const url = this.url + "/series/" + encodeURIComponent(mangaId) + "/full-chapter-list"
        const res = await fetch(url, { headers: this.imageHeaders })
        if (res.status !== 200) {
            throw new Error("WeebCentral chapters failed: HTTP " + res.status)
        }

        const $ = LoadDoc(await res.text())
        if (!$) throw new Error("WeebCentral: failed to parse chapter list")
        const chapters = []

        $('div.flex.items-center > a[href^="/chapters/"]').each((i, a) => {
            const href = a.attr("href") || ""
            const match = href.match(/\/chapters\/([^\/?#]+)/)
            if (!match || !isValidId(match[1])) return

            const title = (a.find("span.grow > span").first().text() || "").trim()
            if (!title) return

            const chapterMatch = title.match(/(\d+(?:\.\d+)?)/)
            chapters.push({
                id: match[1],
                url: this.url + "/chapters/" + match[1],
                title: title,
                chapter: chapterMatch ? String(parseFloat(chapterMatch[1])) : "",
                index: 0,
            })
        })

        chapters.reverse()
        for (let i = 0; i < chapters.length; i++) {
            chapters[i].index = i
        }

        return chapters
    }

    async findChapterPages(chapterId) {
        if (!isValidId(chapterId)) return []

        const url = this.url + "/chapters/" + encodeURIComponent(chapterId) +
            "/images?is_prev=False&current_page=1&reading_style=long_strip"
        const res = await fetch(url, { headers: this.imageHeaders })
        if (res.status !== 200) {
            throw new Error("WeebCentral pages failed: HTTP " + res.status)
        }

        const $ = LoadDoc(await res.text())
        if (!$) throw new Error("WeebCentral: failed to parse pages")
        const pages = []

        const collect = (selector) => {
            $(selector).each((i, el) => {
                const src = el.attr("src") || ""
                if (!isHttpUrl(src)) return
                pages.push({
                    url: src,
                    index: pages.length,
                    headers: this.imageHeaders,
                })
            })
        }

        collect("#chapter-images img")
        if (pages.length === 0) collect("section.flex-1 img")

        return pages
    }
}
