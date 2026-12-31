
class Provider implements CustomSource {

    getSettings(): Settings {
        return {
            supportsAnime: false,
            supportsManga: true,
        };
    }

    private uuidToNumber(uuid: string): number {
        let hash = 0;
        for (let i = 0; i < uuid.length; i++) {
            hash = (hash * 31 + uuid.charCodeAt(i)) % 1_000_000_000_000; // 10^12
        }
        return hash;
    }

    private parseDate(dateStr?: string) {
        if (!dateStr) return undefined;
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return undefined;
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
        };
    }

    private toBaseManga(m: any, id: number): $app.AL_BaseManga {
        const attrs = m.attributes;
        const title = attrs.title?.en || attrs.title?.["ja-ro"] || Object.values(attrs.title || {})[0] || "";
        const native = (attrs.altTitles || []).find((t: any) => t.ja)?.ja;
        const fileName = m.relationships?.find((r: any) => r.type === "cover_art")?.attributes?.fileName;
        const coverBase = fileName ? `https://uploads.mangadex.org/covers/${m.id}/${fileName}` : "";
        return {
            id,
            siteUrl: `https://mangadex.org/title/${m.id}`,
            title: { userPreferred: title, romaji: title, english: attrs.title?.en || title, native },
            description: attrs.description?.en,
            type: "MANGA",
            format: "MANGA",
            isAdult: ["pornographic", "erotica"].includes(attrs.contentRating),
            genres: attrs.tags?.map((t: any) => t.attributes.name.en).filter(Boolean) || [],
            coverImage: {
                large: coverBase ? `${coverBase}.512.jpg` : "",
                extraLarge: coverBase,
                medium: coverBase ? `${coverBase}.256.jpg` : "",
                color: "",
            },
        } as $app.AL_BaseManga;
    }

    async getManga(ids: number[]): Promise<$app.AL_BaseManga[]> {
        const idMap: Record<number, string> = $store.get("mangaIdMap") || {};
        const uuids = ids.map((id) => idMap[id]).filter(Boolean);
        if (!uuids.length) return [];
        const byUuid = new Map<string, any>();
        // One batched request per 100 ids instead of N sequential fetches.
        for (let i = 0; i < uuids.length; i += 100) {
            const qs = uuids.slice(i, i + 100).map((u) => `ids[]=${encodeURIComponent(u)}`).join("&");
            const res = await fetch(`https://api.mangadex.org/manga?${qs}&limit=100&includes[]=cover_art`);
            if (!res.ok) continue;
            const data = await res.json();
            for (const m of data.data || []) byUuid.set(m.id, m);
        }
        const result: $app.AL_BaseManga[] = [];
        for (const id of ids) {
            const m = byUuid.get(idMap[id]);
            if (m) result.push(this.toBaseManga(m, id));
        }
        return result;
    }

    async getMangaDetails(id: number): Promise<$app.AL_MangaDetailsById_Media | null> {
        return null;
    }

    async listManga(search: string, page: number, perPage: number): Promise<ListResponse<$app.AL_BaseManga>> {
        page = Math.max(1, Math.floor(page) || 1);
        perPage = Math.min(100, Math.max(1, Math.floor(perPage) || 20));
        const titleParam = search && search.trim() ? `title=${encodeURIComponent(search.trim())}&` : ""
        const res = await fetch(`https://api.mangadex.org/manga?${titleParam}limit=${perPage}&offset=${(page - 1) * perPage}&includes[]=cover_art&order[updatedAt]=desc`);
        if (!res.ok) throw new Error(`MangaDex search failed: HTTP ${res.status} ${res.statusText}`);
        const data = await res.json();

        const idMap: Record<number, string> = $store.get("mangaIdMap") || {};

        let mapChanged = false;
        const media: $app.AL_BaseManga[] = data.data.map((m: any) => {
            const numericId = this.uuidToNumber(m.id);
            if (idMap[numericId] !== m.id) { idMap[numericId] = m.id; mapChanged = true; }
            return this.toBaseManga(m, numericId);
        });

        if (mapChanged) $store.set("mangaIdMap", idMap);

        const total = typeof data.total === "number" ? data.total : media.length;
        return {
            media: media,
            total: total,
            page: page,
            totalPages: Math.ceil(total / perPage),
        };
    }
}
