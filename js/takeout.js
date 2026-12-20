// Reads a Google Takeout export (ZIP or individual files) and returns
// subscriptions and views in a uniform format.

import { readZip } from "./zip.js";

const CHANNEL_ID_RE = /^UC[\w-]{22}$/;

// ---------------------------------------------------------------------------
// Timestamps
// ---------------------------------------------------------------------------
const TZ_OFFSETS = {
    UTC: 0, GMT: 0, WET: 0, WEST: 1, BST: 1,
    MEZ: 1, CET: 1, MET: 1, MESZ: 2, CEST: 2,
    EET: 2, EEST: 3,
    EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7,
};
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function toMillis(y, mo, d, h, mi, s, tz) {
    const offset = TZ_OFFSETS[tz];
    if (offset === undefined) return new Date(y, mo, d, h, mi, s).getTime();
    return Date.UTC(y, mo, d, h, mi, s) - offset * 3600000;
}

/**
 * Timestamp from the HTML variant -> milliseconds (or null).
 * Supports "15.12.2026, 17:57:35 MEZ", "Dec 15, 2026, 5:57:35 PM CET"
 * and "15 Dec 2026, 17:57:35 GMT". The German abbreviations MEZ/MESZ and
 * the day-first format are part of German exports and must stay.
 */
export function parseLocalTime(raw) {
    const s = String(raw || "").replace(/[\u00a0\u202f]/g, " ").trim();

    let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2}):(\d{2})(?:\s+([A-Z]{2,5}))?/);
    if (m) return toMillis(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6], m[7]);

    m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})\s?(AM|PM)?(?:\s+([A-Z]{2,5}))?/);
    if (m && m[1].toLowerCase() in MONTHS) {
        let h = +m[4];
        if (m[7] === "PM" && h < 12) h += 12;
        if (m[7] === "AM" && h === 12) h = 0;
        return toMillis(+m[3], MONTHS[m[1].toLowerCase()], +m[2], h, +m[5], +m[6], m[8]);
    }

    m = s.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]*\.? (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})(?:\s+([A-Z]{2,5}))?/);
    if (m && m[2].toLowerCase() in MONTHS) {
        return toMillis(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5], +m[6], m[7]);
    }
    return null;
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------
function safeUrl(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== "https:" && u.protocol !== "http:") return null;
        if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
        u.protocol = "https:";
        return u.href;
    } catch {
        return null;
    }
}

export function videoIdFromUrl(url) {
    const m = String(url || "").match(/(?:[?&]v=|\/shorts\/|\/embed\/|\/live\/|youtu\.be\/)([\w-]{11})/);
    return m ? m[1] : null;
}

export function channelIdFromUrl(url) {
    const m = String(url || "").match(/\/channel\/(UC[\w-]{22})/);
    return m ? m[1] : null;
}

function isChannelUrl(url) {
    return /youtube\.com\/(channel\/|c\/|user\/|@)/.test(url || "");
}

