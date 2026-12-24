import assert from "node:assert/strict";
const { CATALOGS } = await import("../i18n.js");

class FakeNode {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.className = "";
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  querySelector() {
    return null;
  }

  focus() {}
}

function makeHarness({ stored = {}, storageFailures = {}, hash = "" } = {}) {
  const nodes = {};
  for (const id of [
    "status",
    "target-date",
    "question",
    "spread",
    "language-select",
    "reading-form",
    "export-history",
    "clear-history",
    "result",
    "daily-card",
    "daily-body",
    "daily-stats",
    "history-list",
  ]) {
    nodes[id] = new FakeNode();
    nodes[id].id = id;
  }
  nodes["reading-submit"] = new FakeNode("button");
  const panels = ["view-reading-form", "view-history", "view-result"].map((id) => {
    const panel = new FakeNode();
    panel.id = id;
    return panel;
  });
  const navButtons = ["reading-form", "history"].map((view) => {
    const button = new FakeNode("button");
    button.dataset.view = view;
    return button;
  });
  const values = new Map(Object.entries(stored));
  const localStorage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (storageFailures.write) throw new Error("write failed");
      const text = String(value);
      values.set(key, storageFailures.rewriteWrite ? storageFailures.rewriteWrite(key, text) : text);
    },
    removeItem(key) {
      if (storageFailures.remove) throw new Error("remove failed");
      values.delete(key);
    },
  };
  const document = {
    documentElement: new FakeNode("html"),
    title: "",
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => ({ textContent: text }),
    querySelector(selector) {
      if (selector === "#reading-form button[type=submit]") return nodes["reading-submit"];
      if (selector.startsWith("#")) return nodes[selector.slice(1)] ?? null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-view-panel]") return panels;
      if (selector === "[data-view]") return navButtons;
      return [];
    },
  };
  const window = {
    location: {
      hash,
      search: "",
      origin: "http://localhost",
      pathname: "/",
      reload() {},
    },
    addEventListener() {},
    setTimeout() {},
  };
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { language: "ja" }, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({
        engine_id: "tarot",
        engine_name: "タロット",
        tradition: "西洋",
        seed: "daily-seed",
        summary: "daily summary",
        drawn: [{ key: "the-fool", name: "愚者", position: "今日のカード", reversed: false }],
        sections: [],
        score: null,
        lucky: null,
        generated_at: "2026-01-01T00:00:00Z",
        disclaimer: "",
        lang: "ja",
        interpretation_lang: "ja",
      }),
    };
  };
  return { nodes, values, requests };
}

async function importApp() {
  await import(`../app.js?test=${crypto.randomUUID()}`);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

{
  const harness = makeHarness({ storageFailures: { write: true } });
  await importApp();
  assert.equal(harness.nodes.status.textContent, CATALOGS.ja["status.history_unavailable"]);
}

{
  const harness = makeHarness({
    storageFailures: { rewriteWrite: (key, text) => (key === "magi.daily" ? "[]" : text) },
  });
  await importApp();
  assert.equal(harness.nodes.status.textContent, CATALOGS.ja["status.history_unavailable"]);
  assert.equal(harness.values.get("magi.daily"), "[]");
}

{
  const harness = makeHarness({
    stored: { "magi.history": JSON.stringify([{ seed: "kept", summary: "残る履歴" }]) },
    storageFailures: { remove: true },
  });
  await importApp();
  harness.nodes["clear-history"].listeners.click();
  assert.equal(harness.nodes.status.textContent, CATALOGS.ja["status.delete_failed"]);
  assert.equal(harness.values.has("magi.history"), true);
}

{
  const harness = makeHarness({ hash: "#engine=tarot&date=2026-01-01&s=%20abc%20" });
  await importApp();
  assert.equal(harness.requests[0].subject_key, " abc ");
}

console.log("frontend app tests passed");
