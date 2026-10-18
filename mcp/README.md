# openGym MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) bridge that lets an external LLM
application (Claude Desktop, Cursor, Cline, Continue, etc.) read your openGym profile —
routines, workouts, body-weight log, estimated 1RMs, and muscle balance — directly from your
self-hosted instance's database.

It is read-only, runs locally as a stdio process spawned by the LLM client, adds no new
container, and needs no token from the api. It reads one profile's synced document and that
profile's name from the PostgreSQL database the openGym api writes to, in read-only
transactions; give it a role that can read only those two tables (below) and it can see nothing
else — no passkeys, no VAPID keys, no other profile, and the session secret is not in the
database at all.

The numbers it answers with are computed by the **same pure functions the React UI uses**
(`frontend/src/lib/*.js`) — `estimate1RM`, `loadOfWorkouts`, `effectiveRoutine`, etc. — so a
"what's my bench 1RM?" answer matches the Stats screen exactly.

> Phase 1 of a multi-phase plan. Read-only today; long-lived token auth + write tools are
> planned but not shipped yet. See **Roadmap** below.

## Quick start

### 1. Install

```bash
cd mcp
npm install
```

### 2. Point it at your database

`OPENGYM_DATABASE_URL` is the instance's PostgreSQL. The bundled compose file keeps the
database off the network; to reach it from the machine the LLM client runs on, publish its port
on localhost with a `docker-compose.override.yml` next to `docker-compose.yml`:

```yaml
services:
  db:
    ports: ["127.0.0.1:5432:5432"]
```

Then make a role that can read the two tables it needs and nothing else (once, with
`docker compose exec db psql -U opengym opengym`):

```sql
CREATE ROLE opengym_mcp LOGIN PASSWORD 'choose-one';
GRANT CONNECT ON DATABASE opengym TO opengym_mcp;
GRANT USAGE ON SCHEMA public TO opengym_mcp;
GRANT SELECT ON users, athlete_state TO opengym_mcp;
```

The server opens every transaction read-only whatever role you give it, but a role that cannot
write is the boundary that holds even if this code is wrong.

Pick the profile to answer for with `OPENGYM_UID` — the id is in the admin console's user page,
or `SELECT id, doc->>'name' FROM users;`:

```bash
# single-user instance (the common self-hosted case) — auto-detected:
OPENGYM_DATABASE_URL=postgres://opengym_mcp:choose-one@127.0.0.1:5432/opengym node src/index.js

# multi-user instance, or just to be explicit:
OPENGYM_UID=<your-uid> OPENGYM_DATABASE_URL=postgres://opengym_mcp:choose-one@127.0.0.1:5432/opengym node src/index.js
```

**Upgrading from the file layout:** `OPENGYM_DATA` is no longer read. An instance that moved to
PostgreSQL (docs/SELF_HOSTING.md, "Upgrading from the file layout") keeps its data there, and
the MCP server answers every call with an error naming `OPENGYM_DATABASE_URL` until it is set.

### 3. Register with your LLM client

Add the server to your LLM client's MCP config. For Claude Desktop, edit
`claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`):

```jsonc
{
  "mcpServers": {
    "opengym": {
      "command": "node",
      "args": ["/absolute/path/to/openGym/mcp/src/index.js"],
      "env": {
        "OPENGYM_DATABASE_URL": "postgres://opengym_mcp:choose-one@127.0.0.1:5432/opengym",
        "OPENGYM_UID": "<your-uid>"   // optional — auto-detected if you have one profile
      }
    }
  }
}
```

For Cursor and other MCP-compatible clients, see the client's MCP docs — the same `command` +
`args` + `env` shape is what every stdio MCP server expects.

Restart the client; you should see the openGym tools appear with "serving profile \<name\>" on
the server's stderr.

## Tools

Nine read-only tools in v1:

