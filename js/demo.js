// Invented sample data, so the page can be tried out without an own export.

const DAY = 86400000;

const NAMES = [
    "Kitchen Lab", "Retro Pixel", "Tracks & Rails", "The Workshop", "Cosmos Compact", "City Gardener",
    "Keystroke", "Cycle Trip North", "Code at Night", "Film Flaws", "Coffee School", "Boarding House",
    "Wanderlust TV", "Soldering Station", "History in Brief", "Bakery Time", "Synth Cellar", "Weather Frog",
    "Trail Runner", "Chess Eye", "Photo Light", "Dog School Central", "Little Kitchen", "Drive Shaft",
    "Night Shift Gaming", "Wood & Glue", "Number Game", "Mountain Path", "Tea Hour", "Model Building South",
    "Minimal Living", "Observatory", "Bicycle Workshop", "Language Café", "Basement Band", "Garden in a Pot",
];
const EXTRA = ["Tool Box", "Documentaries on Sunday", "Lo-Fi Radio", "Tech Explained", "Daily Pasta", "Train Window", "Speedrun Archive", "Knowledge in 5"];

function rng(seed) {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const fakeId = (i) => "UC" + String(i).padStart(4, "0") + "demo-demo-demo-dem";

export function demoData(now = Date.now()) {
    const rand = rng(42);
    const subscriptions = [];
    const channels = [];
    const activity = {};
    const totals = { total: 0, attributed: 0, w30: 0, w90: 0, w365: 0 };

    const addWatch = (id, name, profile) => {
        const w30 = profile >= 2 ? Math.floor(rand() * 12) : 0;
        const w90 = w30 + (profile >= 2 ? Math.floor(rand() * 20) : 0);
        const w365 = w90 + (profile >= 1 ? 1 + Math.floor(rand() * 25) : 0);
        const total = w365 + Math.floor(rand() * 40) * (profile >= 0 ? 1 : 0);
        if (!total) return;
        const lastAge = w30 ? rand() * 30 : w90 ? 30 + rand() * 60 : w365 ? 90 + rand() * 270 : 400 + rand() * 600;
        channels.push({
            id, name, url: null, total, w30, w90, w365, music: 0,
            first: now - (900 + rand() * 600) * DAY,
            last: now - lastAge * DAY,
            top: [{ title: `${name}: Episode ${1 + Math.floor(rand() * 90)}`, url: null, seen: 1 + Math.floor(rand() * 3) }],
        });
        totals.total += total; totals.attributed += total;
        totals.w30 += w30; totals.w90 += w90; totals.w365 += w365;
    };

    NAMES.forEach((name, i) => {
        const id = fakeId(i);
        subscriptions.push({ id, title: name });
        // -1 = never watched, 0 = earlier, 1 = within the last year, 2 = regularly
        const profile = [2, 2, 1, -1, 2, 0, -1, 1, 2, -1, 0, 2][i % 12];
        addWatch(id, name, profile);

        const upload = [0, 1, 2, 0, 0, 3, 1, 0, 0, 2, 0, 1][(i * 5) % 12]; // 0 active, 1 rare, 2 dead, 3 deleted
        if (upload === 3) { activity[id] = { gone: true }; return; }
        const u30 = upload === 0 ? 1 + Math.floor(rand() * 12) : 0;
        const u90 = upload === 0 ? u30 * 3 : 0;
        const u365 = upload === 2 ? 0 : u90 * 4 + Math.floor(rand() * 6) + (upload === 1 ? 2 : 0);
        activity[id] = {
            title: name, thumb: null,
            subscribers: Math.floor(rand() * 900000), videos: 50 + Math.floor(rand() * 900),
            u30, u90, u365,
            lastUpload: now - (upload === 0 ? rand() * 20 : upload === 1 ? 100 + rand() * 200 : 500 + rand() * 900) * DAY,
        };
    });

    EXTRA.forEach((name, i) => addWatch(fakeId(100 + i), name, 2));
    channels.sort((a, b) => b.total - a.total);

    return {
        subscriptions,
        agg: { refTime: now, firstTime: now - 1500 * DAY, ...totals, channels },
        activity,
    };
}
