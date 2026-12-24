import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../tarot.html", import.meta.url), "utf8");

// --- Embedded card data -------------------------------------------------
const match = html.match(/\/\*CARDS-BEGIN\*\/(\[.*?\])\/\*CARDS-END\*\//s);
assert.ok(match, "tarot.html must embed the card data between CARDS markers");
const cards = JSON.parse(match[1]);

assert.equal(cards.length, 78, "a Rider-Waite deck has 78 cards");
assert.equal(new Set(cards.map((c) => c.key)).size, 78, "card keys must be unique");

const majors = cards.filter((c) => c.major);
const minors = cards.filter((c) => !c.major);
assert.equal(majors.length, 22, "22 major arcana");
assert.equal(minors.length, 56, "56 minor arcana");
assert.deepEqual(
  majors.map((c) => c.num),
  Array.from({ length: 22 }, (_, i) => i),
  "major arcana numbers run 0..21 in order",
);
for (const suit of ["wands", "cups", "swords", "pentacles"]) {
  assert.equal(minors.filter((c) => c.suit === suit).length, 14, `${suit} has 14 cards`);
}

const cjk = /[\u3040-\u30ff\u4e00-\u9fff]/u;
for (const card of cards) {
  for (const lang of ["ja", "en"]) {
    assert.ok(card.name[lang]?.length > 0, `${card.key} needs a ${lang} name`);
    assert.ok(card.up[lang]?.length > 0, `${card.key} needs a ${lang} upright meaning`);
    assert.ok(card.rev[lang]?.length > 0, `${card.key} needs a ${lang} reversed meaning`);
  }
  assert.equal(cjk.test(card.name.en), false, `${card.key} English name contains CJK`);
  assert.equal(cjk.test(card.up.en), false, `${card.key} English upright meaning contains CJK`);
  assert.equal(cjk.test(card.rev.en), false, `${card.key} English reversed meaning contains CJK`);
  assert.equal(card.kwUp.length, 3, `${card.key} has 3 upright keywords`);
  assert.equal(card.kwRev.length, 3, `${card.key} has 3 reversed keywords`);
  for (const kw of [...card.kwUp, ...card.kwRev]) {
    assert.ok(typeof kw === "string" && kw.length > 0, `${card.key} keywords are non-empty strings`);
  }
}

// --- Page structure ------------------------------------------------------
for (const id of ["draw-one", "draw-three", "reveal-all", "history-notice", "history-list", "clear-history", "lang-ja", "lang-en"]) {
  assert.ok(html.includes(`id="${id}"`), `tarot.html needs #${id}`);
}
assert.ok(html.includes("magi.tarot.history.v1"), "history is stored under a versioned localStorage key");
assert.ok(html.includes("エンターテインメント"), "Japanese entertainment disclaimer is present");
assert.ok(html.includes("entertainment purposes only"), "English entertainment disclaimer is present");

// --- Inline script parses -------------------------------------------------
const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
assert.ok(script, "tarot.html has an inline script");
new vm.Script(script[1]); // throws on syntax error, without executing


// --- loadHistory shape guard ---------------------------------------------
const guardMatch = html.match(/function loadHistory\(\)\{([\s\S]*?)\n\}/);
assert.ok(guardMatch, "tarot.html must define loadHistory");
assert.ok(
  guardMatch[1].includes('Array.isArray(e.cards)'),
  "loadHistory must drop entries whose cards is not an array",
);
assert.ok(
  guardMatch[1].includes('typeof e === "object"'),
  "loadHistory must drop non-object entries",
);

assert.ok(
  guardMatch[1].includes("e.cards.every"),
  "loadHistory must validate every card entry",
);
assert.ok(
  guardMatch[1].includes("byKey(c.key)"),
  "loadHistory must drop entries referencing unknown card keys",
);
assert.ok(
  guardMatch[1].includes("e.cards.length > 0"),
  "loadHistory must drop entries with an empty cards array",
);
assert.ok(
  guardMatch[1].includes("e.cards.length <= 3"),
  "loadHistory must drop entries with more than three cards",
);
assert.ok(
  guardMatch[1].includes('typeof e.ts === "string"'),
  "loadHistory must require ts to be a string",
);
assert.ok(
  guardMatch[1].includes("Number.isFinite(Date.parse(e.ts))"),
  "loadHistory must drop entries whose ts is not a parseable date",
);
assert.ok(
  guardMatch[1].includes('e.mode === "one"') && guardMatch[1].includes('e.mode === "three"'),
  "loadHistory must only keep one-card and three-card modes",
);

const loadHistorySource = `function loadHistory(){${guardMatch[1]}
}`;
const byKeyStub = (key) => cards.find((card) => card.key === key);
function loadHistoryWith(entries) {
  const loadHistory = new Function(
    "readItem",
    "byKey",
    "HIST_KEY",
    `"use strict"; return (${loadHistorySource});`,
  )(() => JSON.stringify(entries), byKeyStub, "test.history");
  return loadHistory();
}

const validEntry = {
  ts: "2026-12-01T00:00:00.000Z",
  mode: "one",
  cards: [{ key: cards[0].key, rev: false }],
};
const validCard = validEntry.cards[0];

for (const [badCards, label] of [
  [[validCard, null], "a null card"],
  [[validCard, 123], "a numeric card"],
  [[{ key: "no-such-card" }], "an unknown card key"],
  [[], "an empty cards array"],
]) {
  assert.deepEqual(
    loadHistoryWith([{ ...validEntry, cards: badCards }]),
    [],
    `loadHistory drops an entry with ${label}`,
  );
}

const entryWithoutTs = { ...validEntry };
delete entryWithoutTs.ts;
for (const [badEntry, label] of [
  [
    { ...validEntry, cards: [validCard, validCard, validCard, validCard] },
    "more than three cards",
  ],
  [{ ...validEntry, ts: "not-a-date" }, "an invalid ts string"],
  [entryWithoutTs, "a missing ts"],
  [{ ...validEntry, mode: "bogus" }, "an unknown mode"],
  [{ ...validEntry, cards: [validCard, { key: cards[1].key, rev: false }] }, "a one-card reading with two cards"],
  [{ ...validEntry, mode: "three" }, "a three-card reading with one card"],
  [{ ...validEntry, mode: "three", cards: [validCard, { key: cards[1].key, rev: true }] }, "a three-card reading with two cards"],
  [{ ...validEntry, cards: [{ key: cards[0].key, rev: "false" }] }, "a string reversed flag"],
  [{ ...validEntry, cards: [{ key: cards[0].key, rev: {} }] }, "an object reversed flag"],
]) {
  assert.deepEqual(
    loadHistoryWith([badEntry]),
    [],
    `loadHistory drops an entry with ${label}`,
  );
}

const validThreeEntry = {
  ...validEntry,
  mode: "three",
  cards: [
    { key: cards[0].key, rev: false },
    { key: cards[1].key, rev: true },
    { key: cards[2].key, rev: false },
  ],
};
assert.deepEqual(
  loadHistoryWith([validThreeEntry]),
  [validThreeEntry],
  "loadHistory keeps a normal three-card entry",
);

assert.deepEqual(
  loadHistoryWith([validEntry]),
  [validEntry],
  "loadHistory keeps a normal entry whose cards all exist",
);
assert.deepEqual(
  loadHistoryWith([
    { ...validEntry, cards: [validCard, null] },
    validEntry,
    { ...validEntry, cards: [{ key: "no-such-card" }] },
  ]),
  [validEntry],
  "loadHistory keeps only normal entries when valid and broken entries are mixed",
);

const sixtyValidEntries = Array.from({ length: 60 }, (_, i) => ({
  ...validEntry,
  ts: `2026-12-01T00:00:${String(i).padStart(2, "0")}.000Z`,
}));
assert.deepEqual(
  loadHistoryWith(sixtyValidEntries),
  sixtyValidEntries.slice(0, 50),
  "loadHistory returns at most the first 50 valid entries",
);


assert.ok(html.includes('id="history-notice" role="status" aria-live="polite" hidden'), "save failure notice starts hidden and is announced politely");

const stringsMatch = html.match(/const STR = (\{[\s\S]*?\n\});/);
assert.ok(stringsMatch, "tarot.html must define its ja/en string catalog");
const STR = new Function(`return ${stringsMatch[1]}`)();
assert.equal(
  STR.ja.saveFailed,
  "履歴はこのブラウザに保存できませんでした（鑑定結果には影響しません）。",
  "Japanese save failure notice matches the main application's wording",
);
assert.equal(
  STR.en.saveFailed,
  "History could not be saved in this browser. The reading itself is unaffected.",
  "English save failure notice matches the main application's wording",
);

function extractFunctionSource(name) {
  const match = html.match(new RegExp(`function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`));
  assert.ok(match, `tarot.html must define ${name}`);
  return match[0];
}

function extractBalancedFunctionSource(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `tarot.html must define ${name}`);
  const opening = html.indexOf("{", start);
  let depth = 0;
  for (let index = opening; index < html.length; index += 1) {
    if (html[index] === "{") depth += 1;
    if (html[index] === "}") {
      depth -= 1;
      if (depth === 0) return html.slice(start, index + 1);
    }
  }
  assert.fail(`tarot.html must close ${name}`);
}

