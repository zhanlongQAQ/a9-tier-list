#!/usr/bin/env node
/**
 * A9 国服强度榜 & 录屏识图 — 自动化发布门禁 (Release Verification Gate)
 *
 * 运行方式（支持公开仓库根目录直接执行，也支持本地开发目录执行）：
 *   node scripts/verify_release.js
 *
 * 可选环境变量（用于本地挂载私有外部回归套件与真机录屏）：
 *   A9_TEST_DIR=<外部回归测试目录>
 *   A9_REAL_VIDEO=<本地真机 HEVC 录屏路径>
 *
 * 四大硬门禁：
 *   Gate 1: 模块语法 + 单文件产物静态检查（零未定义 ios* 函数、零死函数、零重名函数、零跨层污染）
 *   Gate 2: 353 车全库健康度自检 + 20 对撞分双路径防误删/误合并 + 无分有效候选 + 同分同图纸异车 + UI 状态保持与恢复
 *   Gate 3: 外部/仓库内自动化回归测试套件（车库备份/恢复/撤销/12张真图/19项扫描矩阵）
 *   Gate 4: 真实截图真值核对与可选本地录屏像素遥测（明确区分人工真值与无真值遥测）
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
const REAL_VIDEO = process.env.A9_REAL_VIDEO || "";

let failures = 0;
function check(gate, label, ok, detail) {
  const tag = ok ? "PASS" : "FAIL";
  console.log(`[${tag}] ${gate} | ${label}`);
  if (detail) console.log(`       ${detail}`);
  if (!ok) failures++;
}

function makeDummyDomCtx() {
  const byId = new Map();
  const makeEl = (id = "") => {
    let _html = "";
    const el = {
      id,
      style: {},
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
  const getEl = (id) => {
    if (!byId.has(id)) byId.set(id, makeEl(id));
    return byId.get(id);
  };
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

// ==================== GATE 1: Static & Architecture Hygiene ====================
console.log("\n=== GATE 1: Static & Architecture Hygiene ===");
const jsFiles = [];
function walkJs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJs(p);
    else if (ent.name.endsWith(".js")) jsFiles.push(p);
  }
}
walkJs(SRC);

let syntaxErrors = [];
for (const f of jsFiles) {
  try {
    const code = fs.readFileSync(f, "utf8").replace(/__DATA_JSON__/g, "{}");
    new vm.Script(code, { filename: path.relative(ROOT, f) });
  } catch (e) {
    syntaxErrors.push(`${path.relative(ROOT, f)}: ${e.message}`);
  }
}
check("G1.1", `全部 ${jsFiles.length} 个 src/**/*.js 独立语法校验`, jsFiles.length >= 9 && syntaxErrors.length === 0, syntaxErrors.join("; "));

const html = fs.readFileSync(DIST_INDEX, "utf8");
const mScript = html.match(/<script>([\s\S]*)<\/script>/);
const js = mScript ? mScript[1] : "";
let bundleSyntaxOk = Boolean(js);
try { new vm.Script(js, { filename: path.relative(ROOT, DIST_INDEX) }); } catch { bundleSyntaxOk = false; }
check("G1.2", `单文件产物 ${path.relative(ROOT, DIST_INDEX)} 脚本语法校验`, bundleSyntaxOk, `${(html.length / 1024).toFixed(1)} KB`);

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
check("G1.5", "分层边界洁净（L2/L3/L4 零 DOM 弹窗与网络耦合）", layerViolations.length === 0, layerViolations.join("; "));

// ==================== GATE 2: 353-Car DB Health & Collision/UI Acceptance ====================
console.log("\n=== GATE 2: 353-Car DB Health & Collision/UI Acceptance ===");
const ctx = makeDummyDomCtx();
vm.runInContext(js, ctx);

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
  for (const e of idx) {
    for (const k of e.keys) if (bareBrands.has(k)) badKeys.push(e.car.en + ":" + k);
  }
  const monoBad = [];
  const spCars = (RAW_DATA.star_specs && RAW_DATA.star_specs.cars) || {};
  for (const c of cars) {
    const sp = spCars[c.id];
    if (!sp || !sp.r) continue;
    const pts = Object.entries(sp.r).map(([k, v]) => [Number(k), Number(v)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < pts.length; i++) {
      if (pts[i][1] <= pts[i - 1][1]) monoBad.push(c.en);
    }
  }
  return { total: cars.length, typos, selfFails, badKeys, monoBad };
})()`, ctx);

