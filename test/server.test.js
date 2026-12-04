const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test, afterEach } = require("node:test");
const WebSocket = require("ws");

const { createHermesServer } = require("../src/server");

const instances = [];

afterEach(async () => {
  await Promise.all(instances.splice(0).map(closeInstance));
});

async function closeInstance({ server, wss }) {
  for (const client of wss.clients) {
    client.terminate();
  }
  await new Promise((resolve, reject) => {
    wss.close((error) => (error ? reject(error) : resolve()));
  });
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function startTestServer(options = {}) {
  const instance = createHermesServer(options);
  const { server } = instance;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  instances.push(instance);
  const { port } = server.address();
  return {
    ...instance,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
  };
}

async function postEvent(baseUrl, overrides = {}) {
  const event = {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    run_id: "run-1",
    iteration: 1,
    type: "heartbeat",
    severity: "info",
    stage: "ANALYZE",
    message: "heartbeat",
    data: {},
    ...overrides,
  };

  const response = await fetch(`${baseUrl}/internal/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });

  assert.equal(response.status, 204);
  return event;
}

function openSocket(url) {
  const socket = new WebSocket(`${url}/api/events/stream`);
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

function waitForMessages(socket, count) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${count} WebSocket messages`));
    }, 2500);

    function cleanup() {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      socket.off("error", onError);
    }

    function onError(error) {
      cleanup();
      reject(error);
    }

    function onMessage(raw) {
      messages.push(JSON.parse(raw.toString()));
      if (messages.length === count) {
        cleanup();
        resolve(messages);
      }
    }

    socket.on("message", onMessage);
    socket.on("error", onError);
  });
}

test("POST /internal/events stores events and /api/state derives the latest heartbeat or transition", async () => {
  const { baseUrl } = await startTestServer();

  await postEvent(baseUrl, {
    ts: "2026-08-08T01:00:00.000Z",
    iteration: 2,
    type: "fsm.transition",
    stage: "PLAN",
    message: "planning",
  });
  await postEvent(baseUrl, {
    ts: "2026-08-08T01:01:00.000Z",
    iteration: 3,
    type: "heartbeat",
    stage: "IMPLEMENT",
    message: "still implementing",
  });
  await postEvent(baseUrl, {
    ts: "2026-08-08T01:02:00.000Z",
    iteration: 3,
    type: "agent.tool.started",
    stage: "IMPLEMENT",
    message: "tool started",
  });

  const response = await fetch(`${baseUrl}/api/state`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    iteration: 3,
    stage: "IMPLEMENT",
    type: "heartbeat",
    severity: "info",
    message: "still implementing",
    ts: "2026-08-08T01:01:00.000Z",
    run_id: "run-1",
  });
});

test("GET /api/events/stream replays only the newest 500 events from a 1000 event ring buffer", async () => {
  const { baseUrl, wsUrl } = await startTestServer();

  for (let index = 1; index <= 1005; index += 1) {
    await postEvent(baseUrl, {
      id: `event-${index}`,
      ts: new Date(2026, 0, 1, 0, 0, index).toISOString(),
      iteration: index,
      message: `event ${index}`,
    });
  }

  const socket = new WebSocket(`${wsUrl}/api/events/stream`);
  const replayed = await waitForMessages(socket, 500);
  socket.close();

  assert.equal(replayed[0].id, "event-506");
  assert.equal(replayed.at(-1).id, "event-1005");
});

test("GET /api/events/stream sends live events after the replay", async () => {
  const { baseUrl, wsUrl } = await startTestServer();
  const socket = await openSocket(wsUrl);
  const messages = waitForMessages(socket, 1);

  const event = await postEvent(baseUrl, {
    id: "live-event",
    iteration: 7,
    stage: "TEST",
    message: "tests started",
  });

  assert.deepEqual(await messages, [event]);
  socket.close();
});

test("GET /api/versions returns an empty array for a missing manifest and serves an existing manifest", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "hermes-ui-"));
  const missingManifest = path.join(tempDir, "missing.json");
  const first = await startTestServer({ manifestPath: missingManifest });

  let response = await fetch(`${first.baseUrl}/api/versions`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);

  await closeInstance(first);
  instances.splice(
    instances.findIndex((instance) => instance.server === first.server),
    1,
  );

  const manifestPath = path.join(tempDir, "manifest.json");
  const manifest = [
    {
      tag: "v2026.08.08-1",
      timestamp: "2026-08-08T02:00:00.000Z",
      summary: "Checkpoint promoted after adversarial review.",
      url: "https://preview.example.test",
    },
  ];
  await fs.writeFile(manifestPath, JSON.stringify(manifest), "utf8");

  const second = await startTestServer({ manifestPath });
  response = await fetch(`${second.baseUrl}/api/versions`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), manifest);
});

test("GET / serves the local static console without CDN dependencies", async () => {
  const { baseUrl } = await startTestServer();

  const response = await fetch(`${baseUrl}/`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Hermes/);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.match(html, /app\.js/);
  assert.match(html, /styles\.css/);
});