const readItemSource = extractBalancedFunctionSource("readItem");
const writeItemSource = extractBalancedFunctionSource("writeItem");
const standaloneEntryJson = JSON.stringify([validEntry]);
function writeStandaloneHistory(rewrite) {
  let stored = null;
  const storage = {
    getItem() {
      return stored;
    },
    setItem(_key, value) {
      stored = rewrite(String(value));
    },
  };
  const readItem = new Function(
    "localStorage",
    `"use strict"; return (${readItemSource});`,
  )(storage);
  const writeItem = new Function(
    "localStorage",
    "readItem",
    `"use strict"; return (${writeItemSource});`,
  )(storage, readItem);
  return writeItem("magi.tarot.history.v1", standaloneEntryJson);
}

assert.equal(writeStandaloneHistory((value) => value), true, "normal standalone history save still succeeds");
assert.equal(
  writeStandaloneHistory((value) => JSON.stringify(JSON.parse(value).slice(0, -1))),
  false,
  "standalone history save detects a changed readback count",
);
assert.equal(
  writeStandaloneHistory((value) => {
    const entries = JSON.parse(value);
    entries[0].cards[0].key = cards[1].key;
    return JSON.stringify(entries);
  }),
  false,
  "standalone history save detects a same-count replacement",
);

const noticeElement = { textContent: "", hidden: true };
const setHistoryNotice = new Function(
  "$",
  `"use strict"; return (${extractFunctionSource("setHistoryNotice")});`,
)((selector) => {
  assert.equal(selector, "#history-notice");
  return noticeElement;
});

