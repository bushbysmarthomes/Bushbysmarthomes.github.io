# Huso HQ versions (was Bushby Status)

Rules (13 Dec 2026, Matt: "start adding a version number"):
1. The version shows on screen, at the end of the "Checked at" line (e.g. "v1.5").
2. Every change that goes live raises it by 0.1 (v1.5 -> v1.6). A big redesign goes to the next whole number (v2.0).
3. Set it in hq-site/status.js (APP_VERSION) and add a line below in the same commit. Never reuse a number.
   Also raise the ?v= number after status.js (and any other changed file) in index.html: that number is what makes phones load the new file (v1.6 was missed at first, 13 Dec 2026).
4. The page checks for a newer version every time it is opened and reloads itself onto it.
5. HQ lives in hq-site/ since 2.37 and is served only at hq.husohost.co.uk, by its own Cloudflare Pages project. Nothing else goes in that folder: no customer
   app page, no hub file, no script from anywhere else. Run hq-build/build_hq.py check --site hq-site before every upload.
6. app/status/ is the old address. It keeps the "HQ has moved" page, hub-files.json and update-review.json. Keep changing those two lists there: Studio
   and HQ both read them from there. Never copy them into hq-site.

| Version | Date | What changed |
|---|---|---|
| 1.0 | before 13 Dec 2026 | Status board, Dashboard, Updates, Update log, one-tap updates |
| 1.1 | 13 Dec 2026 | Homes named bsh-... come up already filled in under key icon > One-tap updates; ?hub= link goes straight to a hub's sign-in |
| 1.2 | 13 Dec 2026 | Hubs Studio has linked sign in by themselves (locked key in the home's Healthchecks check) |
| 1.3 | 13 Dec 2026 | Tells each signed-in hub it is linked, even with no update box |
| 1.4 | 13 Dec 2026 | One drop-down per house in the updates list; says why a hub can't be reached |
| 1.5 | 13 Dec 2026 | Version number on screen; reloads onto a new version without the browser's 10-minute cache |
| 1.6 | 13 Dec 2026 | Each house's Updates fold-out also lists its 3D model engine and Bushby files updates, with the same press-and-hold buttons as the Homes tab |
| 1.7 | 13 Dec 2026 | A moving progress bar while a hub installs updates, the 3D model engine or Bushby files; after an engine install it says "Installed engine x" instead of offering the update again until the hub next reports |
| 2.0 | 14 Dec 2026 | Huso HQ: new name, icon (white roof, amber light) and navy/sand colours (amber in dark mode); on-screen "Bushby" reads "Huso" (hub reports and bushby_ names read as before) |
| 2.1 | 14 Dec 2026 | A home opened in the "fine" list stays a row you can close: a refresh no longer swaps it for a full card |
| 2.2 | 14 Dec 2026 | Manifest link carries a version number, so phones pick up the Huso HQ icon and name when installing |
| 2.3 | 14 Dec 2026 | Light icon (sand tile, navy roof, amber light) so it looks different from the customer app; new icon file names |
| 2.4 | 14 Dec 2026 | Home-screen icon only: bolder roof and larger light (hq-bold-*); the header logo inside the page is unchanged |
| 2.5 | 14 Dec 2026 | Each home card on the board folds up to its name and state with the arrow (or a tap on its heading); kept per home in this browser |
| 2.6 | 15 Dec 2026 | Ask HQ: ask Claude about the homes, read-only, through ask-service/worker.js; "Ask about this home" on each home card |
| 2.7 | 15 Dec 2026 | Ask HQ reviews updates: reads the release notes for the exact version and saves a verdict (safe, check first, wait) on this device; "Review with Ask HQ" on each home in the Updates tab |
| 2.8 | 15 Dec 2026 | After a one-tap update HQ follows the hub's own check and shows the result in a card (running as before, or what stopped), with Ask HQ's list of what to check by hand; still there if HQ was closed in between |
| 2.9 | 15 Dec 2026 | Ask HQ reads each home's Repairs live from its hub, in full, and has Fix (Home Assistant's own fix steps) and Ignore buttons for them |
| 2.10 | 15 Dec 2026 | Map: homes close together in different states show side by side in their own colours (or a ring split by state), and only a home with a problem is named |
| 2.11 | 15 Dec 2026 | The 2-day wait for the hub files counts each file on its own, so updating one alone at the test home still makes the other homes wait |
| 2.12 | 15 Dec 2026 | Homes being set up: mark a home (Setup tag in Healthchecks.io) and it moves to its own group, with its own map dot, and is never counted as offline or needing attention |
| 2.13 | 15 Dec 2026 | The top stays pinned while you scroll: name bar, status, Updates waiting, Ask HQ and the Homes / Dashboard / Updates tabs (on a phone held sideways, just the tabs). Changing tab starts at the top of that tab |
| 2.14 | 16 Dec 2026 | App pages (Alerts & automations, Menu, Quick access, Alexa) have their own light and press-and-hold update, with Go back; no laptop or hub drive needed |
| 2.15 | 16 Dec 2026 | Signal map: a fold on each home showing which plug every Zigbee device connects through and how good each link is, read live from that home's hub while it is open |
| 2.16 | 16 Dec 2026 | Signal map: Wi-Fi devices (such as a hot tub gateway) listed under the Zigbee map; long device names no longer cut off on narrow phones |
| 2.17 | 16 Dec 2026 | Warns when a home reports in but can't be reached from outside; on a phone only the tabs and one status line stay at the top; Dashboard sections fold to one line with the answer on it; one set of signal colours (red, amber, green); update advice reviewed 16 Dec; small fixes |
| 2.18 | 16 Dec 2026 | The test home may run newer hub files than the list offers: it is no longer shown as out of date, and it no longer stops other homes updating to the listed ones |
| 2.19 | 16 Dec 2026 | Shows when somebody is locked out of a home after too many wrong passwords, and lets them back in with a press and hold (the hub restarts; needs hub files 2026-12-16h) |
| 2.20 | 16 Dec 2026 | Opens with a face or fingerprint (a passkey, through Cloudflare's login). The board covers itself and asks again when the sign-in runs out, also when left open. Copies of HQ on any other address only say where it has moved |
| 2.21 | 16 Dec 2026 | Closes a way round the lock: odd spellings of HQ's address go to the real one instead of opening the board |
| 2.22 | not published | Huso Updates helper build (which homes install their own updates). Number kept for it: rebuild it on the newest HQ |
| 2.23 | 19 Dec 2026 | Home codes are huso-xxxx (older bsh- codes still work) and found on any Huso address. A home can't be linked to another home's hub: the same hub twice is refused, and a hub in the wrong place is signed out. Shows the name of the hub it is signed in to |
| 2.24 | 19 Dec 2026 | HQ moved to its Huso address, behind the same face or fingerprint lock. The old address says where it went and lets you copy the keys |
| 2.25 | 19 Dec 2026 | A hub that has not recorded its app pages version is shown as not recorded, instead of out of date, and is no longer offered an older homeowner version |
| 2.26 | 19 Dec 2026 | HQ checks its own list: when Copenhagen has run a newer engine or app pages for two days and the list doesn't have it, a warning says so. A holiday let is shown with its Huso Host engine and never offered the homeowner one |
| 2.27 | not published | Ask HQ password build. Number kept for it |
| 2.28 | 24 Dec 2026 | Outage alerts: HQ alerts this phone when a home goes offline (about 3 minutes, 10 if the hub is only restarting) and when it is back. Key icon > Outage alerts. Needs the hq-alerts service |
| 2.29–2.33 | not published | Kept for builds made on 23–24 Dec that aren't live yet (2.31 customer offline message, 2.33 customer sign-off) |
| 2.34 | 25 Dec 2026 | Outage alerts: "offline" and "back" no longer replace each other on the phone, and an offline alert stays on screen until tapped. Opening HQ updates the phone's alert code. Outage alerts page says to let HQ through Do Not Disturb |
| 2.35 | 27 Dec 2026 | Signal: Zigbee links read on the TI stick scale (dBm about LQI x 0.33 - 90). Weak is now under 25 (about -82 dBm), not under 50; the weakest link and any weak ones show their dBm. Findon's "4 weak links (weakest 47)" were all good links (Matt: "Fix hq then") |
| 2.36 | 27 Dec 2026 | Ask HQ password: the phone's password manager offers to keep it and fills it in on a new phone (rebuilt from the unpublished 2.27). Map: homes close together keep their places whatever their state, west to east then by name (rebuilt from the unpublished 2.31) |
| 2.37 | not published | HQ on its own address. Number used for that build in hq-site; it goes live as 2.39 |
| 2.38 | not live yet | Ask HQ knows each device's signal and battery history, read from the home's hub, including the last values before a sensor dropped. It always gives steps to fix it. When a Zigbee device is offline it tries a reconnect by itself (4 minutes, never with guests staying) and shows whether it came back |
| 2.39 | not live yet | HQ has its own address, hq.husohost.co.uk, with nothing else on it, so code from a home's hub can't read what HQ saves. Says when it can't read the list of newest files or the update review. The old address clears what HQ saved there and links to the new one |
