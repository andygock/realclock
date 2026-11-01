const assert = require("node:assert/strict");
const test = require("node:test");
const { createRuntime, flush } = require("../test-support/runtime");

const startClock = (fetch) => {
  const runtime = createRuntime();
  runtime.context.fetch = (...args) => fetch(runtime, ...args);
  runtime.load("clock.js");
  return runtime;
};

const response = (runtime, offset = 0) => ({
  ok: true,
  json: async () => ({ datetime: new Date(runtime.context.Date.now() + offset).toISOString() }),
});

test("a stalled response body is aborted and later synchronisation can recover", async () => {
  let recover = false;
  let aborted = 0;
  const runtime = startClock(async (runtime, _url, { signal }) => {
    if (recover) return response(runtime, 2000);
    return {
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => { aborted++; reject(new Error("aborted")); });
      }),
    };
  });
  await runtime.timers.advance(26_000);
  assert.equal(aborted, 5);
  assert.match(runtime.elements.stats.textContent, /Showing local time/);
  assert.ok(runtime.elements.clock.classes.has("dim"));

  recover = true;
  runtime.dispatch("visibilitychange");
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /Offset: -2\.000 s/);
  assert.doesNotMatch(runtime.elements.stats.textContent, /Could not sync/);
  assert.ok(!runtime.elements.clock.classes.has("dim"));
});

test("delayed digital ticks use current time and refresh failures recover", async () => {
  let offset = 0;
  let fail = false;
  const runtime = startClock(async (runtime) => {
    if (fail) throw new Error("offline");
    return response(runtime, offset);
  });
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /spread: 0 ms · RTT: 0 ms/);
  assert.match(runtime.elements.stats.children[0].title, /Sample spread is not an accuracy bound/);
  assert.doesNotMatch(runtime.elements.stats.textContent, /\+\/-|exact/);

  // Execute an overdue timer after a long event-loop stall.
  runtime.timers.now += 4500;
  await runtime.timers.advance(0);
  assert.equal(runtime.elements.clock.textContent.slice(-2), "05");

  fail = true;
  runtime.dispatch("visibilitychange");
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /last server estimate/);
  assert.ok(runtime.elements.clock.classes.has("dim"));

  fail = false;
  offset = 3000;
  runtime.dispatch("visibilitychange");
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /Offset: -3\.000 s/);
  assert.ok(!runtime.elements.clock.classes.has("dim"));
});

test("resume events share in-flight samples and stale estimates are dimmed", async () => {
  let requests = 0;
  const runtime = startClock(async (runtime) => { requests++; return response(runtime); });
  runtime.dispatch("visibilitychange");
  runtime.dispatch("visibilitychange");
  await runtime.timers.advance(500);
  assert.equal(requests, 5);

  runtime.timers.now = 331_000;
  runtime.dispatch("visibilitychange");
  assert.match(runtime.elements.stats.textContent, /stale/);
  assert.ok(runtime.elements.clock.classes.has("dim"));
  await flush();
});

test("malformed dates are rejected instead of showing a synchronised clock", async () => {
  const runtime = startClock(async () => ({ ok: true, json: async () => ({ datetime: null }) }));
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /Could not sync/);
  assert.ok(runtime.elements.clock.classes.has("dim"));
});

test("a system-clock jump invalidates samples measured against the old clock", async () => {
  const runtime = startClock(async (runtime) => {
    const result = response(runtime);
    const now = runtime.context.Date.now;
    runtime.context.Date.now = () => now() + 1000;
    return result;
  });
  await runtime.timers.advance(500);
  assert.match(runtime.elements.stats.textContent, /Could not sync/);
  assert.ok(runtime.elements.clock.classes.has("dim"));
});

test("progress uses transforms and changes colours only at a phase boundary", () => {
  const runtime = startClock(() => new Promise(() => {}));
  const initialChanges = runtime.elements["progress-bar"].classChanges;
  runtime.timers.now = 2500;
  runtime.frame();
  assert.equal(runtime.elements["progress-fill"].style.transform, "scaleX(0.5)");
  assert.equal(runtime.elements["progress-fill"].style.width, undefined);
  assert.equal(runtime.elements["progress-bar"].classChanges, initialChanges);
  runtime.timers.now = 5000;
  runtime.frame();
  assert.ok(runtime.elements["progress-bar"].classes.has("alternate"));
  assert.equal(runtime.elements["progress-bar"].classChanges, initialChanges + 1);
});
