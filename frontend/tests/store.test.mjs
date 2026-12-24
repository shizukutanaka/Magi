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

const { addHistory, clearHistory, dailyStats, deriveSubjectToken, historyUrl, loadDailyRecords, loadHistory, recordDaily } = await import("../store.js");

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

reset([entry("kept-on-delete-failure")]);
const originalRemoveItem = globalThis.localStorage.removeItem;
globalThis.localStorage.removeItem = () => {
  throw new Error("storage disabled");
};
assert.equal(clearHistory(), false);
assert.deepEqual(loadHistory().map((item) => item.seed), ["kept-on-delete-failure"]);
globalThis.localStorage.removeItem = originalRemoveItem;
assert.equal(clearHistory(), true);
assert.deepEqual(loadHistory(), []);

assert.equal(historyUrl("https://example.test/x#y"), "https://example.test/x#y");
assert.equal(historyUrl("http://localhost:8000/"), "http://localhost:8000/");
assert.equal(historyUrl("javascript:alert(1)"), null);
assert.equal(historyUrl("data:text/html,x"), null);
for (const value of [42, null, undefined, {}]) assert.equal(historyUrl(value), null);
assert.equal(historyUrl("/foo"), null);

function dailyEntry(date, overrides = {}) {
  return {
    date,
    seed: `seed-${date}`,
    card_key: "the-fool",
    card_name: "愚者",
    reversed: false,
    ...overrides,
  };
}

function resetDaily(records) {
  if (records === undefined) values.delete("magi.daily");
  else values.set("magi.daily", JSON.stringify(records));
}

resetDaily(undefined);
assert.deepEqual(loadDailyRecords(), []);
assert.equal(recordDaily(dailyEntry("2026-09-02")), true);
assert.equal(recordDaily(dailyEntry("2026-09-01")), true);
assert.equal(recordDaily(dailyEntry("2026-09-03", { reversed: true })), true);
let daily = loadDailyRecords();
assert.deepEqual(daily.map((item) => item.date), ["2026-09-01", "2026-09-02", "2026-09-03"]);
assert.deepEqual(dailyStats(daily, "2026-09-03"), { total: 3, streak: 3 });

// 同じ日付は1件に保たれる
assert.equal(recordDaily(dailyEntry("2026-09-03", { card_name: "魔術師" })), true);
daily = loadDailyRecords();
assert.equal(daily.length, 3);
assert.equal(daily.at(-1).card_name, "魔術師");

// 間が空くと連続は切れる。今日が未記録なら昨日までの連続を返す
resetDaily([dailyEntry("2026-09-01"), dailyEntry("2026-09-02"), dailyEntry("2026-09-04")]);
daily = loadDailyRecords();
assert.deepEqual(dailyStats(daily, "2026-09-04"), { total: 3, streak: 1 });
assert.deepEqual(dailyStats(daily, "2026-09-05"), { total: 3, streak: 1 });
assert.deepEqual(dailyStats(daily, "2026-09-06"), { total: 3, streak: 0 });

// 月をまたいでも連続を正しく数える
resetDaily([dailyEntry("2026-09-30"), dailyEntry("2026-10-01")]);
assert.deepEqual(dailyStats(loadDailyRecords(), "2026-10-01"), { total: 2, streak: 2 });

// 壊れた保存値・日付でない項目は読み捨てる
values.set("magi.daily", "{broken");
assert.deepEqual(loadDailyRecords(), []);
resetDaily([dailyEntry("2026-09-01"), { date: "not-a-date" }, null, "x"]);
assert.deepEqual(loadDailyRecords().map((item) => item.date), ["2026-09-01"]);

// 実在しない暦日は読み捨て、うるう年の 2/29 は実在する年だけ残す
resetDaily([
  dailyEntry("2026-02-31"),
  dailyEntry("2026-13-01"),
  dailyEntry("2025-02-29"),
  dailyEntry("2024-02-29"),
]);
daily = loadDailyRecords();
assert.deepEqual(daily.map((item) => item.date), ["2024-02-29"]);

// 不正日付が Date.UTC の繰り上げで実日付と衝突しても total/streak が化けない
resetDaily([dailyEntry("2026-02-31"), dailyEntry("2026-03-03")]);
daily = loadDailyRecords();
assert.deepEqual(daily.map((item) => item.date), ["2026-03-03"]);
assert.deepEqual(dailyStats(daily, "2026-03-03"), { total: 1, streak: 1 });

// 上限を超えたら古い日付から落とす
resetDaily(undefined);
for (let offset = 0; offset < 400; offset += 1) {
  const date = new Date(Date.UTC(2025, 0, 1 + offset)).toISOString().slice(0, 10);
  recordDaily(dailyEntry(date));
}
daily = loadDailyRecords();
assert.equal(daily.length, 366);
assert.equal(daily[0].date, "2025-02-04");
assert.equal(daily.at(-1).date, "2026-02-04");

