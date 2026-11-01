const assert = require("node:assert/strict");
const test = require("node:test");
const { createRuntime, flush } = require("../test-support/runtime");

const setup = () => {
  const runtime = createRuntime();
  runtime.load("analog-clock.js");
  const Clock = runtime.registry.get("analog-clock");
  return { runtime, clock: new Clock() };
};

test("missing, empty and removed size attributes use the declared default", async () => {
  const { clock } = setup();
  clock.connect();
  assert.equal(clock._els.svg.getAttribute("viewBox"), "0 0 180 180");
  clock.setAttribute("size", "320");
  await flush();
  assert.equal(clock._els.svg.getAttribute("viewBox"), "0 0 320 320");
  clock.removeAttribute("size");
  await flush();
  assert.equal(clock._els.svg.getAttribute("viewBox"), "0 0 180 180");
  clock.setAttribute("size", " ");
  await flush();
  assert.equal(clock._els.svg.getAttribute("viewBox"), "0 0 180 180");
});

test("time-zone API works without an attribute and survives unrelated changes", async () => {
  const { runtime, clock } = setup();
  clock.connect();
  clock.setTimezoneOffsetMinutes(0);
  const utcPhase = clock._anims.hour.currentTime;
  clock.setTimezoneOffsetMinutes(60);
  assert.equal((clock._anims.hour.currentTime - utcPhase + 43_200_000) % 43_200_000, 3_600_000);
  clock.setAttribute("face-color", "red");
  await flush();
  assert.equal((clock._anims.hour.currentTime - utcPhase + 43_200_000) % 43_200_000, 3_600_000);
  clock.setAttribute("timezone-offset-minutes", "120");
  await flush();
  assert.equal((clock._anims.hour.currentTime - utcPhase + 43_200_000) % 43_200_000, 7_200_000);
  clock.removeAttribute("timezone-offset-minutes");
  await flush();
  const epoch = runtime.context.Date.now();
  const localPhase = ((epoch - new Date(epoch).getTimezoneOffset() * 60_000) % 43_200_000 + 43_200_000) % 43_200_000;
  assert.equal(clock._anims.hour.currentTime, localPhase);
});

test("attribute batches preserve marker nodes unless geometry changes", async () => {
  const { clock } = setup();
  clock.connect();
  const firstMarker = clock._els.markersGroup.children[0];
  clock.pause();
  clock.setAttribute("face-color", "red");
  clock.setAttribute("marker-color", "blue");
  clock.setAttribute("minute-marker-color", "green");
  await flush();
  assert.equal(clock._els.markersGroup.children[0], firstMarker);
  assert.equal(clock._els.markersGroup.children[1].getAttribute("stroke"), "green");
  assert.equal(clock._anims.second.playState, "paused");
  clock.removeAttribute("minute-marker-color");
  await flush();
  assert.equal(clock._els.markersGroup.children[1].getAttribute("stroke"), "blue");
  clock.setAttribute("marker-length", "25");
  clock.setAttribute("marker-width", "3");
  await flush();
  assert.notEqual(clock._els.markersGroup.children[0], firstMarker);
  assert.equal(clock._els.markersGroup.children.length, 60);
});

test("disconnected changes do not recreate animations and reconnect preserves API state", async () => {
  const { clock } = setup();
  clock.connect();
  clock.pause();
  clock.setTimezoneOffsetMinutes(60);
  clock.setAttribute("size", "240");
  clock.disconnect();
  clock.adjustByMs(1000);
  await flush();
  assert.equal(clock._anims.second, null);
  clock.connect();
  assert.equal(clock._els.svg.getAttribute("viewBox"), "0 0 240 240");
  assert.equal(clock._anims.second.playState, "paused");
  assert.equal(clock._time.tzOffsetMin, 60);
  assert.equal(clock._time.driftMs, 1000);
});

test("size batches rebuild once and the SVG follows the host width", async () => {
  const { clock } = setup();
  clock.connect();
  let renders = 0;
  const render = clock._render.bind(clock);
  clock._render = () => { renders++; render(); };
  clock.setAttribute("size", "200");
  clock.setAttribute("size", "320");
  clock.setAttribute("rim-color", "blue");
  await flush();
  assert.equal(renders, 1);
  assert.match(clock.shadowRoot.children[0].textContent, /max-width: 100%/);
  assert.match(clock.shadowRoot.children[0].textContent, /svg \{ width: 100%; height: auto/);
});

test("unsupported custom-element environments leave the digital clock available", () => {
  const runtime = createRuntime();
  runtime.context.customElements = undefined;
  assert.doesNotThrow(() => runtime.load("analog-clock.js"));
});
