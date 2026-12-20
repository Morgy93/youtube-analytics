// Aggregates views per channel and derives recommendations from them.

const DAY = 86400000;

export function normName(name) {
    return String(name || "")
        .normalize("NFKC")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase()
        .replace(/\s+-\s*topic$/, "");
}

/** Auto-generated music channels ("Artist - Topic"). */
export const isTopic = (name) => /\s-\s*topic$/i.test(String(name || ""));

/**
 * Views -> compact statistics per channel.
 * The windows (30/90/365 days) are relative to the most recent entry
 * in the history, so an older export still yields sensible numbers.
 */
export function aggregate(events) {
    let refTime = 0;
    let firstTime = Infinity;
    for (const e of events) {
        if (e.time === null) continue;
        if (e.time > refTime) refTime = e.time;
        if (e.time < firstTime) firstTime = e.time;
    }

    const totals = { total: events.length, attributed: 0, w30: 0, w90: 0, w365: 0 };
    const byKey = new Map();

    for (const e of events) {
        const age = e.time === null ? Infinity : (refTime - e.time) / DAY;
        if (age <= 30) totals.w30++;
        if (age <= 90) totals.w90++;
        if (age <= 365) totals.w365++;

        if (!e.channel) continue;
        totals.attributed++;

        const key = e.channelId || "name:" + normName(e.channel);
        let c = byKey.get(key);
        if (!c) {
            c = {
                id: e.channelId || null, name: e.channel, url: e.channelUrl || null,
                total: 0, w30: 0, w90: 0, w365: 0, first: null, last: null, music: 0,
                videos: new Map(),
            };
            byKey.set(key, c);
        }
        c.total++;
        if (e.music) c.music++;
        if (age <= 30) c.w30++;
        if (age <= 90) c.w90++;
        if (age <= 365) c.w365++;
        if (e.time !== null) {
            if (c.first === null || e.time < c.first) c.first = e.time;
            if (c.last === null || e.time > c.last) c.last = e.time;
        }

        const vKey = e.videoId || e.title;
        if (vKey) {
            const v = c.videos.get(vKey);
            if (v) v.seen++;
            else c.videos.set(vKey, { title: e.title, url: e.url, seen: 1 });
        }
    }

    const channels = [...byKey.values()].map((c) => {
        const top = [...c.videos.values()].sort((a, b) => b.seen - a.seen).slice(0, 3);
        const { videos, ...rest } = c;
        return { ...rest, top };
    });
    channels.sort((a, b) => b.total - a.total);

    return {
        refTime: refTime || null,
        firstTime: Number.isFinite(firstTime) ? firstTime : null,
        ...totals,
        channels,
    };
}

const emptyWatch = () => ({ total: 0, w30: 0, w90: 0, w365: 0, first: null, last: null, music: 0, top: [] });

function mergeWatch(target, c) {
    target.total += c.total;
    target.w30 += c.w30;
    target.w90 += c.w90;
    target.w365 += c.w365;
    target.music += c.music;
    if (c.first !== null && (target.first === null || c.first < target.first)) target.first = c.first;
    if (c.last !== null && (target.last === null || c.last > target.last)) target.last = c.last;
    target.top = [...target.top, ...c.top].sort((a, b) => b.seen - a.seen).slice(0, 3);
}

const fmtDate = (ms) => new Date(ms).toLocaleDateString("en-US");
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Recommendation for a subscription.
 * watch:    statistics from the history
 * activity: optional upload data for the channel (or undefined)
 */
