const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "update.sh"), "utf8");
const selection = script.match(/node <<'NODE'\n([\s\S]+?)\nNODE\n/)[1];

const selectProcess = (processes, requestedName) => {
  let selected;
  let failure;
  const exited = new Error("exit");
  const realpathSync = (value) => {
    if (typeof value !== "string") throw new Error("Invalid path");
    return value === "/checkout-link" ? "/checkout" : value;
  };
  try {
    vm.runInNewContext(selection, {
      require(name) {
        if (name === "node:fs") return { realpathSync };
        assert.equal(name, "node:child_process");
        return {
          execFileSync(command, args) {
            assert.equal(command, "pm2");
            assert.deepEqual(Array.from(args), ["jlist"]);
            return JSON.stringify(processes);
          },
        };
      },
      process: {
        cwd: () => "/checkout",
        env: { PROJECT_NAME: requestedName },
        exit(code) { assert.equal(code, 1); throw exited; },
      },
      console: {
        log(value) { selected = value; },
        error(value) { failure = value; },
      },
    });
  } catch (error) {
    if (error !== exited) throw error;
  }
  return { selected, failure };
};

test("updater selects PM2 applications by pm_cwd, including symlinks and workers", () => {
  const result = selectProcess([
    { name: "different-name", pm2_env: { pm_cwd: "/checkout-link" } },
    { name: "different-name", pm2_env: { pm_cwd: "/checkout" } },
    { name: "unrelated", pm2_env: { pm_cwd: "/other" } },
  ]);
  assert.equal(result.selected, "different-name");
  assert.equal(result.failure, undefined);
});

test("updater refuses missing or ambiguous applications instead of guessing", () => {
  assert.match(selectProcess([]).failure, /Expected one PM2 application/);
  const result = selectProcess([
    { name: "first", pm2_env: { pm_cwd: "/checkout" } },
    { name: "second", pm2_env: { pm_cwd: "/checkout" } },
  ]);
  assert.equal(result.selected, undefined);
  assert.match(result.failure, /PROJECT_NAME/);
});

test("updater accepts an explicit name only when it belongs to the checkout", () => {
  const processes = [
    { name: "first", pm2_env: { pm_cwd: "/checkout" } },
    { name: "second", pm2_env: { pm_cwd: "/checkout" } },
  ];
  assert.equal(selectProcess(processes, "second").selected, "second");
  assert.match(selectProcess(processes, "missing").failure, /Expected one PM2 application/);
});

test("updater refuses names shared with other checkouts", () => {
  const result = selectProcess([
    { name: "clock", pm2_env: { pm_cwd: "/checkout" } },
    { name: "clock", pm2_env: { pm_cwd: "/other" } },
  ]);
  assert.equal(result.selected, undefined);
  assert.match(result.failure, /another checkout/);
});
