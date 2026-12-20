import { loadTakeout } from "./takeout.js";
import { aggregate, buildReport } from "./analyze.js";
import { fetchActivity } from "./youtube.js";
import { demoData } from "./demo.js";

const STORE = { data: "yta.data.v1", activity: "yta.activity.v1", key: "yta.apikey", hidden: "yta.hidden.v1" };
const MAX_ROWS = 300;

const STATUS = {
    all: { label: "All" },
    unsubscribe: { label: "Unsubscribe" },
    review: { label: "Review" },
    keep: { label: "Keep" },
    unknown: { label: "Unknown" },
};

const state = {
    data: null,      // { subscriptions, agg, loadedAt, demo }
    activity: null,  // { fetchedAt, channels }
    report: null,
    hidden: new Set(),
    tab: "subs",
    query: "",
    window: "90",
    sort: "watched-asc",
    status: "all",
    busy: false,
};

const $ = (sel) => document.querySelector(sel);
const el = {
    error: $("#error"), start: $("#start"), loading: $("#loading"), app: $("#app"),
    dropzone: $("#dropzone"), fileInput: $("#file-input"), demoBtn: $("#demo-btn"),
    notices: $("#notices"), tiles: $("#tiles"), settings: $("#settings"),
    apiKey: $("#api-key"), loadActivity: $("#load-activity"), forgetKey: $("#forget-key"),
    activityStatus: $("#activity-status"), progress: $("#progress"), progressBar: $("#progress-bar"),
    newExport: $("#new-export"), restoreHidden: $("#restore-hidden"), clearAll: $("#clear-all"),
    tabs: $("#tabs"), search: $("#search"), windowFilter: $("#window-filter"), sort: $("#sort"),
    chipsRow: $("#chips-row"), chips: $("#chips"), list: $("#channel-list"),
    toast: $("#toast"), footer: $("#footer-info"),
};

