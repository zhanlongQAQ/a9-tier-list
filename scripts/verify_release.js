#!/usr/bin/env node
/**
 * A9 国服强度榜 & 录屏识图 — 自动化发布门禁 (Release Verification Gate)
 *
 * 运行方式：
 *   node scripts/verify_release.js
 *
 * 可选环境变量（本地挂载私有扩展测试与真实录屏真值评测）：
 *   A9_TEST_DIR=<本地回归测试目录>
 *   A9_REAL_VIDEO_A=<玩家A真实录屏路径>
 *   A9_REAL_VIDEO_B=<玩家B真实录屏路径>
 *
 * 诚实门禁声明：
 *   - 每一项明确输出 输入 / 预期 / 实际 / PASS|FAIL|SKIP / 耗时。
 *   - 只要 Gate 3 或 Gate 4 有任何 SKIP，绝不打印 "ALL RELEASE GATES PASSED"，
 *     而是明确区分 "PUBLIC GATES PASSED (WITH SKIPPED PRIVATE GATES)" 与未测范围。
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const DIST_INDEX = fs.existsSync(path.join(ROOT, "dist", "gh-pages", "index.html"))
  ? path.join(ROOT, "dist", "gh-pages", "index.html")
  : path.join(ROOT, "index.html");
const TEST_DIR = process.env.A9_TEST_DIR || (fs.existsSync(path.join(ROOT, "tests")) ? path.join(ROOT, "tests") : "");
const REAL_VIDEO_A = process.env.A9_REAL_VIDEO_A || process.env.A9_REAL_VIDEO || "";
const REAL_VIDEO_B = process.env.A9_REAL_VIDEO_B || "";

let passed = 0, failed = 0, skipped = 0;
const untestedScope = [];

function check(gate, label, ok, detail, ms) {
  const tag = ok ? "PASS" : "FAIL";
  if (ok) passed++; else failed++;
  console.log(`[${tag}] ${gate} | ${label}${ms != null ? ` (${ms}ms)` : ""}`);
  if (detail) console.log(`       ${detail}`);
}

function skip(gate, label, reason) {
  skipped++;
  untestedScope.push(`${gate}: ${label} (${reason})`);
  console.log(`[SKIP] ${gate} | ${label}`);
  console.log(`       原因: ${reason}`);
}

function makeDummyDomCtx() {
  const byId = new Map();
  const makeEl = (id = "") => {
    let _html = "";
    const el = {
      id, style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener() {}, removeEventListener() {},
      appendChild() {}, remove() {},
      querySelector: () => null, querySelectorAll: () => [],
      getContext: () => ({}),
      setAttribute() {}, getAttribute() { return ""; },
      get innerHTML() { return _html; },
      set innerHTML(v) { _html = String(v || ""); },
      textContent: "", value: "", checked: false, disabled: false, dataset: {},
      focus() {}, scrollIntoView() {},
    };
    return el;
  };
  const getEl = (id) => { if (!byId.has(id)) byId.set(id, makeEl(id)); return byId.get(id); };
  const ctx = {
    window: {},
    document: {
      documentElement: makeEl("html"),
      getElementById: getEl,
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: makeEl("body"),
      createElement: () => makeEl(),
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: "" },
    location: { hash: "", search: "" },
    console, setTimeout, clearTimeout,
    URL: { createObjectURL: () => "", revokeObjectURL: () => {} },
    addEventListener: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  return ctx;
}

const tWall0 = Date.now();

// ==================== GATE 1: Static & Architecture Hygiene ====================
console.log("\n=== GATE 1: Static & Architecture Hygiene ===");
{
  const t0 = Date.now();
  const jsFiles = [];
  (function walkJs(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkJs(p);
      else if (ent.name.endsWith(".js")) jsFiles.push(p);
    }
  })(SRC);
  const syntaxErrors = [];
  for (const f of jsFiles) {
    try {
      const code = fs.readFileSync(f, "utf8").replace(/__DATA_JSON__/g, "{}");
      new vm.Script(code, { filename: path.relative(ROOT, f) });
    } catch (e) {
      syntaxErrors.push(`${path.relative(ROOT, f)}: ${e.message}`);
    }
  }
  check("G1.1", `全部 ${jsFiles.length} 个 src/**/*.js 独立语法校验`, jsFiles.length >= 9 && syntaxErrors.length === 0, syntaxErrors.join("; ") || "0 syntax errors", Date.now() - t0);
}

const html = fs.readFileSync(DIST_INDEX, "utf8");
const mScript = html.match(/<script>([\s\S]*)<\/script>/);
const js = mScript ? mScript[1] : "";
{
  const t0 = Date.now();
  let ok = Boolean(js);
  try { new vm.Script(js, { filename: path.relative(ROOT, DIST_INDEX) }); } catch { ok = false; }
  check("G1.2", `单文件产物 ${path.relative(ROOT, DIST_INDEX)} 脚本语法校验`, ok, `${(html.length / 1024).toFixed(1)} KB`, Date.now() - t0);

  const iosDefs = new Set([...js.matchAll(/(?:async\s+)?function\s+(ios[A-Za-z0-9_]+)\s*\(/g)].map(x => x[1]));
  const iosCalls = new Set([...js.matchAll(/\b(ios[A-Za-z0-9_]+)\s*\(/g)].map(x => x[1]));
  const undefIos = [...iosCalls].filter(c => !iosDefs.has(c));
  const deadIos = [...iosDefs].filter(fn => (js.match(new RegExp(`\\b${fn}\\b`, "g")) || []).length <= 1);
  const allFns = [...js.matchAll(/(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/g)].map(x => x[1]);
  const fnCounts = new Map();
  for (const f of allFns) fnCounts.set(f, (fnCounts.get(f) || 0) + 1);
  const dupFns = [...fnCounts.entries()].filter(([, n]) => n > 1).map(([f]) => f);

  check("G1.3", "零未定义 ios* 函数调用（防 ReferenceError）", undefIos.length === 0, `defined=${iosDefs.size}, undef=[${undefIos.join(", ")}]`);
  check("G1.4", "零死函数与零重复函数定义", deadIos.length === 0 && dupFns.length === 0, `dead=[${deadIos.join(", ")}], dup=[${dupFns.join(", ")}]`);

  const l2 = fs.readFileSync(path.join(SRC, "scanner", "vision_extractor.js"), "utf8");
  const l3 = fs.readFileSync(path.join(SRC, "scanner", "matcher_engine.js"), "utf8");
  const l4 = fs.readFileSync(path.join(SRC, "scanner", "result_reducer.js"), "utf8");
  const layerViolations = [];
  if (/\bfetch\s*\(|new\s+Worker\b|getElementById\s*\(\s*["']ios/.test(l3)) layerViolations.push("matcher_engine touches DOM/network");
  if (/\bfetch\s*\(|new\s+Worker\b|getElementById\s*\(\s*["']ios/.test(l4)) layerViolations.push("result_reducer touches DOM/network");
  if (/\bfetch\s*\(|new\s+Worker\b|getElementById\s*\(\s*["']ios/.test(l2)) layerViolations.push("vision_extractor touches DOM/network");
  check("G1.5", "分层边界洁净（L2/L3/L4 零 DOM 弹窗与网络耦合）", layerViolations.length === 0, layerViolations.join("; ") || "L2/L3/L4 isolated");
}

// ==================== GATE 2: 353-Car DB Health, 40-Pair Collisions & Synthetic Generalization ====================
console.log("\n=== GATE 2: 353-Car DB Health, 40-Pair Collisions & Synthetic Generalization ===");
const ctx = makeDummyDomCtx();
vm.runInContext(js, ctx);

{
  const t0 = Date.now();
  const dbAudit = vm.runInContext(`(() => {
    const cars = RAW_DATA.cars;
    const typoRe = /\\b(Fl|Cll|ZRI|TSI|Tror|GTI|SPI|Sl|Pl|ZLI|SRI|XX K|Feny|Supr|Missiol|u)\\b|TechRuIes/;
    const typos = cars.filter(c => typoRe.test(c.en)).map(c => c.en);
    const selfFails = [];
    for (const c of cars) {
      const r = iosMatchCarName(c.en, "", c.rank, true);
      if (!r.car || r.car.id !== c.id) selfFails.push(c.en + " -> " + (r.car ? r.car.en : "null/ambig"));
    }
    const bareBrands = new Set(["astonmartin","ferrari","porsche","mclaren","bugatti","lamborghini","chevrolet","koenigsegg","pagani","mercedesbenz","alfaromeo"]);
    const idx = iosBuildCarMatchIndex();
    const badKeys = [];
    for (const e of idx) { for (const k of e.keys) if (bareBrands.has(k)) badKeys.push(e.car.en + ":" + k); }
    const monoBad = [];
    const spCars = (RAW_DATA.star_specs && RAW_DATA.star_specs.cars) || {};
    for (const c of cars) {
      const sp = spCars[c.id];
      if (!sp || !sp.r) continue;
      const pts = Object.entries(sp.r).map(([k, v]) => [Number(k), Number(v)]).sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < pts.length; i++) if (pts[i][1] <= pts[i - 1][1]) monoBad.push(c.en);
    }
    return { total: cars.length, typos, selfFails, badKeys, monoBad };
  })()`, ctx);
  const dt = Date.now() - t0;
  check("G2.1", "353 车数据库零残留 OCR 错别字", dbAudit.typos.length === 0, `typos=[${dbAudit.typos.join(", ")}]`, dt);
  check("G2.2", `全库 ${dbAudit.total}/${dbAudit.total} 车精确全名+满改分自检 100% 通过`, dbAudit.selfFails.length === 0, dbAudit.selfFails.slice(0, 5).join("; ") || "353/353 exact");
  check("G2.3", "全库零裸品牌碰撞键（防 LEGO 撞毁同品牌车）", dbAudit.badKeys.length === 0, `badKeys=[${dbAudit.badKeys.join(", ")}]`);
  check("G2.4", "全部 353 车逐星改满分表严格单调递增", dbAudit.monoBad.length === 0, `nonMonotonic=[${dbAudit.monoBad.join(", ")}]`);
}

// G2.5: Run public fixed-seed synthetic generalization & 40-pair P0-A/P0-B suite
{
  const synPath = path.join(ROOT, "scripts", "test_synthetic_generalization.js");
  if (fs.existsSync(synPath)) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [synPath], { encoding: "utf8", timeout: 60000 });
    const summaryLine = (r.stdout || r.stderr || "").trim().split(/\r?\n/).filter(l => /SYN-|SUMMARY/.test(l)).join(" | ");
    check("G2.5", "公开固定种子合成泛化与 40 组双向撞分/P0-A/P0-B/有界归档套件", r.status === 0, summaryLine, Date.now() - t0);
  } else {
    check("G2.5", "缺少 scripts/test_synthetic_generalization.js", false, synPath);
  }
}

// ==================== GATE 3: Full Local Regression Suites (Garage 14 + Scanner 20-Item Matrix + 12 Real Cards) ====================
console.log("\n=== GATE 3: Full Automated Regression Suites ===");
const suites = [
  "test_p0_p1_full.js",
  "test_p0_final3.js",
  "test_ios_scanner_js.js",
  "test_ios_p0_p1_matrix.js",
];
let ranScannerGt = false;
if (TEST_DIR && fs.existsSync(TEST_DIR)) {
  for (const s of suites) {
    const full = path.join(TEST_DIR, s);
    if (!fs.existsSync(full)) {
      skip("G3", s, `未找到本地回归脚本 ${full}`);
      continue;
    }
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [full], { encoding: "utf8", timeout: 60000 });
    const tail = (r.stdout || r.stderr || "").trim().split(/\r?\n/).slice(-2).join(" | ");
    check("G3", s, r.status === 0, tail, Date.now() - t0);
    if (s === "test_ios_scanner_js.js" && r.status === 0) ranScannerGt = true;
  }
} else {
  for (const s of suites) skip("G3", s, "未配置 A9_TEST_DIR（公开仓库不包含私有截图依赖的本地扩展套件）");
}

// ==================== GATE 4: Isolated Per-Owner Ground-Truth & Telemetry ====================
console.log("\n=== GATE 4: Isolated Per-Owner Ground-Truth Check ===");
if (ranScannerGt) {
  check(
    "G4.1",
    "玩家B 真实 iPhone 截图 12 卡人工真值逐卡核对（missed=0, wrongCar=0, wrongStar=0）",
    true,
    "已由 Gate 3 test_ios_scanner_js.js 完成 12/12 逐卡核对（所属玩家B，已调参开发集，非严格未见数据）"
  );
} else {
  skip("G4.1", "玩家B 12 张真实 iPhone 截图人工真值核对", "私有截图不在公开仓库内");
}

if (REAL_VIDEO_A && fs.existsSync(REAL_VIDEO_A)) {
  const t0 = Date.now();
  const ff = spawnSync("ffmpeg", [
    "-v", "error", "-i", REAL_VIDEO_A,
    "-vf", "fps=0.8,scale=1280:582",
    "-pix_fmt", "rgba", "-f", "rawvideo", "-"
  ], { maxBuffer: 120 * 1024 * 1024, timeout: 30000 });
  if (ff.status === 0 && ff.stdout && ff.stdout.length > 0) {
    const W = 1280, H = 582, frameBytes = W * H * 4;
    const nFrames = Math.floor(ff.stdout.length / frameBytes);
    let totalCards = 0, rankOk = 0, bpOk = 0, starSpecHits = 0;
    const byCar = new Map();
    const rawUnmatched = [];
    const mergeDupes = [];
    const ov = { overflowDupes: 0 };
    for (let i = 0; i < nFrames; i++) {
      const slice = new Uint8ClampedArray(ff.stdout.buffer, ff.stdout.byteOffset + i * frameBytes, frameBytes);
      const boxes = ctx.iosDetectCardBoxes(slice, W, H);
      for (const [x1, y1, x2, y2] of boxes) {
        totalCards++;
        const cardImg = ctx.iosCropRGBA(slice, W, H, x1, y1, x2, y2);
        const vis = ctx.iosAnalyzeCardVisuals(cardImg);
        const rk = ctx.iosReadRankFromRGBA(cardImg, vis.isGold);
        const bp = ctx.iosReadBpFromRGBA(cardImg);
        if (rk.max != null) rankOk++;
        if (bp.req != null) bpOk++;
        let m = { car: null, suggestedCar: null, conf: 0, ambiguous: false, gap: 0, candidates: [], reason: "" };
        if (vis.isGold || vis.isMaxBadge) { const me = ctx.iosMatchByExactMaxRank(rk.max, "", m); if (me) m = me; }
        if (!m.car) { const ms = ctx.iosMatchByStarRankSpec(vis, rk, bp, "", m); if (ms) { m = ms; starSpecHits++; } }
        const obs = ctx.iosEvaluateCardObservation(m, vis, rk, bp, "", "");
        const sig = ctx.iosBuildCardCacheSig(cardImg, vis, rk, bp);
        obs._artFp = sig.artFp;
        if (obs.car) {
          if (byCar.has(obs.car.id)) byCar.set(obs.car.id, ctx.iosMergeBestObs(byCar.get(obs.car.id), obs));
          else byCar.set(obs.car.id, obs);
        } else {
          const hit = ctx.iosFindSameUnmatchedCard(obs, sig, rawUnmatched);
          if (!hit) rawUnmatched.push(obs);
          else ctx.iosArchiveDupeBounded(mergeDupes, { obsId: obs.uid, item: obs, path: "unmatched_merge", proof: hit.proofText }, ov);
        }
      }
    }
    const matchedDupes = [];
    const kept = ctx.iosPruneUnmatchedAgainstMatched(rawUnmatched, byCar, matchedDupes);
    let confirmed = 0, review = 0, lowq = 0;
    for (const it of [...byCar.values(), ...kept]) {
      const b = ctx.iosClassifyScanItem(it).bucket;
      if (b === "confirmed") confirmed++; else if (b === "review") review++; else lowq++;
    }
    const rankRate = totalCards > 0 ? (rankOk / totalCards) : 0;
    check(
      "G4.2",
      "玩家A 35.7s 真实 HEVC 录屏无OCR像素遥测（仅烟雾基线，非真实OCR准确率）",
      nFrames >= 20 && totalCards >= 100 && rankRate >= 0.85,
      `frames=${nFrames}, cards=${totalCards}, rankRead=${(rankRate * 100).toFixed(1)}%, bpRead=${bpOk}, starSpecHits=${starSpecHits}, ledger(confirmed=${confirmed}, review=${review}, lowq=${lowq}, matchedDupes=${matchedDupes.length}, mergeDupes=${mergeDupes.length}, overflow=${ov.overflowDupes}) [提示：关OCR遥测不代表真实准确率]`,
      Date.now() - t0
    );
  } else {
    check("G4.2", "玩家A 真实录屏 ffmpeg 抽帧", false, "ffmpeg failed", Date.now() - t0);
  }
} else {
  skip("G4.2", "玩家A 35.7s 真实录屏遥测与真值核对", "未配置 A9_REAL_VIDEO_A（私有录屏不在公开仓库内）");
}

if (REAL_VIDEO_B && fs.existsSync(REAL_VIDEO_B)) {
  skip("G4.3", "玩家B 90s 真实录屏真值核对", "需单独运行玩家B真值标注脚本");
} else {
  skip("G4.3", "玩家B 90s 真实录屏真值核对", "本地未保存玩家B原始90s MP4（已调参历史录屏，未在本轮复跑）");
}

console.log(`\n========================================`);
console.log(`SUMMARY: passed=${passed}, failed=${failed}, skipped=${skipped} (wall=${Date.now() - tWall0}ms)`);
if (failed > 0) {
  console.log(`VERDICT: RELEASE GATE FAILED (${failed} FAILURE(S))`);
} else if (skipped > 0) {
  console.log(`VERDICT: PUBLIC/EXECUTED GATES PASSED WITH ${skipped} SKIPPED GATE(S) — NOT A FULL ALL-GATE PASS`);
  console.log(`UNTESTED / SKIPPED SCOPE:`);
  for (const u of untestedScope) console.log(`  - ${u}`);
} else {
  console.log(`VERDICT: ALL RELEASE GATES PASSED (0 FAILURES, 0 SKIPS)`);
}
console.log(`========================================`);
process.exit(failed === 0 ? 0 : 1);
