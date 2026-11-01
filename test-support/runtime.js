const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

class Timers {
  now = 0;
  nextId = 0;
  pending = new Map();

  add(fn, delay = 0, interval = 0) {
    const id = ++this.nextId;
    this.pending.set(id, { fn, due: this.now + delay, interval });
    return id;
  }

  async advance(milliseconds) {
    const target = this.now + milliseconds;
    await flush();
    for (;;) {
      const next = [...this.pending.entries()]
        .filter(([, timer]) => timer.due <= target)
        .sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      const [id, timer] = next;
      this.now = Math.max(this.now, timer.due);
      this.pending.delete(id);
      if (timer.interval) {
        this.pending.set(id, { ...timer, due: this.now + timer.interval });
      }
      timer.fn();
      await flush();
    }
    this.now = target;
    await flush();
  }
}

class Element {
  constructor(tag = "element") {
    this.tag = tag;
    this.attributes = new Map();
    this.children = [];
    this.style = {};
    this.isConnected = false;
    this.classes = new Set();
    this.classChanges = 0;
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      toggle: (name, enabled) => {
        this.classChanges++;
        if (enabled) this.classes.add(name);
        else this.classes.delete(name);
      },
      contains: (name) => this.classes.has(name),
    };
  }

  get textContent() {
    return this.children.map((child) => typeof child === "string" ? child : child.textContent).join("");
  }
  set textContent(value) { this.children = [String(value)]; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) {
    const old = this.getAttribute(name);
    this.attributes.set(name, String(value));
    if (this.constructor.observedAttributes?.includes(name)) {
      this.attributeChangedCallback(name, old, String(value));
    }
  }
  removeAttribute(name) {
    const old = this.getAttribute(name);
    this.attributes.delete(name);
    if (old !== null && this.constructor.observedAttributes?.includes(name)) {
      this.attributeChangedCallback(name, old, null);
    }
  }
  attachShadow() { this.shadowRoot = new Element("shadow"); }
  querySelectorAll(selector) {
    const matches = [];
    for (const child of this.children) {
      if (!(child instanceof Element)) continue;
      if (selector === "line.marker" && child.tag === "line" && child.classes.has("marker")) {
        matches.push(child);
      }
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }
  animate() {
    return {
      currentTime: 0,
      playState: "running",
      play() { this.playState = "running"; },
      pause() { this.playState = "paused"; },
      cancel() { this.playState = "idle"; },
    };
  }
  connect() { this.isConnected = true; this.connectedCallback(); }
  disconnect() { this.isConnected = false; this.disconnectedCallback(); }
}

const createRuntime = () => {
  const timers = new Timers();
  const listeners = new Map();
  const elements = Object.fromEntries(
    ["clock", "date", "stats", "progress-bar", "progress-fill"].map((id) => [id, new Element()])
  );
  const registry = new Map();
  let frame;
  const epoch = Date.UTC(2025, 0, 1);
  const context = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [epoch + timers.now])); }
      static now() { return epoch + timers.now; }
    },
    performance: { now: () => timers.now },
    AbortController,
    Error,
    queueMicrotask,
    console: { warn() {}, error() {} },
    HTMLElement: Element,
    customElements: { get: (name) => registry.get(name), define: (name, type) => registry.set(name, type) },
    document: {
      hidden: false,
      getElementById: (id) => elements[id] ?? null,
      createElement: (tag) => new Element(tag),
      createElementNS: (_namespace, tag) => new Element(tag),
      addEventListener: (name, fn) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(fn);
      },
      removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
    },
    setTimeout: (fn, delay) => timers.add(fn, delay),
    clearTimeout: (id) => timers.pending.delete(id),
    setInterval: (fn, delay) => timers.add(fn, delay, delay),
    clearInterval: (id) => timers.pending.delete(id),
    requestAnimationFrame: (fn) => { frame = fn; },
  };
  context.window = { innerWidth: 1000, innerHeight: 800, addEventListener() {}, setInterval: context.setInterval };
  vm.createContext(context);
  return {
    context, timers, elements, registry,
    load(file) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", file), "utf8"), context);
    },
    dispatch(name) { for (const fn of listeners.get(name) ?? []) fn(); },
    frame() { frame(); },
  };
};

module.exports = { createRuntime, flush };
