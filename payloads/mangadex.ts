/// <reference path="./types/manga-provider.d.ts" />
/// <reference path="./types/core.d.ts" />

type MangadexManga = {
    id: string;
    type: string;
    attributes: MangadexMangaAttributes;
    relationships: MangadexMangaRelationship[];
};

type MangadexMangaAttributes = {
    altTitles: Record<string, string>[];
    title: Record<string, string>;
    year: number;
};

type MangadexMangaRelationship = {
    id: string;
    type: string;
    related: string;
    attributes: Record<string, any>;
};

type MangadexErrorResponse = {
    id: string;
    status: string;
    code: string;
    title: string;
    detail: string;
};

type MangadexChapterData = {
    id: string;
    attributes: MangadexChapterAttributes;
    relationships?: MangadexChapterRelationship[];
};

type MangadexChapterRelationship = {
    id: string;
    type: string;
    attributes?: {
        name?: string;
    };
};

type MangadexChapterAttributes = {
    title: string;
    volume: string;
    chapter: string;
    updatedAt: string;
    translatedLanguage: string;
    pages: number;
    externalUrl?: string | null;
};

// DEVNOTE: Each chapter ID is a unique string provided by Mangadex

class Provider {
    private url = ($getUserPreference("apiURL") || "https://api.mangadex.org");
    private baseUrl = "https://uploads.mangadex.org";

    private headers = {
        "User-Agent": "Seanime-MangaDex-Provider/1.0",
    };

    getSettings(): Settings {
        return {
            supportsMultiScanlator: true,
            supportsMultiLanguage: true,
        };
    }

    private getContentRatingParams(): string {
        const ratings = ["safe", "suggestive"];

        if ($getUserPreference("includeAdultContent") !== "false") {
            ratings.push("erotica", "pornographic");
        }

        return ratings
            .map((rating) => `contentRating[]=${rating}`)
            .join("&");
    }

    private getLanguageParams(): string {
        const language = $getUserPreference("chapterLanguage") || "all";

        if (language === "all")
            return "";

        return `translatedLanguage[]=${encodeURIComponent(language)}`;
    }

    async search(opts: QueryOptions): Promise<SearchResult[]> {
        try {
            const ret: SearchResult[] = [];
            const retManga: MangadexManga[] = [];

            console.log(`MangaDex: Searching for "${opts.query}"`);

            for (let i = 0; i < 1; i++) {
                // console.log(`MangaDex: Link: ${this.url}/manga?title=${encodeURIComponent(opts.query)}&limit=25&offset=${25 * i}&order[relevance]=desc&${this.getContentRatingParams()}&includes[]=cover_art`);
                const resp = await fetch(
                    `${this.url}/manga?title=${encodeURIComponent(opts.query)}&limit=25&offset=${25 * i}&order[relevance]=desc&${this.getContentRatingParams()}&includes[]=cover_art`,
                    {
                        headers: this.headers,
                    },
                );

                if (!resp.ok) {
                    throw new Error(
                        `failed to decode response: status ${resp.status}`,
                    );
                }

                const data: { data: MangadexManga[] } = await resp.json();

                retManga.push(...data.data);
            }

            for (let manga of retManga) {
                const altTitles: string[] = [];

                for (let title of manga.attributes.altTitles) {
                    if ("en" in title) altTitles.push(title["en"]);
                    if ("jp" in title) altTitles.push(title["jp"]);
                    if ("ja" in title) altTitles.push(title["ja"]);
                }

                const t = getTitle(manga.attributes);

                let img = "";

                for (let relation of manga.relationships) {
                    if (relation.type == "cover_art") {
                        if ("fileName" in relation.attributes) {
                            img = `${this.baseUrl}/covers/${manga.id}/${relation.attributes["fileName"]}.512.jpg`;
                        }
                    }
                }

                const result: SearchResult = {
                    id: manga.id,
                    title: t,
                    synonyms: altTitles,
                    image: img,
                    imageHeaders: {
                        Referer: "https://mangadex.org/",
                    },
                    year: manga.attributes.year,
                };

                ret.push(result);
            }

            console.log(`MangaDex: Found ${ret.length} manga`);
            return ret;
        } catch (error) {
            const e = error as Error;
            console.error("MangaDex: Error searching: " + e.message);
            throw e;
        }
    }

