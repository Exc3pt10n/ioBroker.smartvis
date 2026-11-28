# Development

Notes for contributors. User documentation: [README.md](README.md) (English) and [docs/de/README.md](docs/de/README.md) (German).

## Setup and checks

```bash
npm install
npm run build              # backend (build/) + frontend (www/)
npm test                   # unit and package tests
npm run test:integration   # adapter in a real js-controller test instance
npm run lint && npm run check
```

## Frontend without ioBroker

```bash
npm run build:www && npm run demo   # demo server with sample devices on :8099
npm run dev:www                     # Vite with hot reload against the demo server (:8099)
SMARTVIS_WEB=http://<iobroker>:8082 npm run dev:www   # Vite against a web instance with a running SmartVis
```

The demo server (`scripts/devServer.ts`) only exists for development: it serves `www/` and talks to the app over
its own WebSocket at `/ws`, with the same hub as the adapter. The adapter itself has no web server.

The demo uses German texts by default; `SMARTVIS_LANG=en npm run demo` shows the English user interface.

The demo brings an example web component (`scripts/demo-components`). Components of real adapters can be tried with
`SMARTVIS_WC="echarts=<path>/iobroker.echarts/admin;openweathermap=<path>/iobroker.openweathermap/admin" npm run demo`
(the admin folder of the unpacked npm package, `io-package.json` next to it).

## Architecture

```
ioBroker objects / states / enums
        │
        ▼
SmartVis adapter (Node.js, TypeScript)
  discovery (type-detector + adapter profiles) → device model ← customizations per end device (overrides.json)
  hub: sessions of the apps, model per end device, batched updates, requests
        │  messages via js-controller: clientSubscribe / instance messages ("im") / sendTo
        ▼
web adapter: serves www/ (uploaded to the file storage as "smartvis") at /smartvis/, socket, login
        │  only detected states, batched updates; writes only to released states
        ▼
Frontend (React + Vite PWA, @iobroker/socket-client)
```

- The adapter sends the device model and the current values of the detected states only; the app never gets
  access to arbitrary states.
- The app connects through the socket of web (`../_socket/info.js`, `../lib/js/socket.io.js`) and subscribes to
  instance messages of `smartvis.N` (`clientSubscribe`, type `smartvis`). js-controller manages these
  subscriptions in the adapter (`uiClientSubscribe`/`uiClientUnsubscribe`): it answers heartbeats of known
  subscriptions itself and ends a subscription when the socket disconnects or the heartbeat is missing. The answer to a
  new subscription carries the whole welcome (model and values), pushes go out with `sendToUI`.
- Requests of the app (`set`, `edit`, `client`, `history`, `diagnose`) are `sendTo` commands to the instance; the
  user of the web connection (`obj.user`, web ≥ 9.1.13 with js-controller ≥ 7.2.5) is used for writes, so the ACL
  of ioBroker applies.
- Login, HTTPS and the rights to use the socket are those of the web instance. The user needs the `sendto` permission.
- Camera pictures are loaded from the file storage through web (`/smartvis.0/snapshots/…`, `/eufy-next.0/…`).
- Web components of other adapters (`@iobroker/web-components`, only if allowed in the instance): the adapter lists
  the manifests from `common.webComponents` (`src/lib/webComponents.ts`), web serves the admin folders of those
  adapters under `/adapter/<name>/` and the shared React module under `/lib/esm/`. The elements get the socket of web
  (`componentSocket()` in `src-www/src/webComponents.ts`) and act with the rights of the logged-in web user; SmartVis
  does not check their requests. On the demo server `DemoSocket` (`src-www/src/connection.ts`) stands in for it.
- Customizations made in edit mode are stored per end device in the ioBroker file storage (`smartvis.0/overrides.json`).

## Project structure

```
src/              adapter (TypeScript)
  main.ts           life cycle, subscriptions, writes
  lib/discovery     device and room detection (pure function, tested)
  lib/rooms         room name heuristics
  lib/profiles      adapter profiles for systems without standard roles (PV, wallbox, weather, climate, scenes …)
  lib/normalize     corrections for device adapters (Shelly, Tasmota, Tuya, FRITZ!DECT, Zigbee, deCONZ …)
  lib/overrides     customizations from edit mode; lib/clientOverrides: per end device
  lib/history       history from sql/history/influxdb
  lib/system        state of ioBroker (hosts, instances)
  lib/hub           sessions of the apps, model per end device, batched updates, requests (independent of the transport)
  lib/webClients    connection through the web adapter (subscriptions managed by js-controller, sendTo requests)
  lib/webComponents  manifests of web components of other adapters
  shared/           protocol types, translations and helpers used by backend and frontend
src-www/          frontend (React + Vite), built to www/
admin/            jsonConfig of the instance settings
scripts/demo.ts   demo server without ioBroker
scripts/devServer.ts  HTTP + WebSocket server for the demo (development only)
```

## Translations

- All texts in the code are **English**. German translations are in `src/shared/i18n/de.ts`
  (English text → German text); placeholders like `{n}` are filled in by `t()`.
- Use `t('Text')` for fixed texts and `tn(n, '{n} device', '{n} devices')` for counts, in the adapter as well as in the app.
  Log messages stay English and are not translated.
- The language follows the instance setting (default: ioBroker system language; German or otherwise English) and
  is sent to the app with the model.
- The unit test `i18n` fails if a text passed to `t()`/`tn()` has no German entry.

## Battery types

The table `src/lib/batteryModels.ts` is generated from the device library of
[Battery Notes](https://github.com/andrew-codechimp/HA-Battery-Notes) (MIT):

```bash
npx tsx scripts/battery-models.ts <library.json>
```
