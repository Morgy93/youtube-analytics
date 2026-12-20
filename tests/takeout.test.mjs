import test from "node:test";
import assert from "node:assert/strict";
import { parseHistoryHtml, parseHistoryJson, parseLocalTime, parseSubscriptionsCsv } from "../js/takeout.js";
import { aggregate, buildReport, recommend } from "../js/analyze.js";
import { demoData } from "../js/demo.js";

const DAY = 86400000;
const ID_A = "UC" + "a".repeat(22);
const ID_B = "UC" + "b".repeat(22);

test("Timestamps: German, English, British", () => {
    assert.equal(parseLocalTime("15.12.2026, 17:57:35 MEZ"), Date.UTC(2026, 11, 15, 16, 57, 35));
    assert.equal(parseLocalTime("Dec 15, 2026, 5:57:35\u202fPM CET"), Date.UTC(2026, 11, 15, 16, 57, 35));
    assert.equal(parseLocalTime("15 Dec 2026, 16:57:35 GMT"), Date.UTC(2026, 11, 15, 16, 57, 35));
    assert.equal(parseLocalTime("nonsense"), null);
});

test("HTML history: video, channel, date; date in title does not interfere", () => {
    const cell = (inner, extra = "") =>
        `<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell"><p class="mdl-typography--title">YouTube<br></p></div>` +
        `<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">${inner}</div>` +
        `<div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption">${extra}</div></div></div>`;
    const html = "<html><body>" +
        cell(`<a href="https://www.youtube.com/watch?v=abcdefghijk">Review 01.02.2020 &amp; more</a> watched<br><a href="https://www.youtube.com/channel/${ID_A}">Channel A</a><br>15.12.2026, 17:57:35 MEZ<br>`) +
        cell(`<a href="https://www.youtube.com/watch?v=zzzzzzzzzzz">Deleted</a> watched<br>14.12.2026, 10:00:00 MEZ<br>`) +
        cell(`<a href="https://www.youtube.com/watch?v=adadadadada">Ad</a> watched<br>14.12.2026, 09:00:00 MEZ<br>`, "<b>Details:</b><br>From Google Ads<br>") +
        "</body></html>";
    const events = parseHistoryHtml(html);
    assert.equal(events.length, 2);
    assert.equal(events[0].title, "Review 01.02.2020 & more");
    assert.equal(events[0].channelId, ID_A);
    assert.equal(events[0].videoId, "abcdefghijk");
    assert.equal(events[0].time, Date.UTC(2026, 11, 15, 16, 57, 35));
    assert.equal(events[1].channel, null);
});

test("JSON history: ads are skipped, prefix removed", () => {
    const events = parseHistoryJson(JSON.stringify([
        { header: "YouTube", title: "Watched A video", titleUrl: "https://www.youtube.com/watch?v=abcdefghijk", subtitles: [{ name: "Channel A", url: `https://www.youtube.com/channel/${ID_A}` }], time: "2026-12-15T16:57:35.000Z" },
        { header: "YouTube", title: "Watched Ad", titleUrl: "https://www.youtube.com/watch?v=adadadadada", details: [{ name: "From Google Ads" }], time: "2026-12-15T16:00:00.000Z" },
    ]));
    assert.equal(events.length, 1);
    assert.equal(events[0].title, "A video");
    assert.equal(events[0].channelId, ID_A);
});

test("subscriptions.csv: header row, blank lines and quotes", () => {
    const subs = parseSubscriptionsCsv(`Channel ID,Channel URL,Channel title\n${ID_A},http://www.youtube.com/channel/${ID_A},"Channel, with comma"\n\n${ID_B},http://www.youtube.com/channel/${ID_B},Channel B\n`);
    assert.deepEqual(subs, [{ id: ID_A, title: "Channel, with comma" }, { id: ID_B, title: "Channel B" }]);
});

test("Analysis: -Topic channel counts towards the subscription, foreign channel goes to others", () => {
    const now = Date.UTC(2026, 11, 15);
    const ev = (channel, channelId, daysAgo, n) => ({ videoId: `v${n}`, title: `t${n}`, url: null, channel, channelId, channelUrl: null, time: now - daysAgo * DAY, music: false });
    const agg = aggregate([
        ev("Channel A", ID_A, 0, 1), ev("Channel A - Topic", "UC" + "t".repeat(22), 10, 2),
        ev("Foreign", "UC" + "f".repeat(22), 5, 3), ev("Channel A", ID_A, 500, 4),
    ]);
    const rep = buildReport({ subscriptions: [{ id: ID_A, title: "Channel A" }, { id: ID_B, title: "Channel B" }], agg, now });
    assert.equal(rep.subs[0].watch.total, 3);
    assert.equal(rep.subs[0].rec.status, "keep");
    assert.equal(rep.subs[1].rec.status, "unsubscribe");
    assert.deepEqual(rep.others.map((o) => o.title), ["Foreign"]);
});

test("Recommendation: short history without activity is only “review”", () => {
    const none = { total: 0, w30: 0, w90: 0, w365: 0, first: null, last: null };
    assert.equal(recommend(none, undefined, { historyDays: 89 }).status, "review");
    assert.equal(recommend(none, { u90: 12, lastUpload: Date.now() - DAY }, { historyDays: 89 }).status, "unsubscribe");
    assert.equal(recommend(none, { gone: true }, { historyDays: 89 }).status, "unsubscribe");
    assert.equal(recommend(none, undefined, { historyDays: 800 }).status, "unsubscribe");
});

test("Demo data can be analysed", () => {
    const d = demoData();
    const rep = buildReport({ subscriptions: d.subscriptions, agg: d.agg, activity: d.activity });
    assert.equal(rep.subs.length, d.subscriptions.length);
    assert.ok(rep.summary.counts.unsubscribe > 0 && rep.summary.counts.keep > 0 && rep.summary.counts.review > 0);
});
