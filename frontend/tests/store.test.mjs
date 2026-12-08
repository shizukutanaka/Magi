import assert from "node:assert/strict";

const values = new Map();
globalThis.localStorage = {
  getItem(key) {
    return values.has(key) ? values.get(key) : null;
  },
  setItem(key, value) {
    values.set(key, String(value));
  },
  removeItem(key) {
    values.delete(key);
  },
};

const { addHistory, historyUrl, loadHistory } = await import("../store.js");

function entry(seed, overrides = {}) {
  return {
    engine_id: "tarot",
    engine_name: "Tarot",
    tradition: "Western",
    seed,
    summary: `summary-${seed}`,
    score: null,
    generated_at: `2026-09-${seed}`,
    url: `https://example.test/${seed}`,
    ...overrides,
  };
}

function reset(entries = []) {
  values.set("magi.history", JSON.stringify(entries));
}

reset([
  entry("first", { generated_at: "2026-09-01T00:00:00Z" }),
  entry("second", { generated_at: "2026-09-02T00:00:00Z" }),
]);
assert.equal(addHistory(entry("second", {
  summary: "updated summary",
  url: "https://example.test/updated",
  engine_name: "タロット",
  tradition: "西洋",
  score: 3,
  generated_at: "2026-09-30T00:00:00Z",
})), true);
let history = loadHistory();
assert.equal(history.length, 2);
assert.equal(history[0].seed, "first");
assert.equal(history[1].seed, "second");
assert.equal(history[1].generated_at, "2026-09-02T00:00:00Z");
assert.equal(history[1].summary, "updated summary");
assert.equal(history[1].url, "https://example.test/updated");
assert.equal(history[1].engine_name, "タロット");
assert.equal(history[1].tradition, "西洋");
assert.equal(history[1].score, 3);

assert.equal(addHistory(entry("new")), true);
history = loadHistory();
assert.deepEqual(history.map((item) => item.seed), ["new", "first", "second"]);

const legacy = { engine_id: "legacy", summary: "keep me", generated_at: "old" };
reset([legacy, entry("existing")]);
assert.equal(addHistory(entry("fresh")), true);
history = loadHistory();
assert.deepEqual(history[1], legacy);
assert.deepEqual(history.map((item) => item.seed), ["fresh", undefined, "existing"]);

const malformed = entry("malformed", {
  engine_name: 123,
  tradition: {},
  summary: ["s1", "s2"],
  score: {},
  generated_at: {},
});
const intact = entry("intact");
reset([malformed, legacy, intact]);
history = loadHistory();
assert.deepEqual(history.map((item) => item.seed), ["malformed", undefined, "intact"]);
assert.equal(history[0].engine_name, "");
assert.equal(history[0].tradition, "");
assert.equal(history[0].summary, "");
assert.equal(history[0].score, null);
assert.equal(history[0].generated_at, "");
assert.equal(history[0].engine_id, "tarot");
assert.equal(history[0].url, "https://example.test/malformed");
assert.deepEqual(history[1], legacy);
assert.deepEqual(history[2], intact);

reset([]);
for (let index = 0; index < 101; index += 1) addHistory(entry(`seed-${index}`));
history = loadHistory();
assert.equal(history.length, 100);
assert.equal(history[0].seed, "seed-100");
assert.equal(history.at(-1).seed, "seed-1");

reset([null, 42, "x", [1], entry("survivor")]);
history = loadHistory();
assert.deepEqual(history.map((item) => item.seed), ["survivor"]);
assert.equal(addHistory(entry("after-broken")), true);
history = loadHistory();
assert.deepEqual(history.map((item) => item.seed), ["after-broken", "survivor"]);

reset(Array.from({ length: 150 }, (_, index) => entry(`stored-${index}`)));
history = loadHistory();
assert.equal(history.length, 100);
assert.equal(history[0].seed, "stored-0");
assert.equal(history.at(-1).seed, "stored-99");

assert.equal(historyUrl("https://example.test/x#y"), "https://example.test/x#y");
assert.equal(historyUrl("http://localhost:8000/"), "http://localhost:8000/");
assert.equal(historyUrl("javascript:alert(1)"), null);
assert.equal(historyUrl("data:text/html,x"), null);
for (const value of [42, null, undefined, {}]) assert.equal(historyUrl(value), null);
assert.equal(historyUrl("/foo"), null);

console.log("store history tests passed");