    async findChapters(id: string): Promise<ChapterDetails[]> {
        try {
            const ret: ChapterDetails[] = [];

            console.log(`MangaDex: Finding chapters for manga ${id}`);

            for (let offset = 0; ; offset += 500) {
                // console.log(`MangaDex: Link: ${this.url}/manga/${id}/feed?limit=500&includes[]=scanlation_group&order[volume]=desc&order[chapter]=desc&offset=${offset}&${this.getContentRatingParams()}`);
                const languageParams = this.getLanguageParams();
                const resp = await fetch(
                    `${this.url}/manga/${id}/feed?limit=500&includes[]=scanlation_group&includes[]=user&order[volume]=desc&order[chapter]=desc&offset=${offset}&${this.getContentRatingParams()}${languageParams ? `&${languageParams}` : ""}`,
                    {
                        headers: this.headers,
                    },
                );

                if (!resp.ok) {
                    throw new Error(
                        `failed to decode response: status ${resp.status}`,
                    );
                }

                const data: {
                    result: string;
                    errors: MangadexErrorResponse[];
                    data: MangadexChapterData[];
                    total?: number;
                } = await resp.json();

                if (data.result == "error") {
                    throw new Error(
                        `could not find chapters: ${data.errors?.[0]?.detail ?? "unknown error"}`,
                    );
                }

                const pageCount = data.data.length;
                if (pageCount === 0) break;

                for (let chapter of data.data) {
                    // External chapters (e.g. English chapters licensed to
                    // MANGA Plus, listed on MangaDex with 0/1 pages) used to
                    // be skipped here, which made licensed titles look like
                    // they had no chapters at all. Keep them; their pages are
                    // resolved in findChapterPages.
                    if (!chapter.attributes.chapter) continue;

                    const title = `Chapter ${chapter.attributes.chapter} `;
                    const scanlationGroup = chapter.relationships?.find(
                        (relationship) => relationship.type === "scanlation_group",
                    );

                    ret.push({
                        id: chapter.id,
                        url: chapter.attributes.externalUrl || "",
                        title: title,
                        index: ret.length,
                        chapter: chapter.attributes.chapter,
                        language: this.normalizeLanguageCode(
                            chapter.attributes.translatedLanguage,
                        ),
                        scanlator: scanlationGroup?.attributes?.name,
                        updatedAt: chapter.attributes.updatedAt,
                    });
                }
                // Last partial page (or total reached): no extra empty fetch.
                if (pageCount < 500 || (data.total !== undefined && offset + pageCount >= data.total)) break;
                if (offset >= 10000) break; // MangaDex offset cap
            }

            ret.reverse();
            ret.forEach((chapter, index) => {
                chapter.index = index;
            });

            console.log(`MangaDex: Found ${ret.length} chapters`);
            return ret;
        } catch (error) {
            const e = error as Error;
            console.error("MangaDex: Error finding chapters: " + e.message);
            throw e;
        }
    }

    private normalizeLanguageCode(lang: string): string {
        return lang === "es-la" ? "es-419" : lang;
    }

    private mpSession: string = "";

    private mangaPlusClang(lang: string): string {
        const map: Record<string, string> = {
            en: "eng",
            es: "esp",
            "es-la": "esp",
            fr: "fra",
            id: "ind",
            "pt-br": "ptb",
            ru: "rus",
            th: "tha",
            vi: "vie",
            de: "deu",
        };
        return map[lang] || "";
    }

    // Seanime's fetch response body is a Uint8Array under goja; other
    // runtimes expose arrayBuffer(). Support both, plus binary text.
    private async responseBytes(resp: any): Promise<Uint8Array> {
        const body = resp.body;
        if (body && typeof body !== "string" && typeof body.length === "number") return body as Uint8Array;
        if (typeof resp.arrayBuffer === "function") return new Uint8Array(await resp.arrayBuffer());
        const text = resp.text();
        const str = typeof text === "string" ? text : await text;
        const bytes = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
        return bytes;
    }

