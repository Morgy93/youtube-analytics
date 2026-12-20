// Optional query of public channel data via the YouTube Data API.
// Needs only an API key, no login. Only the channel IDs of your
// subscriptions are sent – no data from the watch history.

const API = "https://www.googleapis.com/youtube/v3";
const DAY = 86400000;
const MAX_PAGES = 6; // up to 300 uploads per channel

export class ApiError extends Error {
    constructor(message, { status, reason } = {}) {
        super(message);
        this.status = status;
        this.reason = reason;
    }
}

async function get(path, params, key, signal) {
    const url = `${API}/${path}?${new URLSearchParams(params)}`;
    const res = await fetch(url, { headers: { "X-Goog-Api-Key": key }, signal });
    if (res.ok) return res.json();

    let reason = "", message = `HTTP ${res.status}`;
    try {
        const body = await res.json();
        reason = body?.error?.errors?.[0]?.reason || body?.error?.status || "";
        message = body?.error?.message || message;
    } catch { /* no JSON */ }

    if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
        message = "The API key's daily quota is used up. Try again tomorrow.";
    } else if (res.status === 400 && /API key not valid/i.test(message)) {
        message = "The API key is invalid.";
    } else if (res.status === 403 && /referer|referrer|blocked|not been used|disabled/i.test(message)) {
        message = 'The API key does not allow this query. Check that the "YouTube Data API v3" is enabled and that the website restriction matches this page.';
    }
    throw new ApiError(message, { status: res.status, reason });
}

async function fetchChannelInfo(ids, key, signal) {
    const out = {};
    for (let i = 0; i < ids.length; i += 50) {
        const data = await get("channels", {
            part: "snippet,statistics",
            id: ids.slice(i, i + 50).join(","),
            maxResults: "50",
            fields: "items(id,snippet(title,thumbnails/default/url),statistics(subscriberCount,videoCount,hiddenSubscriberCount))",
        }, key, signal);
        for (const it of data.items || []) {
            const st = it.statistics || {};
            out[it.id] = {
                title: it.snippet?.title || null,
                thumb: it.snippet?.thumbnails?.default?.url || null,
                subscribers: st.hiddenSubscriberCount ? null : Number(st.subscriberCount || 0),
                videos: Number(st.videoCount || 0),
            };
        }
    }
    return out;
}

async function fetchUploads(channelId, key, now, signal) {
    const playlistId = "UU" + channelId.slice(2);
    const cutoff = now - 365 * DAY;
    const times = [];
    let pageToken = "";
    let capped = false;

    for (let page = 0; page < MAX_PAGES; page++) {
        let data;
        try {
            data = await get("playlistItems", {
                part: "contentDetails",
                playlistId,
                maxResults: "50",
                fields: "nextPageToken,items/contentDetails/videoPublishedAt",
                ...(pageToken ? { pageToken } : {}),
            }, key, signal);
        } catch (err) {
            if (err instanceof ApiError && err.status === 404) return { none: true, u30: 0, u90: 0, u365: 0, lastUpload: null };
            throw err;
        }
        let oldest = Infinity;
        for (const it of data.items || []) {
            const t = Date.parse(it.contentDetails?.videoPublishedAt);
            if (Number.isFinite(t)) { times.push(t); if (t < oldest) oldest = t; }
        }
        pageToken = data.nextPageToken || "";
        if (!pageToken || oldest < cutoff) break;
        if (page === MAX_PAGES - 1) capped = true;
    }

    if (!times.length) return { none: true, u30: 0, u90: 0, u365: 0, lastUpload: null };
    const count = (days) => times.filter((t) => now - t <= days * DAY).length;
    return { lastUpload: Math.max(...times), u30: count(30), u90: count(90), u365: count(365), capped };
}

/**
 * Loads channel info and upload activity for all given channel IDs.
 * Returns: { [channelId]: { title, thumb, subscribers, videos, lastUpload, u30, u90, u365, none?, gone?, capped? } }
 */
export async function fetchActivity(ids, key, { onProgress, signal, now = Date.now(), concurrency = 5 } = {}) {
    const info = await fetchChannelInfo(ids, key, signal);
    const result = {};
    let done = 0;
    let next = 0;

    async function worker() {
        while (next < ids.length) {
            const id = ids[next++];
            if (!info[id]) {
                result[id] = { gone: true };
            } else {
                result[id] = { ...info[id], ...(await fetchUploads(id, key, now, signal)) };
            }
            done++;
            if (onProgress) onProgress(done, ids.length);
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
    return result;
}
