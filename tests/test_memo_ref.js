// 메모 — 고른 글 '전체'가 구절인지(복사하면 본문으로 바꿀지) 판정 테스트.
//
//   node tests/test_memo_ref.js
//
// web/js/memo.js 의 PURE_REF 정규식을 그대로 잘라 쓴다(복사본이 갈라지지 않게).
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "web", "js", "memo.js"), "utf8");
const m = /const PURE_REF = (\/.*\/);/.exec(src);
if (!m) throw new Error("memo.js 에서 PURE_REF 를 찾지 못했습니다");
const PURE_REF = eval(m[1]);
const isPureRef = (s) => s.length <= 40 && !s.includes("\n") && PURE_REF.test(s);

let failures = 0;
function check(s, want) {
  const got = isPureRef(s);
  if (got === want) { console.log("  ok  " + (want ? "구절 " : "아님 ") + s); return; }
  failures++;
  console.log("  FAIL " + s + " → " + got + " (want " + want + ")");
}

console.log("구절 하나 — 본문으로 바꿔 복사");
["요 3:16", "요3:16-18", "요한복음 3장 16절", "시편 23편", "시편 23편 1절", "롬 8:28~30",
 "요한1서 4:8", "고린도전서 13장", "요 3:16,18", "1 John 4:8", "John 3:16,18", "Song of Solomon 2:1"]
  .forEach((s) => check(s, true));
console.log("문장 · 일반 글 — 그대로 복사");
["좋은 날 요 3:16", "요 3:16 말씀", "오늘 요 3:16을 읽고", "3:16", "사랑", "요 3:16\n롬 8:28", ""]
  .forEach((s) => check(s, false));

if (failures) { console.log(`\n${failures} 건 실패`); process.exit(1); }
console.log("\n모두 통과");