    private readVarint(bytes: Uint8Array, pos: number): [number, number] {
        let result = 0;
        let shift = 0;
        while (pos < bytes.length) {
            const b = bytes[pos++];
            result |= (b & 0x7f) << shift;
            if ((b & 0x80) === 0) break;
            shift += 7;
        }
        return [result, pos];
    }

    // Minimal protobuf wire parser: returns [fieldNumber, value] pairs,
    // value is a number for varints and a Uint8Array for length-delimited.
    private parseProtoFields(bytes: Uint8Array): [number, any][] {
        const fields: [number, any][] = [];
        let pos = 0;
        while (pos < bytes.length) {
            let tag: number;
            [tag, pos] = this.readVarint(bytes, pos);
            const field = tag >> 3;
            const wire = tag & 7;
            if (wire === 0) {
                let value: number;
                [value, pos] = this.readVarint(bytes, pos);
                fields.push([field, value]);
            } else if (wire === 2) {
                let len: number;
                [len, pos] = this.readVarint(bytes, pos);
                fields.push([field, bytes.subarray(pos, pos + len)]);
                pos += len;
            } else {
                break;
            }
        }
        return fields;
    }

    private bytesToAscii(bytes: Uint8Array): string {
        let s = "";
        for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return s;
    }

    private hexToBytes(hex: string): Uint8Array {
        const bytes = new Uint8Array(Math.floor(hex.length / 2));
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
        }
        return bytes;
    }

    private bytesToBase64(bytes: Uint8Array): string {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        // Chunked join: ~3.7x faster than per-char concat on MB pages.
        const parts: string[] = [];
        let chunk = "";
        for (let i = 0; i < bytes.length; i += 3) {
            const a = bytes[i];
            const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
            const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
            chunk += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)] +
                (i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=") +
                (i + 2 < bytes.length ? alphabet[c & 63] : "=");
            if (chunk.length >= 65536) { parts.push(chunk); chunk = ""; }
        }
        parts.push(chunk);
        return parts.join("");
    }

    // Pages for an external MANGA Plus chapter, read from the MangaPlus
    // viewer API at super_high quality only. Images come back scrambled
    // and are XORed with each page's key, then returned as data URLs
    // (Seanime has no image-transform hook; downloads of these chapters
    // will not work, reading will). Null when the link is not a MANGA
    // Plus viewer page the API can serve.
    private async findMangaPlusPages(externalUrl: string, translatedLanguage: string): Promise<ChapterPage[] | null> {
        const match = externalUrl.match(/mangaplus\.shueisha\.co\.jp\/viewer\/(\d+)/);
        if (!match) return null;

        const clang = this.mangaPlusClang(translatedLanguage) || this.mangaPlusClang($getUserPreference("chapterLanguage") || "");
        if (!clang) return null;

        if (!this.mpSession) {
            this.mpSession = "seanime-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
        }

        const viewerUrl = `https://jumpg-webapi.tokyo-cdn.com/api/manga_viewer_v3?chapter_id=${match[1]}&split=yes&img_quality=super_high&clang=${clang}`;
        const resp = await fetch(viewerUrl, { headers: { "SESSION-TOKEN": this.mpSession } });
        if (!resp.ok) return null;

        const top = this.parseProtoFields(await this.responseBytes(resp));
        const success = top.find(([f]) => f === 1);
        if (!success) return null;
        const viewerEntry = this.parseProtoFields(success[1]).find(([f]) => f === 10);
        if (!viewerEntry) return null;

        let viewToken = "";
        const rawPages: { imageUrl: string; encryptionKey: string }[] = [];
        for (const [field, value] of this.parseProtoFields(viewerEntry[1])) {
            if (field === 19) {
                viewToken = this.bytesToAscii(value);
            } else if (field === 1) {
                const inner = this.parseProtoFields(value).find(([f]) => f === 1);
                if (!inner) continue;
                let imageUrl = "";
                let encryptionKey = "";
                for (const [innerField, innerValue] of this.parseProtoFields(inner[1])) {
                    if (innerField === 1) imageUrl = this.bytesToAscii(innerValue);
                    else if (innerField === 5) encryptionKey = this.bytesToAscii(innerValue);
                }
                if (imageUrl) rawPages.push({ imageUrl, encryptionKey });
            }
        }
        if (rawPages.length === 0) return null;

        const pages: ChapterPage[] = new Array(rawPages.length);
        let next = 0;
        const worker = async () => {
            while (next < rawPages.length) {
                const i = next++;
                const raw = rawPages[i];
                if (!raw.imageUrl.startsWith("https://")) throw new Error("MangaPlus page URL is not https");
                const imgResp = await fetch(raw.imageUrl, { headers: { "Plus-Vw-Token": viewToken } });
                if (!imgResp.ok) throw new Error(`failed to decode response: status ${imgResp.status}`);
                const bytes = await this.responseBytes(imgResp);
                const key = raw.encryptionKey ? this.hexToBytes(raw.encryptionKey) : new Uint8Array(0);
                const out = new Uint8Array(bytes);
                if (key.length > 0) {
                    for (let j = 0; j < out.length; j++) out[j] ^= key[j % key.length];
                }
                pages[i] = {
                    url: `data:image/jpeg;base64,${this.bytesToBase64(out)}`,
                    index: i,
                    headers: {},
                };
            }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        return pages;
    }

    async findChapterPages(id: string): Promise<ChapterPage[]> {
        try {
            const ret: ChapterPage[] = [];

            console.log(`MangaDex: Finding pages for chapter ${id}`);

            // External chapters have no pages on MangaDex: MANGA Plus ones
            // are read through the MangaPlus API, others get the publisher
            // link as an error instead of an empty reader.
            const chapterResp = await fetch(`${this.url}/chapter/${id}`, { headers: this.headers });
            if (chapterResp.ok) {
                const chapterData = await chapterResp.json();
                const externalUrl: string | null = chapterData.data?.attributes?.externalUrl || null;
                if (externalUrl) {
                    const pages = await this.findMangaPlusPages(externalUrl, chapterData.data.attributes.translatedLanguage || "");
                    if (pages && pages.length > 0) return pages;
                    throw new Error(`This chapter is only available on the publisher's website: ${externalUrl}`);
                }
            }

            const resp = await fetch(
                `${this.url}/at-home/server/${id}`,
                {
                    headers: this.headers,
                },
            );

            if (!resp.ok) {
                throw new Error(
                    `failed to decode response: status ${resp.status}`,
                );
            }

            const data: {
                baseUrl: string;
                chapter: {
                    hash: string;
                    data: string[];
                };
            } = await resp.json();

            for (let i = 0; i < data.chapter.data.length; i++) {
                const page = data.chapter.data[i];

                ret.push({
                    url: `${data.baseUrl}/data/${data.chapter.hash}/${page}`,
                    index: i,
                    headers: {
                        Referer: "https://mangadex.org",
                    },
                });
            }

            console.log(`MangaDex: Found ${ret.length} pages`);
            return ret;
        } catch (error) {
            const e = error as Error;
            console.error("MangaDex: Error finding chapter pages: " + e.message);
            throw e;
        }
    }
}

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