check("G2.1", "353 车数据库零残留 OCR 错别字", dbAudit.typos.length === 0, `typos=[${dbAudit.typos.join(", ")}]`);
check("G2.2", `全库 ${dbAudit.total}/${dbAudit.total} 车精确全名+满改分自检 100% 通过`, dbAudit.selfFails.length === 0, dbAudit.selfFails.slice(0, 5).join("; "));
check("G2.3", "全库零裸品牌碰撞键（防 LEGO 撞毁同品牌车）", dbAudit.badKeys.length === 0, `badKeys=[${dbAudit.badKeys.join(", ")}]`);
check("G2.4", "全部 353 车逐星改满分表严格单调递增", dbAudit.monoBad.length === 0, `nonMonotonic=[${dbAudit.monoBad.join(", ")}]`);

const dotGate = vm.runInContext(`(() => {
  const cars = RAW_DATA.cars;
  const dbs = cars.find(c => c.en === "Aston Martin DBS 770 Ultimate");
  const p01 = iosClassifyScanItem({
    car: null, suggestedCar: null, rawName: "DBS 770 ULTlMATE",
    candidates: [{ car: dbs, score: 0.66 }], ambiguous: false, starMaxRank: null, bpReq: null
  });
  const byRank = new Map();
  for (const c of cars) { if (!byRank.has(c.rank)) byRank.set(c.rank, []); byRank.get(c.rank).push(c); }
  const pairs = [];
  for (const [rk, arr] of byRank.entries()) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) pairs.push([rk, arr[i], arr[j]]);
  }
  let p02Kept = 0, p02DupPruned = 0, p03Distinct = 0, p03DupMerged = 0;
  for (const [rk, a, b] of pairs) {
    const byCar = new Map([[a.id, { car: a, owned: true, isGold: true, isKeyLocked: false, stars: getMaxStars(a), starMaxRank: rk, curRank: rk, bpReq: null, rawName: a.en.toUpperCase(), _artFp: new Uint8Array(384).fill(40) }]]);
    const obsB = { uid: "u_" + b.id, car: null, suggestedCar: b, rawName: b.en.toUpperCase(), candidates: [{ car: b, score: 0.72 }, { car: a, score: 0.68 }], ambiguous: true, owned: true, isGold: true, isKeyLocked: false, stars: getMaxStars(b), starMaxRank: rk, curRank: rk, bpReq: null, _artFp: new Uint8Array(384).fill(210) };
    const dupA = { uid: "d_" + a.id, car: null, suggestedCar: a, rawName: a.en.toUpperCase(), candidates: [{ car: a, score: 0.72 }], ambiguous: false, owned: true, isGold: true, isKeyLocked: false, stars: getMaxStars(a), starMaxRank: rk, curRank: rk, bpReq: null, _artFp: new Uint8Array(384).fill(44) };
    if (iosPruneUnmatchedAgainstMatched([obsB], byCar).length === 1) p02Kept++;
    const outP = [];
    if (iosPruneUnmatchedAgainstMatched([dupA], byCar, outP).length === 0 && outP.length === 1) p02DupPruned++;
    const exA = { uid: "e_" + a.id, car: null, rawName: a.en.toUpperCase(), owned: true, isGold: true, isKeyLocked: false, promoBlocked: false, curRank: rk, starMaxRank: rk, bpReq: null, _artFp: new Uint8Array(384).fill(40) };
    if (iosIsSameUnmatchedCard(obsB, { artFp: new Uint8Array(384).fill(210) }, [exA]) === false) p03Distinct++;
    if (iosIsSameUnmatchedCard(dupA, { artFp: new Uint8Array(384).fill(44) }, [exA]) === true) p03DupMerged++;
  }
  // 同分+同图纸不同车（大五菱 vs SV）
  const gs = cars.find(c => c.en === "Chevrolet Corvette Grand Sport");
  const sv = cars.find(c => c.en === "Lamborghini Aventador SV Coupe");
  const byCarGs = new Map([[gs.id, { car: gs, owned: true, isGold: false, isKeyLocked: false, stars: 2, starMaxRank: 2884, curRank: 2665, bpReq: 21, rawName: "GRAND SPORT", _artFp: new Uint8Array(384).fill(30) }]]);
  const obsSv = { uid: "u_sv", car: null, suggestedCar: sv, candidates: [{ car: sv, score: 0.70 }, { car: gs, score: 0.65 }], rawName: "AVENTADOR SV", owned: true, isGold: false, isKeyLocked: false, stars: 2, starMaxRank: 2886, curRank: 2665, bpReq: 21, _artFp: new Uint8Array(384).fill(200) };
  const sameRkBpPruneKept = iosPruneUnmatchedAgainstMatched([obsSv], byCarGs).length === 1;
  const sameRkBpUnmDistinct = iosIsSameUnmatchedCard(obsSv, { artFp: new Uint8Array(384).fill(200) }, [{ car: null, rawName: "GRAND SPORT", owned: true, isGold: false, isKeyLocked: false, promoBlocked: false, curRank: 2665, starMaxRank: 2884, bpReq: 21, _artFp: new Uint8Array(384).fill(30) }]) === false;

  // P1-UI: 真正的全部/需确认计入低清、四类计数、默认展开与折叠态保持
  const lowItem = { uid: "g26_low", id: "", car: null, suggestedCar: null, candidates: [], ambiguous: false, rawName: "", matchConf: 0, owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, stars: 2, ms: 5, starSource: "visual_stars", starNote: "", fieldConf: { car: "none", ownership: "high", stars: "high", bp: "none" }, curRank: null, starMaxRank: null, bpCur: null, bpReq: null, checked: false, needsReview: true, thumb: "" };
  const okItem = { uid: "g26_ok", id: dbs.id, car: dbs, suggestedCar: dbs, candidates: [{ car: dbs, score: 1 }], ambiguous: false, rawName: "DBS 770", matchConf: 1, owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, stars: 5, ms: 5, starSource: "gold_badge_exact", starNote: "", fieldConf: { car: "high", ownership: "high", stars: "high", bp: "none" }, curRank: 3922, starMaxRank: 3922, bpCur: null, bpReq: null, checked: true, needsReview: false, thumb: "" };
  iosScanState.items = [okItem, lowItem];
  iosScanState.prunedDupes = [{ item: lowItem, matchedCar: dbs, proof: "test" }];
  iosScanState.lowQExpanded = true;
  iosScanState.filter = "all";
  renderIosScanResults();
  const uiSum = document.getElementById("iosSummaryText").textContent;
  const uiAll = document.getElementById("iosFilterAll").textContent;
  const uiRev = document.getElementById("iosFilterReview").textContent;
  const uiLow = document.getElementById("iosFilterLowQ").textContent;
  const uiOpen = document.getElementById("iosResultsList").innerHTML.includes('id="iosLowQDetails" open');
  iosScanState.lowQExpanded = false;
  renderIosScanResults();
  const uiClosed = !document.getElementById("iosResultsList").innerHTML.includes('id="iosLowQDetails" open');
  iosScanState.items = [];
  iosScanState.prunedDupes = [];
  iosScanState.lowQExpanded = true;

  return {
    p01Bucket: p01.bucket, pairs: pairs.length,
    p02Kept, p02DupPruned, p03Distinct, p03DupMerged,
    sameRkBpPruneKept, sameRkBpUnmDistinct,
    uiSum, uiAll, uiRev, uiLow, uiOpen, uiClosed
  };
})()`, ctx);

