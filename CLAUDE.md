# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

openGym is a self-hosted gym & body-weight tracker PWA. Two containers (`api` + `web`), a
PostgreSQL 17 (`db`) and a small `./data` folder (session secret, uploads) the user owns — no
third-party account, no telemetry. Passkey (WebAuthn) login,
installable as a home-screen app, optional Capacitor shells for standalone Android/iOS builds.
License: AGPL-3.0-or-later.

## Project layout

```
frontend/  React 19 + Vite app (src/views, src/components, src/store, src/lib). Builds to static files.
           android/ + ios/ are the Capacitor shells for the standalone mobile app (docs/MOBILE.md).
api/       backend (Node, no framework): server.js assembles modules/ (one per area); db/ is the
           PostgreSQL layer; deps: @simplewebauthn/server, web-push, undici, pg.
           coach/ is the optional AI coach; openapi.yaml documents every route.
web/       multi-stage Dockerfile (builds frontend → nginx) + nginx.conf.template (serves app, proxies /api).
mcp/       optional MCP server — read-only stdio bridge exposing a user's workouts/1RM/muscle
           balance to LLM clients (Claude Desktop, Cursor…). Not part of the Docker build; only
           runs when an LLM client spawns it.
media/     exercise img/gif, gitignored, fetched at runtime by the `media` compose service.
website/   static project site (plain HTML/CSS/JS), deployed separately.
kubernetes/ example manifests (docs/SELF_HOSTING_KUBERNETES.md).
docs/      guides indexed in docs/README.md (FAQ, SELF_HOSTING*, MOBILE, AI_COACH, DATA_IMPORTS, API);
           docs/dev/ holds feature design notes (SET_TYPES: drop sets/rest-pause, LIST_VIEW, COMBINE_ROUTINES).
```

## Commands

```bash
# Local stack (api + web + media, prebuilt or built from source)
cp .env.example .env
docker compose up -d --build

# Frontend dev server (hot reload), proxies /api to :3000
cd frontend && npm install && npm run dev

# Frontend tests (training logic: progression, 1RM, session read-back)
cd frontend && npm test            # vitest run
cd frontend && npm run test:watch
npx vitest run src/lib/progression.test.js   # single file
npx vitest run -t "some test name"           # single test by name

# API and MCP server tests. The ones that store data need a PostgreSQL to create databases in
# (api/test/README.md); without TEST_DATABASE_URL they are skipped, with CI=true they fail.
docker run -d --name opengym-pg-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:17-alpine
cd api && TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm test
cd mcp && TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm test

# Production build
cd frontend && npm run build
cd frontend && npm run build:mobile   # + cap sync, points media at the CDN dataset
```

There is no linter/formatter configured (no ESLint/Prettier config in the repo) and no
TypeScript — match the existing style by hand.

GitHub (`github.com/DuarteSantos8/openGym`) is the home of the project; `.github/workflows/mirror.yml`
pushes `main` and `v*` tags to the GitLab mirror. Pull requests are gated by
`.github/workflows/test.yml` on Node 22 — the same version as `web/Dockerfile` / `api/Dockerfile`
(`node:22-alpine`): the frontend, api and MCP suites, the locale checks, and building and booting
both api image targets. GitLab CI on the mirror (`.gitlab-ci.yml`) builds the release artifacts:
the signed Android APK, the multi-arch images and the SBOMs. Never push or merge on GitLab
directly; the mirror is fast-forward only.

## Architecture

### Frontend (`frontend/src`)

- **`store/useStore.js`** — single Zustand store holding the entire client-side app state (`S`),
  persisted to `localStorage` (`gym_state_v1`) and debounce-pushed to the server when signed in
  (`pushState`, see `lib/api.js`). On the Capacitor mobile build it's also mirrored to a file via
  `lib/mobile.js` (`nativeSave`), since WebView storage can be evicted. `store/useUI.js` holds
  ephemeral UI state (modals, active sheet, etc.) separately from persisted data.
- **`lib/`** — pure, framework-free helpers, each paired with a same-directory `*.test.js`. This
  is where the domain logic lives, most importantly:
  - `progression.js` — the progression-rule engine (linear, Greyskull LP, double progression,
    time-based). Rules implement a shared policy interface; adding a new one plugs in here.
  - `onerm.js` — estimated 1RM from logged sets.
  - `finish-workout.js` — reduces a completed session back into state (weights advance, PRs, etc).
  - `recovery.js` / `recovery-view.js` — fatigue/muscle-recovery model.
  - `workout-model.js`, `supersetFlow.js` — in-session workout state machine, incl. supersets.
  - `exercises.js` / `exercises-data.js` — the exercise library (1,324 built-ins + user-defined).
  - `api.js` — the only place that talks to the backend (`fetch` wrapper, session cookie flows).
  - CONTRIBUTING.md is explicit: **anything that decides what you lift next, or reads a logged
    session back, is a pure helper here with a unit test beside it** — not verifiable by
    clicking, and the progression engine has already had two bugs that only a test caught.
- **`views/`** — one file per screen (Home, Workout, Plan, Library, Stats, History, Settings,
  Admin, Login, RoutineEdit), routed by `react-router-dom` from `App.jsx`.
