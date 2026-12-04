const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const { WebSocketServer, WebSocket } = require("ws");
const { EventStore } = require("./event-store");

const DEFAULT_PORT = Number.parseInt(process.env.PORT || "8080", 10);
const DEFAULT_MANIFEST_PATH = process.env.VERSIONS_MANIFEST_PATH || "/data/previews/manifest.json";
const PUBLIC_DIR = path.join(__dirname, "..", "public");

function createHermesServer(options = {}) {
  const app = express();
  const server = http.createServer(app);
  const store = new EventStore(options.eventLimit || 1000);
  const clients = new Set();
  const manifestPath = options.manifestPath || DEFAULT_MANIFEST_PATH;
  const wss = new WebSocketServer({ noServer: true });

  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.post("/internal/events", (req, res) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      res.status(400).json({ error: "Expected one JSON event object." });
      return;
    }

    const event = req.body;
    store.add(event);
    res.status(204).end();

    setImmediate(() => {
      const payload = JSON.stringify(event);
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload, () => {});
        }
      }
    });
  });

  app.get("/api/state", (_req, res) => {
    const event = store.latestStateEvent();
    if (!event) {
      res.json({
        iteration: null,
        stage: "BOOTSTRAP",
        type: null,
        severity: "info",
        message: "waiting for events",
        ts: null,
        run_id: null,
      });
      return;
    }

    res.json({
      iteration: event.iteration ?? null,
      stage: event.stage ?? null,
      type: event.type ?? null,
      severity: event.severity ?? "info",
      message: event.message ?? "",
      ts: event.ts ?? null,
      run_id: event.run_id ?? null,
    });
  });

  app.get("/api/versions", async (_req, res, next) => {
    try {
      const raw = await fs.readFile(manifestPath, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        res.json(parsed);
        return;
      }
      if (parsed && Array.isArray(parsed.versions)) {
        res.json(parsed.versions);
        return;
      }
      res.json([]);
    } catch (error) {
      if (error.code === "ENOENT") {
        res.json([]);
        return;
      }
      next(error);
    }
  });

  app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: "Invalid JSON body." });
      return;
    }
    console.error(error);
    res.status(500).json({ error: "Internal server error." });
  });

  server.on("upgrade", (request, socket, head) => {
    const requestUrl = new URL(request.url, "http://localhost");
    if (requestUrl.pathname !== "/api/events/stream") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", (ws) => {
    clients.add(ws);

    for (const event of store.latest(500)) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event), () => {});
      }
    }

    ws.on("close", () => clients.delete(ws));
    ws.on("error", () => clients.delete(ws));
  });

  return { app, server, store, wss };
}

if (require.main === module) {
  const { server } = createHermesServer();
  server.listen(DEFAULT_PORT, "0.0.0.0", () => {
    console.log(`hermes-ui listening on ${DEFAULT_PORT}`);
  });
}

module.exports = { createHermesServer };
