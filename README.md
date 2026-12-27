# GoTo

Save places with one touch, plan trips, navigate, and keep a lifetime record of where you have travelled, on your own server.

- **Android app** with background journey recording, built for the Galaxy Z Fold 7 (cover and main screen)
- **Web app**, installable as a PWA
- **Server** for Ubuntu: Docker Compose, PostgreSQL + PostGIS, nightly backups that are tested by restoring them

Everything works without a connection. Changes are saved on the device first and uploaded when they can be.

## Get it running

| I want to | Read |
|---|---|
| Install the server at goto.thepetals.cc | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Get the APK, set up the permanent signing key, publish a release | [docs/ANDROID.md](docs/ANDROID.md) |
| See what is done, what is not, and why things are built this way | [DEVELOPMENT.md](DEVELOPMENT.md) |

## Develop

Needs Node 22 or later.

```sh
npm ci
npm test                 # shared logic, server on in-process PostGIS, both storage adapters
npm run typecheck
npm run dev              # web app on http://localhost:5173
npm run build && npx -w @goto/web playwright install chromium && npm run test:e2e
```

`npm run dev` talks to a server on port 4055. Start one with `docker compose up -d`, or `DATABASE_URL=postgres://… npm run dev:server`. The web app also runs with no server at all.

```
packages/shared   Pure logic: link parsing, GPS maths, journeys and stops, navigation, import/export, sync rules
apps/server       Fastify API, SQL migrations
apps/web          React + MapLibre app; android/ holds the Capacitor project and the native recorder
deploy            Install, backup and restore scripts
```

## Services it talks to

None needs a key. All can be replaced in Settings, including with your own servers.

| For | Default | Sent to it |
|---|---|---|
| Map | OpenFreeMap; OpenStreetMap, EOX Sentinel-2, OpenTopoMap | The area you look at |
| Search | Photon (komoot) | Your search text and the map centre, rounded to about 1 km |
| Addresses | Nominatim | Position of each stop and new place. Can be turned off for stops |
| Nearby places | Overpass API | The area you search |
| Photos of places | Wikimedia Commons | Name and position of a place, when you open its photos or a search result |
| Routes and kinds of road | Valhalla by FOSSGIS, OSRM when it does not answer; or GraphHopper | Start and destination |
| Google information and photos of places | Off. Needs Places API (New) on your key | Name and position of the place you open |
| Google maps and traffic | Off. Needs your own Map Tiles API key | The area you look at |

These are shared public services for light personal use. There is no analytics or tracking of any kind, and recorded routes go only to your own server.

Map data © OpenStreetMap contributors.
