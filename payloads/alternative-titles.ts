function init() {
    $ui.register((ctx) => {
        ctx.dom.onReady(async () => {
            const order = JSON.stringify($getUserPreference("order") || "4");
            const synPref = $getUserPreference("synonyms");
            const includeSynonyms = synPref === "true" || synPref === true;

            const head = await ctx.dom.queryOne("head");
            if (!head) return;

            const script = await ctx.dom.createElement("script");
            script.setText(`
(function () {
    "use strict";

    const VERSION = "3";
    if (window.__alternativeTitlesVersion === VERSION) return;
    window.__alternativeTitlesVersion = VERSION;

    const ORDER = ${order};
    const INCLUDE_SYNONYMS = ${includeSynonyms ? "true" : "false"};

    const ORDER_MAP = {
        "1": ["native", "romaji", "english"],
        "2": ["native", "english", "romaji"],
        "3": ["romaji", "native", "english"],
        "4": ["romaji", "english", "native"],
        "5": ["english", "native", "romaji"],
        "6": ["english", "romaji", "native"],
    };

    const STYLE_ID = "alternative-titles-style";
    const ATTR_TITLE = "data-alt-title";
    const ATTR_SYNS = "data-alt-title-synonyms";
    const ATTR_ACTIVE = "data-alt-title-active";

    function installStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        // Attributes are used instead of replacing text nodes: React re-renders
        // the title element and would revert any manual text change.
        style.textContent = [
            "[" + ATTR_ACTIVE + "] > * { visibility: hidden !important; }",
            "[" + ATTR_ACTIVE + "]::after { content: attr(" + ATTR_TITLE + "); display: block; }",
            "[" + ATTR_SYNS + "]::before { content: attr(" + ATTR_SYNS + "); display: block; margin-top: 2px; opacity: .6; font-size: .6em; font-style: italic; line-height: 1.4; }",
        ].join("\\n");
        document.head.appendChild(style);
    }

    let scanTimer = null;

    function applyTitles() {
        installStyles();

        const page = document.querySelector("[data-anime-entry-page], [data-manga-entry-page]");
        if (!page) return;

        let media = null;
        try {
            media = JSON.parse(page.getAttribute("data-media") || "{}");
        } catch (e) {
            return;
        }
        if (!media || !media.title) return;

        const container = page.querySelector("[data-media-page-header-entry-details-title-container] > div");
        if (!container) return;

        const sequence = ORDER_MAP[ORDER] || ORDER_MAP["4"];
        const picked = sequence.map(function (k) { return media.title[k]; }).filter(Boolean);
        if (!picked.length) return;

        if (container.getAttribute(ATTR_TITLE) !== picked[0]) {
            container.setAttribute(ATTR_TITLE, picked[0]);
        }
        if (!container.hasAttribute(ATTR_ACTIVE)) {
            container.setAttribute(ATTR_ACTIVE, "true");
        }

        const synonyms = INCLUDE_SYNONYMS ? [picked[2]].concat(media.synonyms || []).filter(Boolean).join(", ") : "";
        if (synonyms) {
            if (container.getAttribute(ATTR_SYNS) !== synonyms) container.setAttribute(ATTR_SYNS, synonyms);
        } else if (container.hasAttribute(ATTR_SYNS)) {
            container.removeAttribute(ATTR_SYNS);
        }
    }

    function scheduleScan() {
        clearTimeout(scanTimer);
        scanTimer = setTimeout(applyTitles, 80);
    }

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
    applyTitles();
})();
`);
            if (head.append) await head.append(script); else if (head.appendChild) head.appendChild(script);
        });
    });
}