// ---------------------------------------------------------------------------
// Storage (this browser only)
// ---------------------------------------------------------------------------
function load(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function save(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function esc(s) {
    return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString("en-US") : "");
const fmtInt = (n) => Number(n).toLocaleString("en-US");

function channelUrl(row) {
    if (row.id && /^UC[\w-]{22}$/.test(row.id) && !row.id.includes("demo")) {
        return "https://www.youtube.com/channel/" + row.id;
    }
    return row.url && /^https:\/\/(www\.|music\.)?youtube\.com\//.test(row.url) ? row.url : null;
}

function toast(msg, type = "success") {
    el.toast.textContent = msg;
    el.toast.className = "toast " + type;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.toast.classList.add("hidden"), 4500);
}

function showError(msg) {
    el.error.textContent = msg;
    el.error.classList.toggle("hidden", !msg);
}

function show(view) {
    el.start.classList.toggle("hidden", view !== "start");
    el.loading.classList.toggle("hidden", view !== "loading");
    el.app.classList.toggle("hidden", view !== "app");
}

// ---------------------------------------------------------------------------
// Loading the export
// ---------------------------------------------------------------------------
async function handleFiles(fileList) {
    const files = [...fileList];
    if (!files.length || state.busy) return;
    state.busy = true;
    showError("");
    show("loading");

    try {
        const result = await loadTakeout(files);
        const prev = state.data && !state.data.demo ? state.data : null;

        // Single files may arrive one after another: keep the parts we already have.
        const subscriptions = result.subscriptions || (prev && prev.subscriptions);
        const agg = result.events ? aggregate(result.events) : prev && prev.agg;

        if (!result.subscriptions && !result.events) {
            throw new Error('Neither subscriptions nor watch history were found in the file. Does the export include "YouTube and YouTube Music" with "Subscriptions" and "History"?');
        }
        if (!subscriptions) {
            throw new Error('The export is missing the subscriptions (subscriptions.csv). In Takeout, also select "Subscriptions" under YouTube.');
        }

        state.data = {
            subscriptions,
            agg: agg || aggregate([]),
            loadedAt: Date.now(),
            demo: false,
        };
        if (prev === null) {
            state.activity = load(STORE.activity);
            state.hidden = new Set(load(STORE.hidden) || []);
        }
        if (!save(STORE.data, state.data)) {
            toast("The analysis is too large to save and will be lost on reload.", "error");
        }
        state.status = "all";
        refresh();
        show("app");
        for (const w of result.warnings) toast(w, "error");
        if (!result.events && !prev) toast("No watch history found in the export.", "error");
    } catch (err) {
        show(state.data ? "app" : "start");
        showError(err.message || String(err));
    } finally {
        state.busy = false;
        el.fileInput.value = "";
    }
}

function loadDemo() {
    const demo = demoData();
    state.data = { subscriptions: demo.subscriptions, agg: demo.agg, loadedAt: Date.now(), demo: true };
    state.activity = { fetchedAt: Date.now(), channels: demo.activity };
    state.hidden = new Set();
    state.status = "all";
    refresh();
    show("app");
}

// ---------------------------------------------------------------------------
// Channel activity (optional, via API key)
// ---------------------------------------------------------------------------
async function loadActivity() {
    const key = el.apiKey.value.trim();
    if (!key) { toast("Please enter an API key first.", "error"); return; }
    if (state.busy || !state.data || state.data.demo) return;

    state.busy = true;
    el.loadActivity.disabled = true;
    el.progress.classList.remove("hidden");
    el.progressBar.style.width = "0%";
    showError("");

    try {
        const ids = state.data.subscriptions.map((s) => s.id);
        const channels = await fetchActivity(ids, key, {
            onProgress: (done, total) => {
                el.progressBar.style.width = Math.round((done / total) * 100) + "%";
                el.activityStatus.textContent = `${done} of ${total} channels loaded …`;
            },
        });
        state.activity = { fetchedAt: Date.now(), channels };
        save(STORE.activity, state.activity);
        save(STORE.key, key);
        refresh();
        toast("Channel activity loaded.");
    } catch (err) {
        showError(err.message || String(err));
        renderSettings();
    } finally {
        state.busy = false;
        el.loadActivity.disabled = false;
        el.progress.classList.add("hidden");
    }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function refresh() {
    state.report = buildReport({
        subscriptions: state.data.subscriptions,
        agg: state.data.agg,
        activity: state.activity ? state.activity.channels : null,
    });
    renderNotices();
    renderTiles();
    renderSettings();
    renderChips();
    renderList();
    renderFooter();
}

function renderNotices() {
    const s = state.report.summary;
    const notes = [];
    if (state.data.demo) {
        notes.push('This is invented demo data. Use "Channel activity and data" to load your own export.');
    } else {
        if (s.events === 0) {
            notes.push("The export contains no watch history. Without it, it cannot be told which subscriptions you watch. Check that watch history is enabled in your Google account.");
        } else if (s.historyDays < 365) {
            notes.push(`Your watch history only goes back ${s.historyDays} days. Google probably deletes it automatically (the "Auto-delete" setting in YouTube history). For clearer recommendations, set that to 18 or 36 months there – or load channel activity below.`);
        }
        if (s.exportAgeDays !== null && s.exportAgeDays > 30) {
            notes.push(`The export is about ${s.exportAgeDays} days old. The periods refer to the most recent entry in the history (${fmtDate(s.refTime)}).`);
        }
    }
    el.notices.innerHTML = notes.map((n) => `<p class="notice">${esc(n)}</p>`).join("");
}

function renderTiles() {
    const s = state.report.summary;
    const tiles = [
        { value: fmtInt(s.subscriptions), label: "Subscriptions" },
        { value: fmtInt(s.neverWatched), label: "of them never watched in history" },
        { value: fmtInt(s.counts.unsubscribe), label: "Unsubscribe candidates" },
        {
            value: s.shareOnSubs === null ? "–" : Math.round(s.shareOnSubs * 100) + " %",
            label: "of your views are on subscriptions",
        },
        {
            value: fmtInt(s.events),
            label: s.firstTime ? `Views since ${fmtDate(s.firstTime)}` : "Views",
        },
    ];
    el.tiles.innerHTML = tiles
        .map((t) => `<div class="tile"><div class="tile-value">${esc(t.value)}</div><div class="tile-label">${esc(t.label)}</div></div>`)
        .join("");
}

function renderSettings() {
    const demo = state.data.demo;
    el.loadActivity.disabled = demo;
    el.apiKey.disabled = demo;
    el.forgetKey.classList.toggle("hidden", !localStorage.getItem(STORE.key));

    if (demo) {
        el.activityStatus.textContent = "Channel activity is already included in the demo.";
    } else if (state.activity) {
        el.activityStatus.textContent = `Activity last loaded on ${fmtDate(state.activity.fetchedAt)}.`;
    } else {
        el.activityStatus.textContent = "Not loaded yet. The query costs about 2 to 5 % of the free daily quota.";
    }

    const hidden = state.hidden.size;
    el.restoreHidden.classList.toggle("hidden", hidden === 0);
    el.restoreHidden.textContent = `Show ${hidden} done again`;
}

function visibleSubs() {
    return state.report.subs.filter((s) => !state.hidden.has(s.id));
}

function renderChips() {
    const isSubs = state.tab === "subs";
    el.chipsRow.classList.toggle("hidden", !isSubs);
    if (!isSubs) return;

    const subs = visibleSubs();
    const counts = { all: subs.length };
    for (const s of subs) counts[s.rec.status] = (counts[s.rec.status] || 0) + 1;

    el.chips.innerHTML = Object.keys(STATUS)
        .filter((k) => k !== "unknown" || counts.unknown)
        .map((k) => `
            <button class="chip chip-${k} ${state.status === k ? "active" : ""}" data-status="${k}">
                <span class="dot"></span><span>${STATUS[k].label}</span><span class="count">${counts[k] || 0}</span>
            </button>`)
        .join("");
}

function watched(row) {
    return state.window === "all" ? row.watch.total : row.watch["w" + state.window];
}

function uploads(row) {
    if (!row.activity || row.activity.gone) return null;
    return row.activity["u" + (state.window === "all" ? "365" : state.window)] ?? 0;
}

function currentRows() {
    let rows;
    if (state.tab === "subs") {
        rows = visibleSubs();
        if (state.status !== "all") rows = rows.filter((r) => r.rec.status === state.status);
    } else {
        // Only channels watched multiple times in the selected period.
        rows = state.report.others.filter((r) => watched(r) >= 3);
    }

    const q = state.query.trim().toLowerCase();
    if (q) rows = rows.filter((r) => r.title.toLowerCase().includes(q));

    const sort = state.sort;
    const byName = (a, b) => a.title.localeCompare(b.title, "en");
    rows = [...rows].sort((a, b) => {
        switch (sort) {
            case "watched-desc": return watched(b) - watched(a) || byName(a, b);
            case "watched-asc": return watched(a) - watched(b) || byName(a, b);
            case "uploads-desc": return (uploads(b) ?? -1) - (uploads(a) ?? -1) || byName(a, b);
            case "recent": return (b.watch.last || 0) - (a.watch.last || 0) || byName(a, b);
            default: return byName(a, b);
        }
    });
    return rows;
}

function renderRow(row) {
    const isSub = state.tab === "subs";
    const url = channelUrl(row);
    const w = watched(row);
    const u = isSub ? uploads(row) : null;

    let sub;
    if (isSub) {
        sub = row.rec.reason;
    } else {
        const example = row.watch.top[0] ? ` · e.g. "${row.watch.top[0].title}"` : "";
        sub = `last watched on ${fmtDate(row.watch.last)}${example}`;
    }

    const name = url
        ? `<a class="channel-name" href="${esc(url)}" target="_blank" rel="noopener">${esc(row.title)}</a>`
        : `<span class="channel-name">${esc(row.title)}</span>`;
    const avatar = row.thumb && /^https:\/\/yt3\./.test(row.thumb)
        ? `<img src="${esc(row.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span>${esc([...row.title][0] || "?")}</span>`;

    return `
        <div class="channel-row">
            <div class="channel-avatar">${avatar}</div>
            <div class="channel-info">
                ${name}
                <div class="channel-sub" title="${esc(sub)}">${esc(sub)}</div>
            </div>
            <div class="channel-stats">
                <div class="stat"><span class="stat-label">Watched</span><span class="stat-value">${w > 0 ? fmtInt(w) : "—"}</span></div>
                ${isSub && state.activity ? `<div class="stat"><span class="stat-label">Uploads</span><span class="stat-value">${u === null ? "?" : u > 0 ? fmtInt(u) : "—"}</span></div>` : ""}
            </div>
            ${isSub ? `<div class="rec-badge rec-${row.rec.status}">${STATUS[row.rec.status].label}</div>` : ""}
            <div class="row-actions">
                ${url ? `<a class="action-btn" href="${esc(url)}" target="_blank" rel="noopener" title="Open channel on YouTube">YouTube ↗</a>` : ""}
                ${isSub ? `<button class="action-btn" data-hide="${esc(row.id)}" title="Hide as done">Done</button>` : ""}
            </div>
        </div>`;
}

function renderList() {
    const rows = currentRows();
    if (!rows.length) {
        const msg = state.tab === "others"
            ? "No unsubscribed channels that you watched at least three times in this period."
            : "No channels found.";
        el.list.innerHTML = `<div class="no-results"><p>${msg}</p></div>`;
        return;
    }
    const more = rows.length > MAX_ROWS
        ? `<div class="no-results"><p>${fmtInt(rows.length - MAX_ROWS)} more channels – use search or the filters.</p></div>`
        : "";
    el.list.innerHTML = rows.slice(0, MAX_ROWS).map(renderRow).join("") + more;
}

function renderFooter() {
    el.footer.textContent = state.data.demo
        ? "Demo data"
        : `Export loaded on ${fmtDate(state.data.loadedAt)} · The data lives only in this browser.`;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
function setActive(container, btn) {
    container.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
}

function bind() {
    el.fileInput.addEventListener("change", () => handleFiles(el.fileInput.files));
    el.demoBtn.addEventListener("click", loadDemo);

    // Files may be dropped anywhere on the page.
    let dragDepth = 0;
    window.addEventListener("dragenter", (e) => {
        e.preventDefault();
        dragDepth++;
        document.body.classList.add("dragging");
    });
    window.addEventListener("dragleave", () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) document.body.classList.remove("dragging");
    });
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
        e.preventDefault();
        dragDepth = 0;
        document.body.classList.remove("dragging");
        if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });

    el.loadActivity.addEventListener("click", loadActivity);
    el.forgetKey.addEventListener("click", () => {
        localStorage.removeItem(STORE.key);
        el.apiKey.value = "";
        renderSettings();
        toast("API key removed.");
    });
    el.newExport.addEventListener("click", () => el.fileInput.click());
    el.restoreHidden.addEventListener("click", () => {
        state.hidden = new Set();
        save(STORE.hidden, []);
        renderSettings();
        renderChips();
        renderList();
    });
    el.clearAll.addEventListener("click", () => {
        if (!confirm("Delete export, channel activity, API key and done channels from this browser?")) return;
        Object.values(STORE).forEach((k) => localStorage.removeItem(k));
        state.data = null;
        state.activity = null;
        state.hidden = new Set();
        el.apiKey.value = "";
        el.settings.open = false;
        showError("");
        show("start");
    });

    el.tabs.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tab]");
        if (!btn) return;
        state.tab = btn.dataset.tab;
        setActive(el.tabs, btn);
        if (state.tab === "others" && state.sort === "watched-asc") {
            state.sort = "watched-desc";
            el.sort.value = state.sort;
        }
        renderChips();
        renderList();
    });
    el.windowFilter.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-window]");
        if (!btn) return;
        state.window = btn.dataset.window;
        setActive(el.windowFilter, btn);
        renderList();
    });
    el.search.addEventListener("input", () => { state.query = el.search.value; renderList(); });
    el.sort.addEventListener("change", () => { state.sort = el.sort.value; renderList(); });
    el.chips.addEventListener("click", (e) => {
        const chip = e.target.closest(".chip");
        if (!chip) return;
        state.status = chip.dataset.status;
        renderChips();
        renderList();
    });
    el.list.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-hide]");
        if (!btn) return;
        state.hidden.add(btn.dataset.hide);
        if (!state.data.demo) save(STORE.hidden, [...state.hidden]);
        renderSettings();
        renderChips();
        renderList();
    });
}

function init() {
    bind();
    el.apiKey.value = load(STORE.key) || "";
    state.hidden = new Set(load(STORE.hidden) || []);

    const data = load(STORE.data);
    if (data && Array.isArray(data.subscriptions) && data.agg && Array.isArray(data.agg.channels)) {
        state.data = data;
        state.activity = load(STORE.activity);
        refresh();
        show("app");
    } else {
        show("start");
    }
}

init();