- **`components/`** — shared UI (charts, modals, timers); `instr/` holds per-language exercise
  instruction text; `locales/` is the i18n string catalogue (`lib/i18n.js` / `i18n-core.js`).
- Mobile: `@capacitor/*` wraps the same web build into native shells under `frontend/android` and
  `frontend/ios` (see `docs/MOBILE.md`); `mobile.js` in `lib/` gates native-only behavior (file
  persistence, local notifications, wake lock) behind a `MOBILE` flag.

### API (`api/`)

No framework, plain `node:http`. `server.js` only assembles the server: each area is a module
under `modules/` (`auth`, `passwords`, `passkeys`, `sync`, `push`, `presence`, `audit`, `admin`,
`equipment`, `media`, `coach`, `system`) exporting `create() → { routes, start? }`. Routes are
keys `'METHOD /path'` (e.g. `'GET /api/health'`) matched against `req.method + ' ' +
url.pathname` in `dispatch.js`; two modules declaring one key stops the server from starting.
Shared pieces sit beside `server.js`: `config.js` (env), `storage.js` (the data interface),
`session.js`, `http.js`, `throttle.js`, `ceremonies.js`, `accounts.js`, `ip.js`.

Data lives in PostgreSQL (`db/`): `pool.js` (DATABASE_URL, PG 17+, wait, health), `migrate.js` +
`migrations/NNN-*.sql` (versioned, checksummed; never edit an applied one, add a new one),
`writer-lock.js` (one server per database), `accounts.js` (users, credentials, push subs,
invites, device links held in memory as the `db` object; mutate it, then `await saveDb()`, which
writes the rows that changed in one transaction and rolls memory back if it fails), `state.js`
(each profile's synced document in `athlete_state`, written only through `stateTx`), and
`legacy-import.js` / `legacy-export.js` (the one-time import of the old `db.json` +
`state-<uid>.json` files, and the export back to them). Account rows are the old JSON records
verbatim in a `doc jsonb` column with keys as generated columns. `DATA_DIR` keeps only `secret`
(signs session cookies, never in the database) and `uploads/`. Auth is WebAuthn passkeys
(`@simplewebauthn/server`) plus that signed cookie. Optional pieces gated by env vars:
`ADMIN_UIDS`, `INVITE_ONLY`, `ALLOW_GUEST`, the activity log (`audit_events`), Web Push (VAPID
keys made once into `instance_keys`). The `GET/PUT /api/data` contract (`_rev`, `_wid`, 409 with
the current document) is what the PWA and the phone depend on: keep it byte-for-byte.

### MCP server (`mcp/src`)

Read-only stdio MCP bridge (`@modelcontextprotocol/sdk`) that lets an LLM client read a single
user's routines/workouts/body-weight/1RM/muscle-balance directly from the API's PostgreSQL
(`OPENGYM_DATABASE_URL`, read-only transactions) — no API call, no extra container. `state.js` loads/derives the data, `tools.js`
defines the exposed MCP tools (zod-validated schemas), `labels.js` maps internal keys to
human-readable labels, `index.js` wires it together. See `mcp/README.md` for the client-config
side (Claude Desktop / Cursor).

### Passkeys and self-hosting constraints

WebAuthn passkeys are bound to an exact hostname (`RP_ID`) and require HTTPS (localhost excepted)
— this shapes a lot of the API and Settings code (`RP_ID`/`ORIGIN` env vars, guest-mode fallback
when neither is available). Read `docs/SELF_HOSTING.md` before touching auth, session, or
notification code; it documents the exact env-var contract (`RP_ID`, `ORIGIN`, `PORT`,
`WEB_PORT`, `NGINX_PORT`, `BACKEND`, `SESSION_DAYS`, `ADMIN_UIDS`, `INVITE_ONLY`, `ALLOW_GUEST`,
`AUDIT_*`, `VAPID_SUBJECT`, `DATABASE_URL`, `POSTGRES_PASSWORD`, `LEGACY_IMPORT`) that real
deployments depend on.

### Docker / deploy

`docker-compose.yml` has three services: `db` (postgres:17-alpine, files in `./postgres`,
`POSTGRES_PASSWORD` from `.env`), `api` (waits for `db`, `DATABASE_URL` built from that password)
and `web` (multi-stage build of `frontend/` served by nginx, which also proxies `/api` → `api`
and serves the exercise media baked into the image — single origin, required for passkeys).
Helm (`helm/`), `kubernetes/` and `contrib/nix/` each run the same PostgreSQL beside the API.
`web/nginx.conf.template` is rendered from env vars at container start (`NGINX_PORT`, `BACKEND`,
`PORT`), so host/port remapping works against prebuilt images without a rebuild.

## Guidelines from CONTRIBUTING.md worth knowing before changing code

- **Dependency-light is a hard constraint, not a preference.** Frontend: React + Router + Zustand
  and nothing else. `api/`: four dependencies (`pg` was the deliberate addition for PostgreSQL).
  New dependencies are a hard sell either side.
- Don't commit `media/` or `data/` (gitignored).
- Training-logic changes (progression, 1RM, session read-back) need a unit test in `src/lib`
  beside the code, not just manual clicking-through.
