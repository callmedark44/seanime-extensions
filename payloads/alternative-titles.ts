function init() {
    $ui.register((ctx) => {
        ctx.dom.onReady(async () => {
            const order = JSON.stringify($getUserPreference("order") || "4");
            const includeSynonyms = $getUserPreference("synonyms") === "true";

            const head = await ctx.dom.queryOne("head");
            if (!head) return;

            const script = await ctx.dom.createElement("script");
            script.setText(`
(function () {
    "use strict";

    const VERSION = "2";
    if (window.__alternativeTitlesVersion === VERSION) return;
    window.__alternativeTitlesVersion = VERSION;

    const ORDER = ${"order"};
    const INCLUDE_SYNONYMS = ${includeSynonyms ? "true" : "false"};

    const ORDER_MAP = {
        "1": ["native", "romaji", "english"],
        "2": ["native", "english", "romaji"],
        "3": ["romaji", "native", "english"],
        "4": ["romaji", "english", "native"],
        "5": ["english", "native", "romaji"],
        "6": ["english", "romaji", "native"],
    };

    let scanTimer = null;

    function applyTitles() {
        const page = document.querySelector("[data-anime-entry-page], [data-manga-entry-page]");
        if (!page) return;

        let media = null;
        try {
            media = JSON.parse(page.getAttribute("data-media") || "{}");
        } catch (e) {
            return;
        }
        if (!media || !media.title) return;

        const container = page.querySelector("[data-media-page-header-entry-details-title-container]");
        if (!container) return;

        const sequence = ORDER_MAP[ORDER] || ORDER_MAP["4"];
        const picked = sequence.map(function (k) { return media.title[k]; }).filter(Boolean);
        if (!picked.length) return;

        const appliedKey = ORDER + "|" + (media.id || "");
        if (container.dataset.altTitlesApplied === appliedKey) return;

        // Main title: TextGenerateEffect root div (spans animate in; plain text
        // replaces them so our title stays put).
        const mainEl = container.querySelector(":scope > div");
        if (mainEl && mainEl.textContent.trim() !== picked[0]) {
            mainEl.textContent = picked[0];
        }

        // Subtitle: first paragraph under the title.
        const subEl = container.querySelector(":scope > p");
        if (picked[1]) {
            if (subEl) {
                if (subEl.textContent.trim() !== picked[1]) subEl.textContent = picked[1];
            } else if (mainEl) {
                const p = document.createElement("p");
                p.className = "text-[--muted] line-clamp-1 font-bold text-md 2xl:text-[1.4rem] text-center lg:text-left xl:max-w-[50vw]";
                p.textContent = picked[1];
                mainEl.after(p);
            }
        }

        if (INCLUDE_SYNONYMS) {
            let synEl = container.querySelector("[data-alt-titles-synonyms]");
            const text = [picked[2]].concat(media.synonyms || []).filter(Boolean).join(", ");
            if (!synEl) {
                synEl = document.createElement("p");
                synEl.setAttribute("data-alt-titles-synonyms", "true");
                synEl.className = "synonyms text-sm italic text-[--muted] font-semibold line-clamp-2 text-center lg:text-left xl:max-w-[50vw]";
                (subEl || mainEl).after(synEl);
            }
            if (text && synEl.textContent !== text) synEl.textContent = text;
        }

        container.dataset.altTitlesApplied = appliedKey;
    }

    function scheduleScan() {
        clearTimeout(scanTimer);
        scanTimer = setTimeout(applyTitles, 80);
    }

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    applyTitles();
})();
`);
        });
    });
}