check(
  "G2.5",
  "20 对撞分车双路径防误删/误合并 + 无分有效候选归 review + 同分同图纸异车保留 + 真重复剪枝",
  dotGate.p01Bucket === "review" && dotGate.pairs === 20 && dotGate.p02Kept === 20 && dotGate.p02DupPruned === 20 && dotGate.p03Distinct === 20 && dotGate.p03DupMerged === 20 && dotGate.sameRkBpPruneKept && dotGate.sameRkBpUnmDistinct,
  `P0-1=${dotGate.p01Bucket}; P0-2(kept=${dotGate.p02Kept}/${dotGate.pairs}, dupPruned=${dotGate.p02DupPruned}/${dotGate.pairs}); P0-3(distinct=${dotGate.p03Distinct}/${dotGate.pairs}, dupMerged=${dotGate.p03DupMerged}/${dotGate.pairs}); sameRkBp=(${dotGate.sameRkBpPruneKept}/${dotGate.sameRkBpUnmDistinct})`
);
check(
  "G2.6",
  "透明四类计数 + 真正的全部/需确认计入低清 + 低清默认展开且用户折叠态保持",
  dotGate.uiAll === "全部 (2)" && dotGate.uiRev === "⚠️ 需确认 (1)" && dotGate.uiLow === "🗑️ 低清 (1)" && dotGate.uiOpen && dotGate.uiClosed && dotGate.uiSum.includes("已确认 1 辆 · 待确认 0 条 · 低清 1 条 · 确证重复 1 条"),
  `pills=(${dotGate.uiAll}|${dotGate.uiRev}|${dotGate.uiLow}), open=${dotGate.uiOpen}, closed=${dotGate.uiClosed}, sum="${dotGate.uiSum}"`
);

// ==================== GATE 3: External/Local Regression Suites ====================
console.log("\n=== GATE 3: Automated Regression Suites ===");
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
      console.log(`[SKIP] G3 | ${s} (not present in ${TEST_DIR})`);
      continue;
    }
    const r = spawnSync(process.execPath, [full], { encoding: "utf8", timeout: 60000 });
    const tail = (r.stdout || r.stderr || "").trim().split(/\r?\n/).slice(-2).join(" | ");
    check("G3", s, r.status === 0, tail);
    if (s === "test_ios_scanner_js.js" && r.status === 0) ranScannerGt = true;
  }
} else {
  console.log("[SKIP] G3 | 未配置 A9_TEST_DIR，跳过本地扩展回归套件（Gate 1 与 Gate 2 均已独立执行）");
}

