# YouTube Subscription Check

Shows you which of your YouTube subscriptions you really watch, which you can unsubscribe from, and which channels you watch often without being subscribed to them.

The page is purely static and runs entirely in the browser. You drop in your Google Takeout export, and the analysis happens locally. There is no server, no login and no upload.

## How it works

1. Open [takeout.google.com](https://takeout.google.com/) and click "Deselect all".
2. Tick only "YouTube and YouTube Music".
3. There, open "All YouTube data included" and leave only "Subscriptions" and "History" enabled.
4. Optional: under "Multiple formats", set History to JSON. HTML works in German and English; JSON works in any language.
5. Create the export, download the ZIP file and drop it on the page.

With this small selection the export is usually ready within a few minutes. Instead of the ZIP file you can also drop the individual files (`subscriptions.csv`, `watch-history.html` or `watch-history.json`) directly.

To try it out without an own export, the start page offers demo data.

## What you get

- **My subscriptions:** per channel, how often you watched it in 30, 90 and 365 days, with a recommendation (keep, review, unsubscribe) plus a reason.
- **Not subscribed, often watched:** channels you watch regularly but have not subscribed to.
- **Unsubscribing:** the "YouTube ↗" button opens the channel, where you unsubscribe with one click. With "Done" you hide the channel from the list.

### Recommendations

| Your history | Recommendation |
|---|---|
| Watched in the last 90 days | Keep |
| Watched in the last 365 days, but not in the last 90 | Review |
| More than a year ago or never watched | Unsubscribe |

With channel activity loaded, two more cases apply: a channel you still watch but has not uploaded for over a year becomes "Review". A channel that no longer exists becomes "Unsubscribe".

If your history does not go back a full year, "not watched" alone is too weak evidence. Such channels then land on "Review" – unless channel activity shows that the channel is inactive or has uploaded videos in that time that you did not watch.

> Google automatically deletes YouTube history after 3, 18 or 36 months, depending on the setting. You find the setting at [myactivity.google.com](https://myactivity.google.com/product/youtube) under "Auto-delete".

The time windows are relative to the most recent entry in the history, not to today's date. That way even an older export yields sensible numbers.

## Channel activity (optional)

The Takeout export says nothing about whether a channel still uploads. With your own API key the page fetches that public data:

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/) and enable the "YouTube Data API v3".
2. Under "APIs & Services → Credentials", create an **API key**. An OAuth client is not needed.
3. Restrict the key to the "YouTube Data API v3" and to the address you use for the page.
4. Enter it on the page under "Channel activity and data".

Only the channel IDs of your subscriptions are sent, nothing from your history. One query costs one or two units of the free daily quota of 10,000 per subscription.

## Privacy

- The export is read in the browser and never leaves it.
- The analysis, the API key and the channels marked as done live in this browser's `localStorage`. Under "Channel activity and data" you can delete everything again.
- A Content-Security-Policy allows network access only to `www.googleapis.com` (for the optional channel activity) and to Google's image server for channel pictures.
- Watch history cannot be fetched via the API. The Takeout export is the only practical way.

## Starting locally and developing

The page uses ES modules and therefore needs a small web server; a double-click on `index.html` is not enough:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8765/>. There is no build step and no dependencies.

Tests (Node 20 or newer):

```bash
node --test tests/*.mjs
```

## Publishing on GitHub Pages

1. Push the repository to GitHub.
2. Under "Settings → Pages", choose "Deploy from a branch" as source, branch `main`, folder `/ (root)`.

`data/` and `secrets/` are in `.gitignore` and do not belong in the repository.

## Project structure

```
index.html        Page
style.css         Styles
js/app.js         UI and state
js/takeout.js     Reading the Takeout export (ZIP, HTML, JSON, CSV)
js/zip.js         Dependency-free ZIP reader
js/analyze.js     Per-channel statistics and recommendations
js/youtube.js     Optional channel-activity query
js/demo.js        Demo data
tests/            Tests for parser and analysis
```

## Known limitations

- Tested with a German export in HTML format. English exports and the JSON format are currently only covered by tests with reconstructed examples.
- The channel-activity query has not yet been tried with a real API key.
- For languages other than German and English, please export the history as JSON.

Please report bugs and improvements as an issue or pull request.

## License

[MIT](LICENSE)

This project is not affiliated with YouTube or Google.