const saveHistorySource = extractFunctionSource("saveHistory");
assert.ok(saveHistorySource.includes("const saved = writeItem"), "saveHistory must inspect whether localStorage accepted the write");
assert.ok(saveHistorySource.includes("setHistoryNotice(saved ?"), "saveHistory must show or clear the notice based on the write result");

function saveHistoryWith(writeResult) {
  const calls = [];
  const saveHistory = new Function(
    "loadHistory",
    "writeItem",
    "setHistoryNotice",
    "renderHistory",
    "STR",
    "lang",
    "HIST_KEY",
    `"use strict"; return (${saveHistorySource});`,
  )(
    () => [],
    () => writeResult,
    (message) => setHistoryNotice(message),
    () => calls.push("renderHistory"),
    STR,
    "ja",
    "test.history",
  );
  saveHistory({ mode: "one", cards: [{ key: cards[0].key, rev: false }] });
  return calls;
}

saveHistoryWith(false);
assert.equal(noticeElement.hidden, false, "failed history save makes the notice visible");
assert.equal(noticeElement.textContent, STR.ja.saveFailed, "failed history save shows the Japanese notice");

saveHistoryWith(true);
assert.equal(noticeElement.hidden, true, "successful history save hides the notice");
assert.equal(noticeElement.textContent, "", "successful history save clears the notice text");
assert.deepEqual(saveHistoryWith(true), ["renderHistory"], "successful history save still renders history as before");

const applyLangMatch = html.match(/function applyLang\(\)\{([\s\S]*?)\n\}/);
assert.ok(applyLangMatch, "tarot.html must define applyLang");
assert.ok(
  applyLangMatch[1].includes('setHistoryNotice(STR[lang].saveFailed)'),
  "language changes re-render a visible save failure notice in the selected language",
);

console.log(`frontend tarot test passed (${cards.length} cards, ja/en complete)`);