| Tool | What it answers |
|---|---|
| `list_routines` | What routines are saved in my profile? (names + exercise counts) |
| `get_routine` | What does the Push Day routine prescribe? (sets/reps/weight and rest per exercise) |
| `preview_session` | What will the app actually put on screen when I start this routine — after the progression policy and my history have overridden the plan? |
| `get_week_plan` | What's planned when: the next seven days with their routines and how each was decided (coach week, a pinned session, an override, the weekday plan), the current coach week when one is running, and the weekday table. |
| `list_workouts` | Recent sessions — newest first, with dates, sets done/planned, volume, duration, PRs. |
| `get_workout` | Full set-by-set breakdown of one session, by `workout_id` or by date. On a day with two sessions the date alone returns both ids to pick from rather than guessing at one. |
| `get_bodyweight` | Weigh-ins with the latest weight, the goal line, and deltas vs goal. |
| `estimate_1rm` | All-time best 1RM for an exercise + the trend, or a PR table across all exercises. |
| `muscle_balance` | Which muscles I've trained this week/month/all-time, ranked + which I've neglected. |

`get_routine` and `preview_session` answer two different questions, and confusing them is the
easiest way for a coach to give wrong advice. `get_routine` reports what the routine *stores*.
`preview_session` reports what the athlete will actually *see*: a routine holding "squat 3×8 @
60 kg" opens at 75 kg if the policy progressed or deloaded from that routine's last logged
session. The routine's own weight is the last fallback the session builder consults, not the
first; its reps hold unless a policy that moves reps moved them, or the profile starts planned
sessions from the last session (`starts_from`). Ask `preview_session` before naming a weight.

Each tool returns JSON the LLM can format as it likes; structured fields (sets, dates, levels)
are pre-formatted into human-readable labels in `src/labels.js` so the LLM doesn't need to
re-interpret them.

## How it reuses the training logic

The MCP server imports the training helpers under `frontend/src/lib/` directly as Node ESM
and calls the same functions the React UI does (`history.js`, `onerm.js`, `muscles.js`,
`exercises.js`). The numbers it returns match what the Stats screen shows, because they are
the same code.

The one lib file that wasn't Node-safe was `i18n.js` (Vite's `import.meta.glob` at module
top level) — split into `i18n-core.js` (pure, Node-safe) + `i18n.js` (Vite/React bits,
re-exports from core). `exercises.js` got a one-line `import.meta.env || {}` guard. No new
dependencies landed in `frontend/`, no public exports changed.

## Design constraints honoured

- **One runtime dependency beyond the MCP SDK and zod:** `pg`, the PostgreSQL client the api
  uses too. No HTTP framework.
- **No new container.** stdio transport is spawned by the LLM client; nothing to add to
  `docker-compose.yml` beyond publishing the database port on localhost.
- **No new auth.** The database role is the boundary: give it SELECT on `users` and
  `athlete_state` only. Every transaction is read-only on top of that. No passkey material,
  VAPID keys, or session secrets ever cross it.
- **No telemetry.** Its one connection is to your database; it exits when the LLM client
  disconnects. Each tool call reads the profile's revision first and the document only when it
  moved, so a session the app just synced is in the next answer.

## Tests

```bash
cd mcp && npm test
# the state tests need a PostgreSQL to create a database in (skipped without; see api/test/README.md):
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm test
```

58 cases seeding state from `frontend/src/lib/demoSeed.js` (the same deterministic fixture
the public demo runs on). Pins JSON shape and the user-facing edge cases: rest-day override,
missing routine, zero-workout history, no synced state, superset links, three 1RM formulas.
"Today" is pinned via `vi.useFakeTimers({ now: ..., toFake: ['Date'] })` so date-dependent
tools see consistent values regardless of when the suite runs. The pure lib functions have
their own 92 tests in `frontend/src/lib/*.test.js`.

## Roadmap

- **Done (Phase 1):** read-only stdio, 8 tools, direct `./data` access — now direct database
  access, read-only.
- **Done (Phase 1.5):** `preview_session` — the policy's next prescription, the opening set
  rows it produces, and which of plan / confirmed weight / history each number came from.
- **Phase 2:** read+write over stdio. Requires a long-lived token auth path minted from the
  admin console and writes through the api's own transaction on the profile's document
  (`PUT /api/data`'s), never straight into `athlete_state`. Tools: `log_workout`, `add_bodyweight`, `edit_routine`,
  `assign_weekday`, `override_day`.
- **Phase 3:** Streamable HTTP transport, opt-in 4th container in `docker-compose.yml`. Same
  tool implementations, second transport — the MCP SDK supports both behind one tool registration.

## License

AGPL-3.0-or-later, same as openGym.
