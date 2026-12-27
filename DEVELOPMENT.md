# Development status

Version 0.4.2. "Tested" says what actually ran. Nothing here is a placeholder.

## Done

| Area | How it was tested |
|---|---|
| Folded, unfolded, sideways and dark layouts; panel resizes 20–40% and is remembered | Browser at Fold 7 sizes |
| One-touch Add place, offline, with undo, duplicate merge, photo, voice note | Browser |
| Folder tree: create, rename, delete, nest, reorder, merge, drag and drop, multi-select, hide on map; a place in several folders | Browser; server tests for storage |
| Sort by straight-line or road distance, name, own order; measured from you, the map or a favorite; follows GPS | Browser with simulated GPS |
| Import of coordinates, Google, Apple and OSM links, geo: links, addresses, GPX, KML, GeoJSON, CSV | Unit tests, browser |
| Short links, followed by the server or the phone with every hop checked | Server tests with fake sites |
| Search, nearby hotels, chargers, fuel and more, save all | Browser with fake services |
| Drive me: alternatives, turn-by-turn, rerouting, arrival, voice, driving bar | Unit tests, browser with simulated drive |
| While driving: saved or public places coming up, with live distance; switch to one or add it as a stop | Unit tests, browser with simulated drive and fake services |
| Search in the side panel, also while driving; free photos of places with credit | Browser with fake services; the photo service answered for Thiruvananthapuram |
| Where to search: the map in view, or 25 to 300 km around you | Browser; the real services' answers are printed by CI |
| Google information: nearby places with free chargers, hours, ratings, reviews | Browser with a stand-in service. **Not yet tried with a real key** |
| Only movement is stored; GPS sleeps when parked; battery saver (off, below 20%, on) | Unit tests, browser, emulated phone. **How much battery it saves has not been measured** |
| Trips planned by themselves: tick places, best order, round trip, stops shown while driving | Browser |
| Add place: the pin on the map, or the live location | Browser |
| Accounts people make themselves, approved by the owner; staying signed in | Server and browser tests |
| One touch on Drive me sets off; other ways show when asked for; shortcuts for 17 kinds of place | Browser with stand-in services. |
| Going back the same way along a recorded journey, also without a connection | Unit tests and browser. Turns come from the shape of the recording; one-way roads are not known. **Not yet driven** |
| Recording by itself, on by default in the app | Emulated phone and browser. **The GPS sleep and motion sensor wake-up need a real phone** |
| Route choices (fastest, wider roads, avoid tolls, avoid narrow roads), up to three routes, changing route during a drive | Unit tests, browser with a stand-in service; the real service's answers are printed by CI. Widths are not mapped, so class of road and lanes are used |
| Sharing into GoTo from map apps, messages and browsers; selected text; also during a drive | Unit tests, browser, emulated phone from a cold start |
| Google photos of places, off until turned on | Browser with a fake service. **Not yet tried with a real key** |
| Press and hold to drop a pin; Stop and Resume; side panel minimizes | Browser |
| Trips: order, best order, route, GPX/KML, share | Unit tests, browser |
| Journeys: recording, stops, calendar, date range, replay, visits, statistics | Unit tests, browser with an imported and a simulated drive |
| Sync: offline queue, resume, no duplicates, conflicts archived, second device, deletion | Server tests on PostGIS, two browsers |
| Accounts, password change, account deletion, data kept apart between users | Server tests |
| Backup file and restore in the app; nightly server backup with a real test restore | Browser; Docker Compose run in CI |
| Android: background recording, SQLite, Add place from the notification, geo: links | On an emulated Android 15 phone in CI, through the app's own buttons: a 1,668 m simulated drive recorded with the app in the background came out as 1,667 m |
| Android: native upload, restart after reboot, spoken directions, sharing from other apps | Compiled only. **Not yet run** |

## To check on the real Fold 7

These need the phone, a road and your server. An emulator cannot prove them, so until then treat them as unproven.

1. Recording for an hour with the screen off, and overnight with Samsung's battery saver.
2. Recording after a restart, and after a battery that died mid-journey.
3. Folding and unfolding during navigation.
4. The Add place button in the notification, from the lock screen.
5. Spoken directions over the car's Bluetooth.
6. A Google Maps share (`maps.app.goo.gl`), which depends on Google's current page.
7. Live map services: tests use stand-ins. Google maps with traffic, and server sync, were seen working on the phone on 26 December 2026.

## Not done

- Downloading a whole region for offline use. Map tiles you have looked at are kept; the free providers forbid bulk downloads.
- Offline routing. Would need your own routing server or an on-device engine.
- Live traffic without Google. No free provider offers it. With your Google key it is a map layer, and does not change routes or arrival times.
- Lane guidance and speed limits. Not in the routing data used.
- Direct connection on the home network. The app always goes through goto.thepetals.cc.
- Continuing voice guidance with GoTo in the background. Recording continues; guidance needs the app on screen.
- A dedicated layout for the half-folded (Flex) position.
- A screen for the edits archived in `sync_conflicts`. They are stored, and can be read with SQL.

## Known issues

- A browser records only while its page is open. Android does not have this limit.
- "Cities visited" counts places you stopped, not ones you drove through.
- At 1x, replay runs at a minute of travel per second; real time would take as long as the drive.
- The free OSRM, Overpass and Photon servers are sometimes busy. Settings can point to your own.

## Decisions

**Local first.** Every change is written to the device before it shows on screen. The server is a copy that merges, never something the screen waits for.

**One folder tree instead of categories plus collections.** A place lists the folders it is in, so it can be in many and is stored once. The server keeps this in `collection_pois`.

**Records and points sync differently.** Records (places, trips, stops…) carry a timestamp, and the newest edit wins; the loser goes to `sync_conflicts`. Each user has a revision counter that is locked while it moves, so no device can miss a change. GPS points never change, so they are only ever added, keyed by journey and time. Sending them twice is harmless, which is what makes interrupted uploads safe.

**`sync_records` is the master; the typed tables are derived** from it in the same transaction, for spatial and date queries.

**The Android recorder does not need the app.** `TrackService` writes to the same SQLite file the app reads, and uploads on its own every five minutes. Statistics and stops are worked out later by the shared TypeScript, so there is one version of that logic. The exception is the rule for when a journey starts and ends, which exists in both `JourneySegmenter.java` and `journey.ts` with matching tests.

**Raw points are never edited.** Filtering GPS noise affects distances and stops, not the archive.

**Unknown stays unknown.** No speed from the receiver shows as "––". If the next journey starts somewhere else, the previous stop says "Departure not recorded".

**Times belong to where they happened.** Each journey stores its UTC offset, so a day in Dubai stays that day when read in Kerala.

**No public sign-up.** The server is on the internet; accounts are made on the server only.

## Next steps

1. Create the signing key and add it to GitHub ([docs/ANDROID.md](docs/ANDROID.md)).
2. Install the server and the app, and go through the list above on a real drive.
3. Fix what that shows, then tag v0.1.1.
