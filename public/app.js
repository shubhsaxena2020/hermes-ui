(function () {
  const feed = document.getElementById("feed");
  const newEventsButton = document.getElementById("newEvents");
  const iterationEl = document.getElementById("iteration");
  const stageEl = document.getElementById("stage");
  const streamStateEl = document.getElementById("streamState");
  const versionsEl = document.getElementById("versions");
  const refreshVersionsButton = document.getElementById("refreshVersions");
  const tabs = document.querySelectorAll(".tab");

  let unreadCount = 0;
  let socket;
  let reconnectTimer;

  function isNearBottom() {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 28;
  }

  function formatTime(ts) {
    if (!ts) return "--";
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return ts;
    return date.toISOString().replace("T", " ").replace("Z", "");
  }

  function setStatus(event) {
    iterationEl.textContent = event.iteration ?? "--";
    stageEl.textContent = event.stage || "BOOTSTRAP";
  }

  function renderEvent(event) {
    const pinned = isNearBottom();
    const line = document.createElement("div");
    const severity = ["info", "warning", "error"].includes(event.severity) ? event.severity : "info";
    line.className = `event-line ${severity}`;

    const time = document.createElement("span");
    time.className = "event-time";
    time.textContent = formatTime(event.ts);

    const stage = document.createElement("span");
    stage.className = "event-stage";
    stage.textContent = event.stage || "--";

    const message = document.createElement("span");
    message.className = "event-message";
    message.textContent = event.message || event.type || "event";

    line.append(time, stage, message);
    feed.append(line);

    while (feed.children.length > 1000) {
      feed.firstElementChild.remove();
    }

    if (event.type === "fsm.transition" || event.type === "heartbeat") {
      setStatus(event);
    }

    if (pinned) {
      feed.scrollTop = feed.scrollHeight;
      unreadCount = 0;
      newEventsButton.hidden = true;
    } else {
      unreadCount += 1;
      newEventsButton.textContent = `${unreadCount} new event${unreadCount === 1 ? "" : "s"}`;
      newEventsButton.hidden = false;
    }
  }

  async function loadState() {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (!response.ok) return;
    setStatus(await response.json());
  }

  function connectStream() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${window.location.host}/api/events/stream`);
    streamStateEl.textContent = "connecting";

    socket.addEventListener("open", () => {
      streamStateEl.textContent = "live";
    });

    socket.addEventListener("message", (message) => {
      try {
        renderEvent(JSON.parse(message.data));
      } catch (_error) {
        renderEvent({
          ts: new Date().toISOString(),
          severity: "warning",
          stage: "STREAM",
          message: "received malformed event payload",
        });
      }
    });

    socket.addEventListener("close", () => {
      streamStateEl.textContent = "reconnecting";
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connectStream, 1500);
    });

    socket.addEventListener("error", () => {
      streamStateEl.textContent = "error";
      socket.close();
    });
  }

  async function loadVersions() {
    versionsEl.innerHTML = "";
    try {
      const response = await fetch("/api/versions", { cache: "no-store" });
      const versions = response.ok ? await response.json() : [];

      if (!versions.length) {
        versionsEl.innerHTML = '<div class="empty-state">no shipped versions yet</div>';
        return;
      }

      for (const version of versions) {
        const card = document.createElement("article");
        card.className = "version-card";

        const tag = document.createElement("h3");
        tag.className = "version-tag";
        tag.textContent = version.tag || version.version || "untagged";

        const time = document.createElement("p");
        time.className = "version-time";
        time.textContent = formatTime(version.timestamp || version.ts);

        const summary = document.createElement("p");
        summary.className = "version-summary";
        summary.textContent = version.summary || "No summary recorded.";

        card.append(tag, time, summary);

        if (version.url) {
          const link = document.createElement("a");
          link.href = version.url;
          link.textContent = "open version";
          link.rel = "noreferrer";
          card.append(link);
        }

        versionsEl.append(card);
      }
    } catch (_error) {
      versionsEl.innerHTML = '<div class="empty-state">could not load versions</div>';
    }
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((item) => item.classList.toggle("is-active", item === tab));
      document.querySelectorAll(".panel").forEach((panel) => {
        panel.classList.toggle("is-active", panel.id === tab.dataset.panel);
      });
    });
  });

  feed.addEventListener("scroll", () => {
    if (isNearBottom()) {
      unreadCount = 0;
      newEventsButton.hidden = true;
    }
  });

  newEventsButton.addEventListener("click", () => {
    feed.scrollTop = feed.scrollHeight;
    unreadCount = 0;
    newEventsButton.hidden = true;
  });

  refreshVersionsButton.addEventListener("click", loadVersions);

  loadState().catch(() => {});
  loadVersions();
  connectStream();
})();
