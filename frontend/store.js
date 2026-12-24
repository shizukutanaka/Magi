import { sha256 } from "./sha256.js";

const SUBJECT_KEY = "magi.subject_key";
const HISTORY_KEY = "magi.history";
const HISTORY_LIMIT = 100;

export function historyUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

// localStorage は「無効化されている」「容量超過」「プライベートモード」で
// 参照も書き込みも例外を投げる。履歴はおまけの機能なので、失敗しても
// 鑑定そのものを壊さないようにここで吸収する。
let memorySubjectKey = null;

function readItem(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return readItem(key) === value;
  } catch {
    return false;
  }
}

// crypto.randomUUID は secure context 限定なので、httpでself-hostした場合に
// 存在しない。鍵は「このブラウザを識別するだけ」の値なので段階的に落とす。
function randomId() {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function getSubjectKey() {
  const stored = readItem(SUBJECT_KEY);
  if (stored) return stored;
  if (!memorySubjectKey) memorySubjectKey = randomId();
  writeItem(SUBJECT_KEY, memorySubjectKey);
  return memorySubjectKey;
}

// バックエンドの normalize_question と同じ正規化。シード側は同等な問い
// （全角・大文字・空白の揺れ）を同じ問いとして扱うため、トークン側でも
// 生の問いを使うと、その保証がブラウザ経路では黙って崩れてしまう。
// 氏名・生年月日はシード側も原文のまま使うので、ここでも変えない。
function normalizeQuestion(question) {
  return (question ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

export function deriveSubjectToken(scope, input) {
  const message = [
    getSubjectKey(),
    scope,
    input.target_date ?? "",
    normalizeQuestion(input.question),
    input.birth_date ?? "",
    input.full_name ?? "",
    input.options?.spread ?? "",
  ].join("\n");
  return sha256(message);
}

function normalizeHistoryEntry(item) {
  const normalized = { ...item };
  for (const field of ["engine_name", "tradition", "summary", "generated_at"]) {
    if (normalized[field] !== undefined && typeof normalized[field] !== "string") {
      normalized[field] = "";
    }
  }
  if (normalized.score !== null && normalized.score !== undefined && !Number.isFinite(normalized.score)) {
    normalized.score = null;
  }
  return normalized;
}

export function loadHistory() {
  try {
    const history = JSON.parse(readItem(HISTORY_KEY) || "[]");
    return Array.isArray(history)
      ? history
          .filter((item) => item !== null && typeof item === "object" && !Array.isArray(item))
          .map(normalizeHistoryEntry)
          .slice(0, HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

// 保存できたかを返す。呼び出し側は失敗を通知に使い、描画は止めない。
export function addHistory(entry) {
  const history = loadHistory();
  const existingIndex = entry.seed
    ? history.findIndex((item) => item.seed === entry.seed)
    : -1;
  if (existingIndex >= 0) {
    const original = history[existingIndex];
    history[existingIndex] = {
      ...original,
      ...entry,
      generated_at: original.generated_at,
    };
  } else {
    history.unshift(entry);
    history.splice(HISTORY_LIMIT);
  }
  return writeItem(HISTORY_KEY, JSON.stringify(history));
}

export function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
    return true;
  } catch {
    // 消せない環境では保存もできていないので、何もしない。
    return false;
  }
}

const DAILY_KEY = "magi.daily";
const DAILY_LIMIT = 366;
const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDailyDate(dateString) {
  if (!DAILY_DATE_PATTERN.test(dateString)) return false;
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCFullYear(year);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

// 日次習慣枠（今日の1枚）の記録。鑑定履歴（flow）とは役割が違うため
// 別のキーに分け、サーバへは送らない。日付はローカル日付の文字列で持つ。
export function loadDailyRecords() {
  try {
    const records = JSON.parse(readItem(DAILY_KEY) || "[]");
    if (!Array.isArray(records)) return [];
    const recordsByDate = new Map();
    for (const item of records) {
      if (
        item !== null &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        typeof item.date === "string" &&
        isValidDailyDate(item.date)
      ) {
        recordsByDate.set(item.date, item);
      }
    }
    return [...recordsByDate.values()]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .slice(-DAILY_LIMIT);
  } catch {
    return [];
  }
}

// 保存できたかを返す。同じ日付は1件に保ち、直近 DAILY_LIMIT 日分だけ残す。
export function recordDaily(entry) {
  const record = {
    date: entry.date,
    seed: entry.seed,
    card_key: entry.card_key,
    card_name: entry.card_name,
    reversed: Boolean(entry.reversed),
  };
  const records = loadDailyRecords().filter((item) => item.date !== record.date);
  records.push(record);
  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return writeItem(DAILY_KEY, JSON.stringify(records.slice(-DAILY_LIMIT)));
}

function dayNumber(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

// 累計日数と連続日数。今日が未記録なら昨日までの連続を現在の連続とする。
export function dailyStats(records, todayString) {
  const days = new Set(
    records.map((item) => dayNumber(item.date)).filter((value) => Number.isFinite(value)),
  );
  let cursor = dayNumber(todayString);
  if (!days.has(cursor)) cursor -= 1;
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return { total: days.size, streak };
}

export function exportHistory() {
  const blob = new Blob([JSON.stringify(loadHistory(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "magi-history.json";
  link.click();
  // 即座に revoke するとダウンロードが始まらないブラウザがあるため次のタスクで解放する。
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