// 保存値を直接操作された場合でも、読み込み時に書き込み側と同じ形へ正規化する
resetDaily(
  Array.from({ length: 1000 }, (_, index) =>
    dailyEntry(new Date(Date.UTC(2023, 0, 1 + index)).toISOString().slice(0, 10)),
  ),
);
daily = loadDailyRecords();
assert.equal(daily.length, 366);
assert.equal(daily[0].date, "2024-09-26");
assert.equal(daily.at(-1).date, "2025-09-26");

resetDaily([
  dailyEntry("2026-09-03", { card_name: "古い方" }),
  dailyEntry("2026-09-01"),
  dailyEntry("2026-09-03", { card_name: "新しい方" }),
  dailyEntry("2026-09-02"),
]);
daily = loadDailyRecords();
assert.deepEqual(daily.map((item) => item.date), ["2026-09-01", "2026-09-02", "2026-09-03"]);
assert.equal(daily.at(-1).card_name, "新しい方");

function withWriteRewrite(rewrite, check) {
  const originalSetItem = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (key, value) => {
    values.set(key, rewrite(String(value)));
  };
  try {
    check();
  } finally {
    globalThis.localStorage.setItem = originalSetItem;
  }
}

function dropLastArrayItem(text) {
  return JSON.stringify(JSON.parse(text).slice(0, -1));
}

function replaceFirstHistorySummary(text) {
  const items = JSON.parse(text);
  if (items[0]) items[0].summary = "複製に置き換わった履歴";
  return JSON.stringify(items);
}

function replaceFirstDailyCard(text) {
  const items = JSON.parse(text);
  if (items[0]) items[0].card_name = "複製に置き換わったカード";
  return JSON.stringify(items);
}

reset([]);
assert.equal(addHistory(entry("readback-normal")), true, "normal history save still succeeds");
assert.deepEqual(loadHistory().map((item) => item.seed), ["readback-normal"]);
withWriteRewrite(dropLastArrayItem, () => {
  reset([]);
  assert.equal(addHistory(entry("readback-count")), false, "history save detects a changed readback count");
});
withWriteRewrite(replaceFirstHistorySummary, () => {
  reset([]);
  assert.equal(addHistory(entry("readback-identity")), false, "history save detects a same-count replacement");
});

resetDaily(undefined);
assert.equal(recordDaily(dailyEntry("2026-12-23")), true, "normal daily save still succeeds");
assert.deepEqual(loadDailyRecords(), [dailyEntry("2026-12-23")]);
withWriteRewrite(dropLastArrayItem, () => {
  resetDaily(undefined);
  assert.equal(recordDaily(dailyEntry("2026-12-24")), false, "daily save detects a changed readback count");
});
withWriteRewrite(replaceFirstDailyCard, () => {
  resetDaily(undefined);
  assert.equal(recordDaily(dailyEntry("2026-12-25")), false, "daily save detects a same-count replacement");
});

// トークンはバックエンドの normalize_question と同じ正規化を通す。
// 同等な問い（全角・大文字・空白の揺れ）は同じトークンになり、
// 正規形の問いと問いなしのトークンは従来どおり変わらない。
values.set("magi.subject_key", "test-subject");
const tokenBase = { target_date: "2026-01-02", options: { spread: "three-card" } };
const canonicalToken = deriveSubjectToken("tarot", { ...tokenBase, question: "abc" });
assert.equal(canonicalToken, "14ca9da08835591c6d648a4a3f6b82616dd3477f9c846da75172ef9e4a71767a");
for (const variant of ["  ＡＢＣ  ", "ABC", "ＡＢＣ", " abc "]) {
  assert.equal(deriveSubjectToken("tarot", { ...tokenBase, question: variant }), canonicalToken);
}
assert.equal(
  deriveSubjectToken("tarot", { ...tokenBase, question: "a b  c" }),
  deriveSubjectToken("tarot", { ...tokenBase, question: "a b c" }),
);
assert.notEqual(deriveSubjectToken("tarot", { ...tokenBase, question: "abd" }), canonicalToken);
assert.equal(
  deriveSubjectToken("tarot", { ...tokenBase }),
  "1d57c34de7b63cadcfe1fe0468cbb2b45e1f3dd32c349464f6f07c12a5b55ee0",
);
assert.equal(
  deriveSubjectToken("tarot", { ...tokenBase, question: "   " }),
  deriveSubjectToken("tarot", { ...tokenBase }),
);
assert.equal(
  deriveSubjectToken("tarot-daily", { target_date: "2026-01-02", options: { spread: "one-card" } }),
  "fa1cff4bbff37c200768c60af21e85dc6107b27e7a934c04453db83db946abea",
);

console.log("store history tests passed");