export function recommend(watch, activity, { hasHistory = true, historyDays = 365, now = Date.now() } = {}) {
    if (activity && activity.gone) {
        return { status: "unsubscribe", reason: "This channel no longer exists or is not public." };
    }
    if (!hasHistory) {
        return { status: "unknown", reason: "The export contains no watch history." };
    }

    const idleDays = activity && activity.lastUpload ? Math.floor((now - activity.lastUpload) / DAY) : null;
    const dead = !!activity && (activity.none || (idleDays !== null && idleDays > 365));

    if (watch.w90 > 0) {
        if (dead) {
            return {
                status: "review",
                reason: activity.none
                    ? "You still watch this channel, but it has no public videos anymore."
                    : `You still watch this channel, but it has not uploaded anything for ${idleDays} days.`,
            };
        }
        return { status: "keep", reason: `${plural(watch.w90, "video", "videos")} watched in the last 90 days.` };
    }

    if (watch.w365 > 0) {
        return {
            status: "review",
            reason: `Last watched on ${fmtDate(watch.last)}, ${plural(watch.w365, "video", "videos")} in the last year.`,
        };
    }

    // If the history does not go back a full year (for example because
    // Google deletes it automatically after 3 months), "not watched"
    // alone is too weak evidence.
    if (historyDays < 365 && watch.total === 0) {
        const span = `Not watched in the ${historyDays} days of your history.`;
        if (!activity) {
            return { status: "review", reason: `${span} The history is too short for a clear verdict.` };
        }
        if (dead) {
            return {
                status: "unsubscribe",
                reason: `${span} ${activity.none ? "The channel has no public videos." : `The channel has been inactive for ${idleDays} days.`}`,
            };
        }
        if (activity.u90 > 0 && historyDays >= 60) {
            return {
                status: "unsubscribe",
                reason: `${span} The channel uploaded ${plural(activity.u90, "video", "videos")} in the last 90 days.`,
            };
        }
        return { status: "review", reason: `${span} The channel uploads only rarely.` };
    }

    let reason = watch.total > 0 && watch.last !== null
        ? `Last watched on ${fmtDate(watch.last)}.`
        : "Never watched in the entire history.";
    if (activity) {
        if (dead) {
            reason += activity.none ? " The channel has no public videos." : ` The channel has been inactive for ${idleDays} days.`;
        } else if (activity.u90 > 0) {
            reason += ` The channel uploaded ${plural(activity.u90, "video", "videos")} in the last 90 days.`;
        }
    }
    return { status: "unsubscribe", reason };
}

/**
 * Builds the analysis: one row per subscription plus the list of frequently
 * watched channels that are not subscribed.
 */
export function buildReport({ subscriptions, agg, activity = null, now = Date.now() }) {
    const byId = new Map();
    const byName = new Map();
    for (const c of agg.channels) {
        if (c.id) byId.set(c.id, c);
        const key = normName(c.name);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(c);
    }

    const subscribedIds = new Set(subscriptions.map((s) => s.id));
    const used = new Set();
    const hasHistory = agg.total > 0;
    const historyDays = agg.firstTime && agg.refTime ? Math.max(1, Math.round((agg.refTime - agg.firstTime) / DAY)) : 0;

    const subs = subscriptions.map((s) => {
        const watch = emptyWatch();
        const direct = byId.get(s.id);
        if (direct) { mergeWatch(watch, direct); used.add(direct); }

        // Views via the music channel ("- Topic") or without a channel ID
        // count towards the subscription with the same name.
        for (const c of byName.get(normName(s.title)) || []) {
            if (used.has(c) || (c.id && subscribedIds.has(c.id))) continue;
            if (!c.id || isTopic(c.name)) { mergeWatch(watch, c); used.add(c); }
        }

        const act = activity ? activity[s.id] : undefined;
        return {
            id: s.id,
            title: (act && act.title) || s.title,
            thumb: act ? act.thumb : null,
            watch,
            activity: act || null,
            rec: recommend(watch, act, { hasHistory, historyDays, now }),
        };
    });

    const others = agg.channels
        .filter((c) => !used.has(c) && !(c.id && subscribedIds.has(c.id)) && !isTopic(c.name))
        .map((c) => ({ id: c.id, title: c.name, url: c.url, watch: c }));

    const watchedOnSubs = subs.reduce((n, s) => n + s.watch.total, 0);
    const counts = { keep: 0, review: 0, unsubscribe: 0, unknown: 0 };
    for (const s of subs) counts[s.rec.status]++;

    return {
        subs,
        others,
        summary: {
            subscriptions: subs.length,
            neverWatched: subs.filter((s) => s.watch.total === 0).length,
            counts,
            events: agg.total,
            watchedOnSubs,
            shareOnSubs: agg.attributed ? watchedOnSubs / agg.attributed : null,
            firstTime: agg.firstTime,
            refTime: agg.refTime,
            historyDays,
            exportAgeDays: agg.refTime ? Math.floor((now - agg.refTime) / DAY) : null,
        },
    };
}
