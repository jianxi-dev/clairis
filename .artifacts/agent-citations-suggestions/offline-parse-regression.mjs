#!/usr/bin/env node
// offline-parse-regression.mjs
// agent-citations-suggestions §9-6 spike (ticket #2856)
//
// Implements the PLANNED `[[ev:<id>]]` parsing contract from design.md D1
// (AgentReply 结构化引用) so the contract can be exercised offline when the
// real provider is unreachable (keyring non-interactive exit 124 + endpoint
// http 000). This is a contract regression, NOT a provider follow-rate test.
//
// Contract under test (design D1 / spec "AgentReply 结构化引用"):
//   - Model text cites evidence as `[[ev:<evidenceId>]]`.
//   - Whitelist = the current turn's evidence-pack `evidenceId` set.
//   - Legal citation -> enters `citations` (dedup, order preserved) and the
//     marker is replaced in the display text by a renderable reference
//     placeholder (here: `[引用:<id>]`) so no raw `[[ev:...]]` residue remains.
//   - Illegal / unknown id -> stripped from display text (no raw residue) and a
//     warning appended (contains the id and the reason).
//   - Non-`ev` bracketed tokens like `[[note]]` are NOT citation-parsed and are
//     left untouched in the text.
//   - An answer with no legal citation that still gives a conclusion -> a
//     `no-citation` warning appended (non-blocking).
//
// Run: node offline-parse-regression.mjs
// Exit: 0 if all cases pass, 1 otherwise.

// --- contract implementation (mirrors planned backend behavior) ---

const EV_RE = /\[\[ev:([A-Za-z0-9._-]+)\]\]/g;

/**
 * Parse a model answer against the turn's evidence whitelist.
 * @param {string} text            raw model answer text
 * @param {string[]} evidenceIds   legal evidenceId set for this turn
 * @returns {{ text: string, citations: string[], warnings: string[] }}
 */
export function parseCitations(text, evidenceIds) {
  const legal = new Set(evidenceIds);
  const citations = [];
  const seen = new Set();
  const warnings = [];
  let hadAnyCitationToken = false;

  const out = text.replace(EV_RE, (_match, id) => {
    hadAnyCitationToken = true;
    if (legal.has(id)) {
      if (!seen.has(id)) {
        seen.add(id);
        citations.push(id);
      }
      return `[引用:${id}]`;
    }
    warnings.push(`未知引用 id "${id}"：不在本次证据包，已从展示文本剥离`);
    return "";
  });

  // no-citation warning: answer gives a conclusion but has no legal citation.
  // (Any answer text that is non-empty and produced zero legal citations.)
  if (citations.length === 0 && out.trim().length > 0) {
    warnings.push(
      hadAnyCitationToken
        ? `no-citation：回答含引用标记但无一合法（citations=0）`
        : `no-citation：回答未引用任何证据（citations=0）`
    );
  }

  return { text: out, citations, warnings };
}

// --- test harness ---

const cases = [];
function test(name, fn) {
  cases.push({ name, fn });
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// (a) legal citation -> 1 citation, marker replaced by placeholder, no warnings
test("a: [[ev:ev-1]] with evidenceIds [ev-1] -> 1 citation, no warnings", () => {
  const r = parseCitations("结论见 [[ev:ev-1]]。", ["ev-1"]);
  assert(r.citations.length === 1, `citations.length=${r.citations.length}`);
  assert(r.citations[0] === "ev-1", `citations[0]=${r.citations[0]}`);
  assert(r.warnings.length === 0, `warnings=${JSON.stringify(r.warnings)}`);
  assert(!r.text.includes("[[ev:ev-1]]"), "raw marker residue present");
  assert(r.text.includes("[引用:ev-1]"), "placeholder missing");
});

// (b) unknown id -> 0 citations, no raw residue, >=1 warning
test("b: [[ev:ev-9]] with evidenceIds [ev-1] -> 0 citations, stripped, warning", () => {
  const r = parseCitations("结论见 [[ev:ev-9]]。", ["ev-1"]);
  assert(r.citations.length === 0, `citations.length=${r.citations.length}`);
  assert(!r.text.includes("[[ev:ev-9]]"), "raw marker residue present");
  assert(r.warnings.length >= 1, `warnings=${JSON.stringify(r.warnings)}`);
  assert(!r.citations.includes("ev-9"), "ev-9 leaked into citations");
});

// (c) no citation tokens -> 0 citations, no-citation warning
test("c: no citation tokens -> 0 citations, no-citation warning", () => {
  const r = parseCitations("这是一个没有引用的结论。", ["ev-1"]);
  assert(r.citations.length === 0, `citations.length=${r.citations.length}`);
  assert(
    r.warnings.some((w) => w.startsWith("no-citation")),
    `no-citation warning missing: ${JSON.stringify(r.warnings)}`
  );
});

// (d) non-ev bracket stays untouched
test("d: [[note]] stays untouched in text", () => {
  const r = parseCitations("参见 [[note]] 与 [[ev:ev-1]]。", ["ev-1"]);
  assert(r.text.includes("[[note]]"), "[[note]] was altered");
  assert(r.citations.length === 1, `citations.length=${r.citations.length}`);
  assert(r.citations[0] === "ev-1", `citations[0]=${r.citations[0]}`);
});

// (e) duplicate legal citation -> dedup, order preserved
test("e: duplicate [[ev:ev-1]] -> citations length 1 (dedup)", () => {
  const r = parseCitations("[[ev:ev-1]] 和再次 [[ev:ev-1]]。", ["ev-1"]);
  assert(r.citations.length === 1, `citations.length=${r.citations.length}`);
  assert(r.citations[0] === "ev-1", `citations[0]=${r.citations[0]}`);
});

// (f) citation inside a longer sentence still parsed
test("f: [[ev:ev-1]] inside a longer sentence still parsed", () => {
  const r = parseCitations(
    "根据文档第三节的说明（详见 [[ev:ev-1]] 处的表格），该字段应设为 true。",
    ["ev-1"]
  );
  assert(r.citations.length === 1, `citations.length=${r.citations.length}`);
  assert(r.citations[0] === "ev-1", `citations[0]=${r.citations[0]}`);
  assert(!r.text.includes("[[ev:ev-1]]"), "raw marker residue present");
});

// --- run ---

let passed = 0;
for (const { name, fn } of cases) {
  try {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
  } catch (err) {
    console.log(`FAIL  ${name}`);
    console.log(`      ${err.message}`);
  }
}

console.log(`passed=${passed}/${cases.length}`);
process.exit(passed === cases.length ? 0 : 1);
