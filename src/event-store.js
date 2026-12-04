class EventStore {
  constructor(limit = 1000) {
    this.limit = limit;
    this.events = [];
  }

  add(event) {
    this.events.push(event);
    if (this.events.length > this.limit) {
      this.events.splice(0, this.events.length - this.limit);
    }
  }

  latest(count) {
    return this.events.slice(Math.max(0, this.events.length - count));
  }

  latestStateEvent() {
    let latest = null;
    let latestTime = Number.NEGATIVE_INFINITY;

    for (const event of this.events) {
      if (event.type !== "fsm.transition" && event.type !== "heartbeat") {
        continue;
      }

      const parsed = Date.parse(event.ts);
      const time = Number.isNaN(parsed) ? latestTime + 1 : parsed;
      if (!latest || time >= latestTime) {
        latest = event;
        latestTime = time;
      }
    }

    return latest;
  }
}

module.exports = { EventStore };
