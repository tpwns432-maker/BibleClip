// 버튼 옆 ? 도움말 — 화면에 붙은 ? 마다 ko · en 글이 다 있는지.
//
//   node tests/test_help.js
//
// web/js/help.js 의 GROUPS(tools/help_text.py 가 씀)와, index.html · JS 가 다는
// data-help-row / data-help-at / Help.q("…") id 를 모아 locales 의 help.* 키와 맞춘다.
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "web");
const read = (p) => fs.readFileSync(path.join(web, p), "utf8");

const groups = JSON.parse(/\/\*GROUPS\*\/([\s\S]*?)\/\*END\*\//.exec(read("js/help.js"))[1]);
const ids = new Set();
const html = read("index.html");
for (const m of html.matchAll(/data-help-(?:row|at)="([^"]+)"/g)) ids.add(m[1]);
for (const f of ["js/cards.js", "js/memo.js", "js/search-notes.js"]) {
  const src = read(f);
  for (const m of src.matchAll(/Help\.q\("([^"]+)"/g)) if (!m[1].endsWith(".")) ids.add(m[1]);
  for (const m of src.matchAll(/helpRow = "([^"]+)"( \+ row\.key)?/g)) if (!m[2]) ids.add(m[1]);
}
// 카드 종류별 Help.q("card." + card.type) · 출력 설정 줄 helpRow = "fmt." + row.key
["card.interlinear", "card.lexicon"].forEach((i) => ids.add(i));
const fmt = /const FORMAT_ROWS = \[([\s\S]*?)\];\s*const TOGGLE_ROWS = \[([\s\S]*?)\];/.exec(read("js/search-notes.js"));
for (const m of (fmt[1] + fmt[2]).matchAll(/key: "(\w+)"/g)) ids.add("fmt." + m[1]);

let failures = 0;
const fail = (msg) => { failures++; console.log("  FAIL " + msg); };
for (const lang of ["ko", "en"]) {
  const t = JSON.parse(read(`locales/${lang}.json`));
  const need = (k) => { if (!t[k]) fail(`${lang}: ${k} 없음`); };
  need("help.q");
  for (const id of ids) {
    const g = groups[id];
    if (g) {
      need(`help.title.${id}`);
      for (const i of g) i[0] === "#" ? need(`help.sec.${i.slice(1)}`) : (need(`help.item.${i}.n`), need(`help.item.${i}.d`));
    } else {
      need(`help.item.${id}.n`); need(`help.item.${id}.d`);
    }
  }
}
console.log(`? ${ids.size}곳 · 묶음 ${Object.keys(groups).length}`);
if (failures) { console.log(`\n${failures} 건 실패`); process.exit(1); }
console.log("모두 통과");
