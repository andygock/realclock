const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp, parseTrustProxy } = require("../app");

const serve = async (t, env = {}) => {
  const app = createApp({ env, logging: false });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (path, headers = {}) => {
    const response = await fetch(base + path, { headers });
    const body = await response.text();
    return { response, body };
  };
};

test("time responses agree and prohibit caching", async (t) => {
  const request = await serve(t);
  const { response, body } = await request("/api/time");
  const json = JSON.parse(body);
  assert.equal(response.status, 200);
  assert.equal(Date.parse(json.datetime), json.milliseconds);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.ok(response.headers.get("content-security-policy"));
});

test("rejected per-IP requests do not consume other clients' global allowance", async (t) => {
  const request = await serve(t, { TRUST_PROXY: "loopback" });
  for (let i = 0; i < 500; i++) {
    const { response } = await request("/api/time", { "X-Forwarded-For": "192.0.2.1" });
    assert.equal(response.status, i < 50 ? 200 : 429);
  }
  const { response } = await request("/api/time", { "X-Forwarded-For": "198.51.100.1" });
  assert.equal(response.status, 200);
});

test("shared limit still caps requests from multiple clients", async (t) => {
  const request = await serve(t, { TRUST_PROXY: "loopback" });
  for (let i = 0; i < 500; i++) {
    const { response } = await request("/api/time", { "X-Forwarded-For": `192.0.2.${1 + Math.floor(i / 50)}` });
    assert.equal(response.status, 200);
  }
  const { response } = await request("/api/time", { "X-Forwarded-For": "198.51.100.1" });
  assert.equal(response.status, 429);
});

test("CORS restricts API origins and leaves static assets available", async (t) => {
  const request = await serve(t, { ALLOWED_ORIGINS: " https://example.com , https://other.example " });
  const allowed = await request("/api/time", { Origin: "https://example.com" });
  assert.equal(allowed.response.status, 200);
  assert.equal(allowed.response.headers.get("access-control-allow-origin"), "https://example.com");
  assert.equal((await request("/api/time", { Origin: "https://denied.example" })).response.status, 403);
  assert.equal((await request("/", { Origin: "https://denied.example" })).response.status, 200);
});

test("proxy configuration defaults to direct connections and rejects unrestricted trust", () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy("2"), 2);
  assert.deepEqual(parseTrustProxy(" loopback, 192.0.2.0/24 "), ["loopback", "192.0.2.0/24"]);
  assert.throws(() => parseTrustProxy("true"));
  assert.throws(() => parseTrustProxy("192.0.2.1/33"));
});