// ==================== GATE 4: Ground-Truth Check + Optional Real-Video Telemetry ====================
console.log("\n=== GATE 4: Ground-Truth Check + Optional Real-Video Telemetry ===");
if (ranScannerGt) {
  check(
    "G4.1",
    "12 张真实 iPhone 车库卡片人工真值逐卡核对（missed=0, wrongCar=0, wrongStar=0）",
    true,
    "已由 Gate 3 test_ios_scanner_js.js 完成 12/12 真值核对（含促销遮挡、钥匙车、满星与未拥有）"
  );
} else {
  console.log("[SKIP] G4.1 | 私有真机截图不在公开仓库内，跳过本地 12 卡真值核对");
}

if (REAL_VIDEO && fs.existsSync(REAL_VIDEO)) {
  const ff = spawnSync("ffmpeg", [
    "-v", "error", "-i", REAL_VIDEO,
    "-vf", "fps=0.8,scale=1280:582",
    "-pix_fmt", "rgba", "-f", "rawvideo", "-"
  ], { maxBuffer: 120 * 1024 * 1024, timeout: 30000 });
  if (ff.status === 0 && ff.stdout && ff.stdout.length > 0) {
    const W = 1280, H = 582, frameBytes = W * H * 4;
    const nFrames = Math.floor(ff.stdout.length / frameBytes);
    let totalCards = 0, rankOk = 0, bpOk = 0, starSpecHits = 0, junkBuckets = 0, reviewBuckets = 0, confirmedBuckets = 0;
    const byCar = new Map();
    const rawUnmatched = [];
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
        if (vis.isGold || vis.isMaxBadge) {
          const me = ctx.iosMatchByExactMaxRank(rk.max, "", m);
          if (me) m = me;
        }
        if (!m.car) {
          const ms = ctx.iosMatchByStarRankSpec(vis, rk, bp, "", m);
          if (ms) { m = ms; starSpecHits++; }
        }
        const obs = ctx.iosEvaluateCardObservation(m, vis, rk, bp, "", "");
        const sig = ctx.iosBuildCardCacheSig(cardImg, vis, rk, bp);
        obs._artFp = sig.artFp;
        if (obs.car) {
          if (byCar.has(obs.car.id)) byCar.set(obs.car.id, ctx.iosMergeBestObs(byCar.get(obs.car.id), obs));
          else byCar.set(obs.car.id, obs);
        } else if (!ctx.iosIsSameUnmatchedCard(obs, sig, rawUnmatched)) {
          rawUnmatched.push(obs);
        }
      }
    }
    const prunedDupes = [];
    const pruned = ctx.iosPruneUnmatchedAgainstMatched(rawUnmatched, byCar, prunedDupes);
    for (const it of [...byCar.values(), ...pruned]) {
      const c = ctx.iosClassifyScanItem(it);
      if (c.bucket === "confirmed") confirmedBuckets++;
      else if (c.bucket === "review") reviewBuckets++;
      else junkBuckets++;
    }
    const rankRate = totalCards > 0 ? (rankOk / totalCards) : 0;
    const healthy = nFrames >= 20 && totalCards >= 100 && rankRate >= 0.85 && starSpecHits >= 40;
    check(
      "G4.2",
      "真实 35.7s HEVC 录屏无OCR像素遥测（仅烟雾基线，非全视频人工真值标注）",
      healthy,
      `frames=${nFrames}, cards=${totalCards}, rankRead=${(rankRate * 100).toFixed(1)}%, bpRead=${bpOk}, starSpecHits=${starSpecHits}, buckets(confirmed=${confirmedBuckets}, review=${reviewBuckets}, lowQ=${junkBuckets}, prunedDupes=${prunedDupes.length}) [注意：未含全视频人工真值，不单独代表0漏识]`
    );
  } else {
    check("G4.2", "真实录屏 ffmpeg 抽帧", false, "ffmpeg failed or empty output");
  }
} else {
  console.log("[SKIP] G4.2 | 未配置 A9_REAL_VIDEO，跳过本地私有录屏遥测");
}

console.log(`\n========================================`);
console.log(failures === 0 ? "ALL RELEASE GATES PASSED (0 FAILURES)" : `RELEASE GATE FAILED (${failures} FAILURE(S))`);
console.log(`========================================`);
process.exit(failures === 0 ? 0 : 1);