const getTitle = (attributes: MangadexMangaAttributes): string => {
    const altTitles = attributes.altTitles;
    const title = attributes.title;

    if ("en" in title && title["en"] != "") return title["en"];

    let enAltTitle: string = "";

    for (let altTitle of altTitles) {
        if ("en" in altTitle) {
            enAltTitle = altTitle["en"];
            break;
        }
    }

    if (enAltTitle != "") return enAltTitle;

    // Check for other language titles

    if ("ja-ro" in title) return title["ja-ro"];
    if ("jp-ro" in title) return title["jp-ro"];
    if ("jp" in title) return title["jp"];
    if ("ja" in title) return title["ja"];
    if ("ko" in title) return title["ko"];

    // Check alt titles for other languages

    for (let altTitle of altTitles) {
        if ("ja-ro" in altTitle) return altTitle["ja-ro"];
    }

    for (let altTitle of altTitles) {
        if ("jp-ro" in altTitle) return altTitle["jp-ro"];
    }

    for (let altTitle of altTitles) {
        if ("jp" in altTitle) return altTitle["jp"];
    }

    for (let altTitle of altTitles) {
        if ("ja" in altTitle) return altTitle["ja"];
    }

    for (let altTitle of altTitles) {
        if ("ko" in altTitle) return altTitle["ko"];
    }

    return "";
};
