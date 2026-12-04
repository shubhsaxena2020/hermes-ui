# Hermes UI

Small live observability service for the Hermes coordinator. It receives coordinator events at `POST /internal/events`, keeps the newest 1000 events in memory, replays the newest 500 events to WebSocket clients, and serves a dark terminal-style status page.

## Run Locally

```bash
npm install
npm test
npm start
```

The service listens on `http://localhost:8080` by default.

## Deploy On The VPS

This repo is intended to live at `/opt/apps/hermes-ui/` on the Ubuntu box, following the existing service convention.

```bash
cd /opt/apps/hermes-ui
docker compose up -d --build
```

The compose file attaches the `hermes-ui` container to the existing external Docker network named `proxy`, so Caddy and the coordinator can reach it by Docker DNS name.

## Required Coordinator Follow-Up

The coordinator currently posts events to `http://localhost:8080/internal/events`, which resolves inside the coordinator container itself and will not reach this service.

Make this exact one-line default endpoint change in the coordinator project at `C:\Users\shubh\hermes-coordinator\src\events.js`:

```diff
- endpoint = "http://localhost:8080/internal/events"
+ endpoint = "http://hermes-ui:8080/internal/events"
```

Do not change the event payload shape. The UI expects the existing event JSON object:

```json
{
  "id": "uuid",
  "ts": "ISO-8601 timestamp",
  "run_id": "uuid",
  "iteration": 2,
  "type": "run.started | fsm.transition | heartbeat | agent.tool.started | agent.tool.finished | evaluation.scored | error",
  "severity": "info | warning | error",
  "stage": "BOOTSTRAP | INSPECT | ANALYZE | RESEARCH | PRIORITIZE | PLAN | REVIEW_PLAN | IMPLEMENT | TEST | REVIEW_CODE | ADVERSARIAL_REVIEW | FIX_CRITICAL | COMPARE_CHECKPOINT | UPDATE_STATE | PAUSED | STOPPED",
  "message": "short human-readable string",
  "data": {}
}
```

## Caddy Integration

Append the site block in `caddy/hermes.shubhbuilds.com.Caddyfile` to the existing Caddy config on the VPS. The exact Caddy config path is intentionally not assumed here; merge it wherever the current `shubhbuilds.com` site blocks are managed.

Generate a real password hash before enabling the site:

```bash
caddy hash-password --plaintext 'replace-with-a-real-password'
```

Replace the placeholder hash in the snippet:

```caddyfile
basic_auth {
	hermes_user <hash-from-caddy-hash-password>
}
```

Then reload Caddy:

```bash
caddy reload
```

Caddy's `reverse_proxy hermes-ui:8080` supports WebSocket upgrades natively; no custom `Connection` or `Upgrade` header overrides are needed.

## HTTP API

- `POST /internal/events`: accepts one event object, stores it in the in-memory ring buffer, broadcasts it to connected WebSocket clients, and returns `204`.
- `GET /api/events/stream`: WebSocket endpoint. On connect, replays the newest 500 buffered events, then streams new events live.
- `GET /api/state`: returns a derived summary from the most recent `fsm.transition` or `heartbeat` event.
- `GET /api/versions`: reads `VERSIONS_MANIFEST_PATH`, defaulting to `/data/previews/manifest.json`. Returns `[]` if the manifest does not exist yet.