// ---------------------------------------------------------------------------
// Watch history
// ---------------------------------------------------------------------------
function decodeEntities(s) {
    return s
        .replace(/&nbsp;/g, " ")
        .replace(/&emsp;/g, " ")
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

function makeEvent({ title, url, channel, channelUrl, time, music }) {
    const cleanUrl = safeUrl(url);
    return {
        videoId: videoIdFromUrl(url),
        title: title || "",
        url: cleanUrl,
        channel: channel || null,
        channelId: channelIdFromUrl(channelUrl),
        channelUrl: safeUrl(channelUrl),
        time: Number.isFinite(time) ? time : null,
        music: !!music,
    };
}

/** HTML variant (watch-history.html / Wiedergabeverlauf.html). */
export function parseHistoryHtml(content) {
    const events = [];
    const blocks = content.split('<div class="outer-cell');
    const anchorRe = /<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;

    for (let i = 1; i < blocks.length; i++) {
        const block = blocks[i];
        // "Google Anzeigen" is the German form of the ads marker; keep both.
        if (/Google Ads|Google Anzeigen/i.test(block)) continue;

        const cellStart = block.indexOf('<div class="content-cell');
        if (cellStart < 0) continue;
        const bodyStart = block.indexOf(">", cellStart) + 1;
        const bodyEnd = block.indexOf("</div>", bodyStart);
        const cell = block.slice(bodyStart, bodyEnd < 0 ? undefined : bodyEnd);

        let url = null, title = null, channelUrl = null, channel = null;
        let lastAnchorEnd = 0;
        anchorRe.lastIndex = 0;
        let a;
        while ((a = anchorRe.exec(cell))) {
            const href = decodeEntities(a[1]);
            const text = decodeEntities(a[2].replace(/<[^>]+>/g, "")).trim();
            if (isChannelUrl(href)) {
                if (!channelUrl) { channelUrl = href; channel = text; }
            } else if (!url) {
                url = href; title = text;
            }
            lastAnchorEnd = anchorRe.lastIndex;
        }
        if (!url) continue;

        // The timestamp is the last text piece of the cell.
        const parts = cell.slice(lastAnchorEnd).split(/<br\s*\/?>/).map((t) => decodeEntities(t.replace(/<[^>]+>/g, "")).trim()).filter(Boolean);
        const time = parts.length ? parseLocalTime(parts[parts.length - 1]) : null;

        const header = block.match(/mdl-typography--title">([^<]*)</);
        events.push(makeEvent({
            title, url, channel, channelUrl, time,
            music: header ? /music/i.test(header[1]) : /music\.youtube\.com/.test(url),
        }));
    }
    return events;
}

/** JSON variant (watch-history.json). */
export function parseHistoryJson(content) {
    const data = JSON.parse(content);
    if (!Array.isArray(data)) throw new Error("The watch history has an unexpected format.");

    const events = [];
    for (const entry of data) {
        if (!entry || typeof entry !== "object" || !entry.titleUrl) continue;
        if (Array.isArray(entry.details) && entry.details.some((d) => /google/i.test(String(d && d.name)))) continue;

        const sub = (Array.isArray(entry.subtitles) ? entry.subtitles : []).find((s) => s && s.name);
        // "angesehen" is the German suffix of a watched title; keep it.
        const title = String(entry.title || "")
            .replace(/\u00a0/g, " ")
            .replace(/^(Watched|Viewed)\s+/, "")
            .replace(/\s+angesehen$/, "")
            .trim();
        events.push(makeEvent({
            title,
            url: entry.titleUrl,
            channel: sub ? sub.name : null,
            channelUrl: sub ? sub.url : null,
            time: Date.parse(entry.time),
            music: /music/i.test(String(entry.header || "")),
        }));
    }
    return events;
}

export function parseHistory(content) {
    const head = content.trimStart();
    return head.startsWith("[") || head.startsWith("{") ? parseHistoryJson(content) : parseHistoryHtml(content);
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------
function parseCsv(text) {
    const rows = [];
    let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
            } else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") { row.push(field); field = ""; }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            row.push(field); field = "";
            if (row.length > 1 || row[0] !== "") rows.push(row);
            row = [];
        } else field += c;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
}

/** subscriptions.csv / Abos.csv: channel ID, channel URL, channel title. */
export function parseSubscriptionsCsv(text) {
    const subs = [];
    const seen = new Set();
    for (const row of parseCsv(text.replace(/^\ufeff/, ""))) {
        const id = (row[0] || "").trim();
        if (!CHANNEL_ID_RE.test(id) || seen.has(id)) continue;
        seen.add(id);
        subs.push({ id, title: (row[2] || "").trim() || id });
    }
    return subs;
}

// ---------------------------------------------------------------------------
// Reading the export
// ---------------------------------------------------------------------------
const base = (name) => name.split("/").pop().toLowerCase();
const isHistoryName = (n) => /^(watch-history|wiedergabeverlauf)\.(html|json)$/.test(base(n));
const isSubsName = (n) => /^(subscriptions|abos)\.csv$/.test(base(n));
const isSearchName = (n) => /search|such/.test(base(n));

async function isZip(file) {
    if (/\.zip$/i.test(file.name)) return true;
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

/**
 * Takes a list of files (Takeout ZIPs or individual history/subscription
 * files) and returns { subscriptions, events, sources, warnings }.
 */
export async function loadTakeout(files) {
    const entries = [];
    for (const file of files) {
        if (await isZip(file)) {
            entries.push(...(await readZip(file)));
        } else {
            entries.push({ name: file.name, size: file.size, text: () => file.text() });
        }
    }

    const result = { subscriptions: null, events: null, sources: {}, warnings: [] };

    // 1) Known file names (English and German).
    let history = entries.filter((e) => isHistoryName(e.name));
    let subs = entries.filter((e) => isSubsName(e.name));

    // 2) Other languages: look for matching content in the YouTube folder.
    const inYouTube = (e) => /youtube/i.test(e.name) || entries.length <= 3;
    if (!subs.length) {
        for (const e of entries) {
            if (!/\.csv$/i.test(e.name) || !inYouTube(e) || e.size > 5e6) continue;
            const text = await e.text();
            if (parseSubscriptionsCsv(text).length && /youtube\.com\/channel\/UC/.test(text.slice(0, 2000))) {
                subs = [{ ...e, text: async () => text }];
                break;
            }
        }
    }
    if (!history.length) {
        const candidates = entries
            .filter((e) => /\.(html|json)$/i.test(e.name) && inYouTube(e) && !isSearchName(e.name))
            .sort((a, b) => b.size - a.size);
        for (const e of candidates.slice(0, 5)) {
            const text = await e.text();
            if ((text.match(/youtube\.com\/watch\?v=/g) || []).length > (text.match(/results\?search_query=/g) || []).length) {
                history = [{ ...e, text: async () => text }];
                break;
            }
        }
    }

    if (subs.length) {
        const all = [];
        const seen = new Set();
        for (const e of subs) {
            for (const s of parseSubscriptionsCsv(await e.text())) {
                if (!seen.has(s.id)) { seen.add(s.id); all.push(s); }
            }
        }
        result.subscriptions = all;
        result.sources.subscriptions = subs.map((e) => e.name);
    }

    if (history.length) {
        // If both JSON and HTML are present, JSON wins (language-independent timestamps).
        history.sort((a, b) => /\.json$/i.test(b.name) - /\.json$/i.test(a.name));
        const chosen = history[0];
        result.events = parseHistory(await chosen.text());
        result.sources.history = [chosen.name];

        const undated = result.events.filter((e) => e.time === null).length;
        if (result.events.length && undated / result.events.length > 0.2) {
            result.warnings.push(
                "Many entries have no readable date. In Takeout, choose JSON for the history format, then it works in any language."
            );
        }
    }

    return result;
}
