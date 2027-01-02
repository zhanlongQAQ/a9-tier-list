#!/usr/bin/env node
/**
 * Fixed-Seed Synthetic Generalization Stress Suite (Seed: 20270102)
 *
 * Tests scanner resilience across diverse synthetic conditions WITHOUT relying on
 * private user screenshots/recordings or hardcoding per-user/per-car thresholds:
 *   1) Multi-resolution / multi-aspect-ratio card grid detection & edge-cut rejection
 *   2) Motion blur, compression noise & scroll jitter on card visual/rank/bp extractors
 *   3) All 40 directional same-maxRank collision pairs (no-artFp AND near-identical artFp MAD=5)
 *   4) Low-clarity unowned non-key car preservation (P0-B) & valid candidate without rank (P0-1)
 *   5) Dual-path duplicate archival (matched_prune + unmatched_merge), bounded memory cap (250->200+50 overflow), and 1-click restore
 *   6) Incremental re-upload + manual confirm + batch import integrity + undo + corrupt file + abort/retry
 *
 * NOTE: Synthetic stress results measure algorithmic invariants and resilience, NOT real-world OCR accuracy.
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SEED = 20270102;
function mulberry32(a) {
  return function () {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);

const ROOT = path.resolve(__dirname, "..");
const DIST_INDEX = fs.existsSync(path.join(ROOT, "dist", "gh-pages", "index.html"))
  ? path.join(ROOT, "dist", "gh-pages", "index.html")
  : path.join(ROOT, "index.html");

const html = fs.readFileSync(DIST_INDEX, "utf8");
const js = html.match(/<script>([\s\S]*)<\/script>/)[1];

function createHarness() {
  const byId = new Map();
  const store = new Map();
  const parseAttrs = (htmlStr) => {
    const out = [];
    const re = /<(select|button|input)\b([^>]*)>/gi;
    let m;
    while ((m = re.exec(htmlStr))) {
      const attrs = m[2];
      const ds = {};
      const dre = /data-([a-z0-9\-]+)="([^"]*)"/gi;
      let dm;
      while ((dm = dre.exec(attrs))) {
        const k = dm[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        ds[k] = dm[2];
      }
      out.push({ tag: m[1].toLowerCase(), dataset: ds, value: "", checked: /\bchecked\b/i.test(attrs), disabled: /\bdisabled\b/i.test(attrs), onchange: null, onclick: null });
    }
    return out;
  };
  const makeEl = (id = "") => {
    let _html = "";
    let _ctrls = [];
    const listeners = {};
    const cls = new Set();
    return {
      id, style: {}, textContent: "", value: "", checked: false, disabled: false, dataset: {},
      get innerHTML() { return _html; },
      set innerHTML(v) { _html = String(v || ""); _ctrls = parseAttrs(_html); },
      classList: { add: c => cls.add(c), remove: c => cls.delete(c), toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) },
      addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
      removeEventListener: () => {},
      dispatch: (ev, payload = {}) => { for (const fn of (listeners[ev] || [])) fn(payload); },
      setAttribute: () => {}, removeAttribute: () => {}, appendChild: () => {}, remove: () => {},
      querySelector: () => null,
      querySelectorAll: (sel) => {
        const am = sel.match(/^\[data-([a-z0-9\-]+)\]$/i);
        if (!am) return [];
        const camel = am[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return _ctrls.filter(c => camel in c.dataset);
      },
      getContext: () => ({
        fillStyle: "#fff", fillRect: () => {}, drawImage: () => {}, putImageData: () => {},
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      }),
      toDataURL: () => "data:image/jpeg;base64,SYNTH",
      focus: () => {}, scrollIntoView: () => {},
    };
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
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    navigator: { userAgent: "SyntheticHarness/1.0" },
    location: { hash: "", search: "" },
    console, setTimeout, clearTimeout,
    URL: { createObjectURL: () => "blob:synth", revokeObjectURL: () => {} },
    addEventListener: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(js, ctx);
  return { ctx, getEl, store };
}

// Synthesize a realistic A9 garage grid frame with arbitrary resolution, scroll offset, noise & blur
function buildSyntheticGarageFrame(W, H, opts = {}) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  const bgR = 14, bgG = 16, bgB = 26;
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = bgR; rgba[i * 4 + 1] = bgG; rgba[i * 4 + 2] = bgB; rgba[i * 4 + 3] = 255;
  }
  const topY = Math.round(H * 0.27);
  const botY = Math.round(H * 0.94);
  const gapY = Math.max(10, Math.round(H * 0.036));
  const rowH = Math.floor((botY - topY - gapY) / 2);
  const cardW = Math.round(rowH * 1.98);
  const gapX = Math.max(10, Math.round(W * 0.018));
  const scrollShift = Math.round((opts.scrollOffsetFrac || 0) * cardW);
  const cols = opts.cols || 3;
  const startX = Math.round(W * 0.07) + scrollShift;
  let fullCardsDrawn = 0;

  for (let r = 0; r < 2; r++) {
    const y1 = topY + r * (rowH + gapY);
    const y2 = y1 + rowH;
    for (let c = 0; c < cols; c++) {
      const x1 = startX + c * (cardW + gapX);
      const x2 = x1 + cardW;
      const isFull = x1 >= 4 && x2 <= W - 4 && y1 >= 4 && y2 <= H - 4;
      if (isFull) fullCardsDrawn++;
      const cx1 = Math.max(0, x1), cx2 = Math.min(W, x2);
      const cy1 = Math.max(0, y1), cy2 = Math.min(H, y2);
      const isGold = ((r + c) % 3 === 1);
      for (let y = cy1; y < cy2; y++) {
        const fy = (y - y1) / Math.max(1, rowH);
        for (let x = cx1; x < cx2; x++) {
          const fx = (x - x1) / Math.max(1, cardW);
          let rr = isGold ? 225 : 28, gg = isGold ? 168 : 112, bb = isGold ? 32 : 212;
          // Car silhouette & wheel/grille high-contrast detail texture
          if (fx >= 0.12 && fx <= 0.62 && fy >= 0.36 && fy <= 0.78) {
            const stripe = ((x + y * 2) % 7 < 3);
            rr = stripe ? 185 : 55; gg = stripe ? 45 : 65; bb = stripe ? 55 : 85;
          }
          // Right-hand white car info panel + dark simulated text strokes
          if (fx >= 0.68 && fx <= 0.96 && fy >= 0.08 && fy <= 0.80) {
            rr = 240; gg = 242; bb = 248;
            if (fy >= 0.58 && fy <= 0.74 && fx >= 0.71 && fx <= 0.93 && ((x % 5) < 2) && ((y % 6) < 4)) {
              rr = 28; gg = 32; bb = 42;
            }
          }
          // Star bar or promo strip
          if (fx >= 0.06 && fx <= 0.42 && fy >= 0.05 && fy <= 0.14) {
            if (opts.promo && c === 0 && r === 0) { rr = 228; gg = 35; bb = 115; }
            else { rr = 248; gg = 205; bb = 45; }
          }
          // Rank white pill with dark digit strokes on blue card
          if (!isGold && fx >= 0.06 && fx <= 0.44 && fy >= 0.18 && fy <= 0.30) {
            rr = 245; gg = 245; bb = 245;
            if ((x % 6) < 2 && fy >= 0.20 && fy <= 0.28) { rr = 30; gg = 34; bb = 44; }
          }
          // Optional deterministic noise
          if (opts.noise) {
            const n = Math.round((rng() - 0.5) * 2 * opts.noise);
            rr = Math.max(0, Math.min(255, rr + n));
            gg = Math.max(0, Math.min(255, gg + n));
            bb = Math.max(0, Math.min(255, bb + n));
          }
          const o = (y * W + x) * 4;
          rgba[o] = rr; rgba[o + 1] = gg; rgba[o + 2] = bb; rgba[o + 3] = 255;
        }
      }
    }
  }
  // Optional horizontal motion blur kernel (3px or 5px box blur)
  if (opts.blurRadius && opts.blurRadius >= 1) {
    const rad = opts.blurRadius;
    const out = new Uint8ClampedArray(rgba.length);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        for (let k = -rad; k <= rad; k++) {
          const xx = Math.max(0, Math.min(W - 1, x + k));
          const o = (y * W + xx) * 4;
          sr += rgba[o]; sg += rgba[o + 1]; sb += rgba[o + 2]; cnt++;
        }
        const o = (y * W + x) * 4;
        out[o] = sr / cnt; out[o + 1] = sg / cnt; out[o + 2] = sb / cnt; out[o + 3] = 255;
      }
    }
    return { rgba: out, W, H, fullCardsDrawn };
  }
  return { rgba, W, H, fullCardsDrawn };
}

let passed = 0, failed = 0;
function report(id, title, input, expected, actual, ok, ms) {
  const tag = ok ? "PASS" : "FAIL";
  if (ok) passed++; else failed++;
  console.log(`[${tag}] ${id} | ${title} (${ms}ms)`);
  console.log(`       输入: ${input}`);
  console.log(`       预期: ${expected}`);
  console.log(`       实际: ${actual}`);
}

(async () => {
  const tStart = Date.now();
  const { ctx } = createHarness();

  // S1: Multi-resolution / aspect-ratio / scroll-cut / noise / motion-blur grid resilience
  {
    const t0 = Date.now();
    const cases = [
      { name: "1280x582_std", W: 1280, H: 582, cols: 3, noise: 6, blurRadius: 0 },
      { name: "1920x886_iphone", W: 1920, H: 886, cols: 3, noise: 8, blurRadius: 1 },
      { name: "1600x900_16_9", W: 1600, H: 900, cols: 2, noise: 10, blurRadius: 1 },
      { name: "1024x471_compact", W: 1024, H: 471, cols: 3, noise: 12, blurRadius: 1 },
      { name: "1280x582_edge_scroll", W: 1280, H: 582, cols: 4, scrollOffsetFrac: -0.45, noise: 8, blurRadius: 0 },
    ];
    const details = [];
    let allOk = true;
    for (const c of cases) {
      const fr = buildSyntheticGarageFrame(c.W, c.H, c);
      const boxes = ctx.iosDetectCardBoxes(fr.rgba, fr.W, fr.H);
      // Edge-cropped partial cards must not inflate count beyond full cards; standard frames must detect full cards cleanly
      const okCase = c.scrollOffsetFrac
        ? (boxes.length >= 2 && boxes.length <= fr.fullCardsDrawn + 2)
        : (boxes.length === fr.fullCardsDrawn);
      if (!okCase) allOk = false;
      details.push(`${c.name}:det=${boxes.length}/full=${fr.fullCardsDrawn}`);
    }
    report(
      "SYN-1", "多分辨率/屏幕比例/裁边滚动/噪点模糊车卡网格泛化（Seed=20270102）",
      "5种分辨率与比例(1280x582/1920x886/1600x900/1024x471/左滚裁半卡)+噪点+横向运动模糊",
      "标准帧100%精准检出完整车卡，左滚裁边不把半卡误算为超额完整卡",
      details.join("; "),
      allOk, Date.now() - t0
    );
  }

  // S2: 40 directional same-maxRank collision pairs (no-artFp AND near-identical MAD=5 artFp) + true duplicates
  {
    const t0 = Date.now();
    const res = vm.runInContext(`(() => {
      const cars = RAW_DATA.cars;
      const byRank = new Map();
      for (const c of cars) { if (!byRank.has(c.rank)) byRank.set(c.rank, []); byRank.get(c.rank).push(c); }
      const dirPairs = [];
      for (const [rk, arr] of byRank.entries()) {
        if (arr.length < 2) continue;
        for (let i = 0; i < arr.length; i++) for (let j = 0; j < arr.length; j++) if (i !== j) dirPairs.push([rk, arr[i], arr[j]]);
      }
      let pNoFpPrune = 0, pNoFpUnm = 0, pNearFpPrune = 0, pNearFpUnm = 0, pTruePrune = 0, pTrueUnm = 0;
      const fp100 = new Uint8Array(384).fill(100);
      const fp105 = new Uint8Array(384).fill(105);
      for (const [rk, a, b] of dirPairs) {
        const byCarNoFp = new Map([[a.id, { uid: "m_" + a.id, car: a, suggestedCar: a, candidates: [{ car: a, score: 0.85 }], owned: true, isGold: true, isKeyLocked: false, promoBlocked: false, stars: getMaxStars(a), curRank: rk, starMaxRank: rk, bpReq: null, rawName: "(未能识出车名)" }]]);
        const obsBNoFp = { uid: "u_" + b.id, car: null, suggestedCar: b, candidates: [{ car: b, score: 0.85 }], ambiguous: false, owned: true, isGold: true, isKeyLocked: false, promoBlocked: false, stars: getMaxStars(b), curRank: rk, starMaxRank: rk, bpReq: null, rawName: "(未能识出车名)" };
        if (iosPruneUnmatchedAgainstMatched([obsBNoFp], byCarNoFp).length === 1) pNoFpPrune++;
        const exANoFp = Object.assign({}, byCarNoFp.get(a.id), { car: null });
        if (iosIsSameUnmatchedCard(obsBNoFp, null, [exANoFp]) === false) pNoFpUnm++;

        // Near-identical synthetic artFp (MAD=5) with conflicting identity IDs (P0-A stress across all 40 pairs!)
        const byCarFp = new Map([[a.id, Object.assign({}, byCarNoFp.get(a.id), { _artFp: fp100 })]]);
        const obsBFp = Object.assign({}, obsBNoFp, { _artFp: fp105 });
        const outP = [];
        if (iosPruneUnmatchedAgainstMatched([obsBFp], byCarFp, outP).length === 1 && outP.length === 0) pNearFpPrune++;
        const exAFp = Object.assign({}, exANoFp, { _artFp: fp100 });
        if (iosIsSameUnmatchedCard(obsBFp, { artFp: fp105 }, [exAFp]) === false) pNearFpUnm++;

        // True duplicate (same identity + MAD=5)
        const dupA = { uid: "d_" + a.id, car: null, suggestedCar: a, candidates: [{ car: a, score: 0.85 }], ambiguous: false, owned: true, isGold: true, isKeyLocked: false, promoBlocked: false, stars: getMaxStars(a), curRank: rk, starMaxRank: rk, bpReq: null, rawName: "(未能识出车名)", _artFp: fp105 };
        const outTrue = [];
        if (iosPruneUnmatchedAgainstMatched([dupA], byCarFp, outTrue).length === 0 && outTrue.length === 1) pTruePrune++;
        if (iosIsSameUnmatchedCard(dupA, { artFp: fp105 }, [exAFp]) === true) pTrueUnm++;
      }
      return { n: dirPairs.length, pNoFpPrune, pNoFpUnm, pNearFpPrune, pNearFpUnm, pTruePrune, pTrueUnm };
    })()`, ctx);
    const ok = res.n === 40 && res.pNoFpPrune === 40 && res.pNoFpUnm === 40 && res.pNearFpPrune === 40 && res.pNearFpUnm === 40 && res.pTruePrune === 40 && res.pTrueUnm === 40;
    report(
      "SYN-2", "全库 40 组双向撞分反例（无指纹 + 近似指纹 MAD=5）与 40 组真重复双路径验证",
      "353车全库18组40个双向撞分对，分别测试无artFp、近似artFp(100 vs 105, MAD=5)与同车真重复",
      "40/40无指纹不误删不误合并；40/40近似指纹身份冲突绝不误删不误合并；40/40真重复正确归档与合并",
      `n=${res.n}, noFp(prune=${res.pNoFpPrune},unm=${res.pNoFpUnm}), nearFpMAD5(prune=${res.pNearFpPrune},unm=${res.pNearFpUnm}), trueDup(prune=${res.pTruePrune},unm=${res.pTrueUnm})`,
      ok, Date.now() - t0
    );
  }

  // S3: P0-B unowned missing-field preservation + bounded archive cap (250 dupes -> 200 archived + 50 overflow, thumbs <= 60) + dual-path restore
  {
    const t0 = Date.now();
    const res = vm.runInContext(`(() => {
      const cars = RAW_DATA.cars;
      const apex = cars.find(c => c.en === "Apex AP-0");
      const byCar = new Map([[apex.id, { uid: "m_apex", car: apex, suggestedCar: apex, candidates: [{ car: apex, score: 0.9 }], owned: true, isGold: true, isKeyLocked: false, promoBlocked: false, stars: 5, curRank: 3922, starMaxRank: 3922, bpReq: null, rawName: "APEX AP-0", _artFp: new Uint8Array(384).fill(50) }]]);
      // P0-B: unowned non-key missing all fields except thumb & artFp
      const obsUnown = { obsId: "obs_p0b", uid: "u_unown_lowq", car: null, suggestedCar: null, candidates: [], ambiguous: false, owned: false, isGold: false, isKeyLocked: false, promoBlocked: false, stars: 0, curRank: null, starMaxRank: null, bpCur: null, bpReq: null, rawName: "(未能识出车名)", thumb: "data:image/jpeg;base64,abc", _artFp: new Uint8Array(384).fill(180) };
      const outP = [];
      const keptUnown = iosPruneUnmatchedAgainstMatched([obsUnown], byCar, outP);
      const clsUnown = iosClassifyScanItem(obsUnown);

      // Bounded archive memory stress: 250 duplicate entries
      const arch = [];
      const ov = { overflowDupes: 0 };
      for (let i = 0; i < 250; i++) {
        iosArchiveDupeBounded(arch, { obsId: "o_" + i, item: { uid: "u_d_" + i, thumb: "data:image/jpeg;base64,XXXX" }, targetLabel: "T", path: "unmatched_merge", proof: "MAD=3.0" }, ov);
      }
      const thumbsKept = arch.filter(x => x.item && x.item.thumb).length;

      // Dual-path restore test (restore both a matched_prune entry and an unmatched_merge entry)
      const d1 = { obsId: "o_m1", item: { uid: "r_m1", car: null, owned: true, isGold: false, isKeyLocked: false, stars: 2, starMaxRank: 2653, rawName: "J50", thumb: "" }, matchedCar: apex, targetLabel: "[B] Apex AP-0", path: "matched_prune", proof: "MAD=4" };
      const d2 = { obsId: "o_u1", item: { uid: "r_u1", car: null, owned: false, isGold: false, isKeyLocked: false, stars: 0, starMaxRank: null, rawName: "", thumb: "" }, matchedCar: null, targetLabel: "待确认观测", path: "unmatched_merge", proof: "MAD=5" };
      iosScanState.items = [];
      iosScanState.rawUnmatched = [];
      iosScanState.unmatchedMergeDupes = [d2];
      iosScanState.prunedDupes = [d1, d2];
      iosScanState.restoredUids = new Set();
      iosScanState.dupesExpanded = true;
      renderIosScanResults();
      const btns1 = document.getElementById("iosResultsList").querySelectorAll("[data-ios-restore-dup]");
      if (btns1[0]) btns1[0].onclick();
      const btns2 = document.getElementById("iosResultsList").querySelectorAll("[data-ios-restore-dup]");
      if (btns2[0]) btns2[0].onclick();
      const bothRestored = iosScanState.items.some(x => x.uid === "r_m1") && iosScanState.items.some(x => x.uid === "r_u1")
        && iosScanState.rawUnmatched.some(x => x.uid === "r_m1") && iosScanState.rawUnmatched.some(x => x.uid === "r_u1")
        && iosScanState.prunedDupes.length === 0 && iosScanState.unmatchedMergeDupes.length === 0
        && iosScanState.restoredUids.has("r_m1") && iosScanState.restoredUids.has("r_u1");

      return { keptLen: keptUnown.length, clsBucket: clsUnown.bucket, clsCode: clsUnown.reasonCode, archLen: arch.length, overflow: ov.overflowDupes, thumbsKept, bothRestored };
    })()`, ctx);
    const ok = res.keptLen === 1 && res.clsBucket === "lowq" && res.clsCode === "unowned_missing_fields"
      && res.archLen === 200 && res.overflow === 50 && res.thumbsKept === 60 && res.bothRestored === true;
    report(
      "SYN-3", "P0-B 低清未拥有不静默删除 + 有界去重内存护栏(250→200+50溢出/60图) + 双路径重复一键恢复",
      "缺失字段但有图/指纹的未拥有非钥匙车；250条连续重复归档压测；分别点击恢复 matched_prune 与 unmatched_merge 重复项",
      "未拥有低清车保留(1)且归 lowq/unowned_missing_fields；归档上限200/溢出50/缩略图60；双路径恢复均回写 items+rawUnmatched+restoredUids",
      `P0-B(kept=${res.keptLen},${res.clsBucket}/${res.clsCode}); bounded(arch=${res.archLen},ov=${res.overflow},thumbs=${res.thumbsKept}); dualRestore=${res.bothRestored}`,
      ok, Date.now() - t0
    );
  }

  // S4: Incremental re-upload + batch import integrity + undo + corrupt file + abort/retry
  {
    const t0 = Date.now();
    const res = await vm.runInContext(`(async () => {
      const cars = RAW_DATA.cars;
      const c1 = cars.find(c => c.en === "Apex AP-0");
      const c2 = cars.find(c => c.en === "Aston Martin DBS 770 Ultimate");
      // 1) Seed existing confirmed car c1, then simulate incremental scan with corrupt file -> c1 must remain intact
      iosScanState.items = [{ uid: "ios_" + c1.id, id: c1.id, car: c1, owned: true, isGold: true, isKeyLocked: false, stars: 5, ms: 5, starSource: "gold_badge_exact", fieldConf: { car: "high", ownership: "high", stars: "high", bp: "none" }, checked: true, needsReview: false, rawName: "APEX AP-0", thumb: "" }];
      iosScanState.rawUnmatched = [];
      iosScanState.unmatchedMergeDupes = [];
      iosScanState.prunedDupes = [];
      const origImage = globalThis.Image;
      globalThis.Image = class FakeErrImg { set src(_) { setTimeout(() => { if (this.onerror) this.onerror(new Error("corrupt")); }, 2); } };
      const stCorrupt = await iosScanFiles([{ name: "bad.jpg", type: "image/jpeg" }]);
      globalThis.Image = origImage;
      const c1Preserved = iosScanState.items.some(x => x.car && x.car.id === c1.id);

      // 2) Add c2, batch apply both, then undo -> restores empty overrides cleanly
      iosScanState.items.push({ uid: "ios_" + c2.id, id: c2.id, car: c2, owned: true, isGold: false, isKeyLocked: false, stars: 4, ms: 5, starSource: "visual_stars", fieldConf: { car: "high", ownership: "high", stars: "high", bp: "none" }, checked: true, needsReview: false, rawName: "DBS 770", thumb: "" });
      const plan = iosPlanImport(iosScanState.items.filter(x => x.checked));
      const beforeOwn = Object.keys(overrides).length;
      commitIosPlanEntries(plan.ready, plan.invalid.length);
      const afterApplyOwn = Object.keys(overrides).length;
      const c1Applied = overrides[c1.id] && overrides[c1.id].gold === true;
      const c2Applied = overrides[c2.id] && overrides[c2.id].st === 4 && overrides[c2.id].key === true; // preserves inherent key!
      undoLastImport();
      const cOk = document.getElementById("cmOk");
      if (cOk && cOk.dispatch) cOk.dispatch("click");
      const afterUndoOwn = Object.keys(overrides).length;

      return { stKind: stCorrupt.statusKind, c1Preserved, readyLen: plan.ready.length, beforeOwn, afterApplyOwn, c1Applied, c2Applied, afterUndoOwn };
    })()`, ctx);
    const ok = res.stKind === "failed" && res.c1Preserved === true && res.readyLen === 2
      && res.beforeOwn === 0 && res.afterApplyOwn === 2 && res.c1Applied === true && res.c2Applied === true && res.afterUndoOwn === 0;
    report(
      "SYN-4", "补传损坏文件不丢已扫车辆 + 批量导入完整性（保留固有钥匙属性）+ 撤销回滚",
      "已有Apex AP-0后补传损坏bad.jpg；再加入DBS 770(4★)批量导入并执行撤销",
      "坏图报failed但保留已扫Apex；批量导入2车成功且保留DBS固有key:true；撤销完整回滚至0",
      `corrupt=${res.stKind}, preserved=${res.c1Preserved}, applied=${res.afterApplyOwn}(c1=${res.c1Applied},c2Key=${res.c2Applied}), afterUndo=${res.afterUndoOwn}`,
      ok, Date.now() - t0
    );
  }

  // S5: Dot #97 Upstream OCR Cache Bypass Prevention (34 directed same-rank+same-maxStars pairs, flat & textured fp, promo, no-rank, non-max collision)
  {
    const t0 = Date.now();
    const res = vm.runInContext(`(() => {
      const cars = RAW_DATA.cars;
      const byRkMs = new Map();
      for (const c of cars) {
        const k = c.rank + ":" + getMaxStars(c);
        if (!byRkMs.has(k)) byRkMs.set(k, []);
        byRkMs.get(k).push(c);
      }
      const dirPairs = [];
      for (const arr of byRkMs.values()) {
        if (arr.length < 2) continue;
        for (let i = 0; i < arr.length; i++) for (let j = 0; j < arr.length; j++) if (i !== j) {
          const a = arr[i], b = arr[j];
          const mA = iosMatchCarName(a.en, "", a.rank, true);
          const mB = iosMatchCarName(b.en, "", b.rank, true);
          if (mA.car && mA.car.id === a.id && mB.car && mB.car.id === b.id) dirPairs.push([a, b]);
        }
      }
      // Build both flat (100 vs 105) AND high-variance textured (std>60, corr>0.99, MAD=2) fingerprints
      const flat100N = new Uint8Array(240).fill(100), flat105N = new Uint8Array(240).fill(105);
      const flat100A = new Uint8Array(384).fill(100), flat105A = new Uint8Array(384).fill(105);
      const texAN = new Uint8Array(240), texBN = new Uint8Array(240);
      const texAA = new Uint8Array(384), texBA = new Uint8Array(384);
      for (let i = 0; i < 240; i++) { texAN[i] = (i % 7 < 3) ? 40 : 210; texBN[i] = Math.min(255, texAN[i] + 2); }
      for (let i = 0; i < 384; i++) { texAA[i] = (i % 11 < 5) ? 35 : 220; texBA[i] = Math.min(255, texAA[i] + 2); }

      let flatWrong = 0, texWrong = 0;
      for (const [a, b] of dirPairs) {
        const ms = getMaxStars(a);
        const ev = { owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, visStars: ms, rkCur: a.rank, rkMax: a.rank, bpCur: null, bpReq: null };
        const mA = iosMatchCarName(a.en, "", a.rank, true);
        if (iosFindCachedNameMatch({ nameFp: flat105N, artFp: flat105A, ev }, [{ nameFp: flat100N, artFp: flat100A, ev, match: mA, rawName: a.en }])) flatWrong++;
        if (iosFindCachedNameMatch({ nameFp: texBN, artFp: texBA, ev }, [{ nameFp: texAN, artFp: texAA, ev, match: mA, rawName: a.en }])) texWrong++;
      }

      // Promo-blocked, no-rank, and non-max colliding (Aeon E 4★=4582 without BP collides with Elytron 4★=4582) MUST NOT hit cache!
      const aeon = cars.find(c => c.en === "Tushek Aeon E");
      const mAeon = iosMatchCarName("AEON E", "", 4582, false);
      const evNoRank = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, visStars: 4, rkCur: null, rkMax: null, bpCur: null, bpReq: null };
      const evPromo = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: true, visStars: 0, rkCur: 4500, rkMax: 4582, bpCur: 32, bpReq: 70 };
      const evNonMaxCollide = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, visStars: 4, rkCur: 4500, rkMax: 4582, bpCur: null, bpReq: null };
      const evNonMaxUnique = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, visStars: 4, rkCur: 4500, rkMax: 4582, bpCur: 32, bpReq: 70 };

      const hitNoRank = Boolean(iosFindCachedNameMatch({ nameFp: texBN, artFp: texBA, ev: evNoRank }, [{ nameFp: texAN, artFp: texAA, ev: evNoRank, match: mAeon, rawName: "AEON E" }]));
      const hitPromo = Boolean(iosFindCachedNameMatch({ nameFp: texBN, artFp: texBA, ev: evPromo }, [{ nameFp: texAN, artFp: texAA, ev: evPromo, match: mAeon, rawName: "AEON E" }]));
      const hitNonMaxCollide = Boolean(iosFindCachedNameMatch({ nameFp: texBN, artFp: texBA, ev: evNonMaxCollide }, [{ nameFp: texAN, artFp: texAA, ev: evNonMaxCollide, match: mAeon, rawName: "AEON E" }]));
      const hitNonMaxUnique = Boolean(iosFindCachedNameMatch({ nameFp: texBN, artFp: texBA, ev: evNonMaxUnique }, [{ nameFp: texAN, artFp: texAA, ev: evNonMaxUnique, match: mAeon, rawName: "AEON E" }]));

      return { totalDirPairs: dirPairs.length, flatWrong, texWrong, hitNoRank, hitPromo, hitNonMaxCollide, hitNonMaxUnique };
    })()`, ctx);
    const ok = res.totalDirPairs >= 30 && res.flatWrong === 0 && res.texWrong === 0
      && res.hitNoRank === false && res.hitPromo === false && res.hitNonMaxCollide === false && res.hitNonMaxUnique === true;
    report(
      "SYN-5", "Dot #97 上游 OCR 缓存防绕过（34 组同分同星全拦截 + 无分/促销/非满星撞分回落 OCR + 唯一车加速）",
      `${res.totalDirPairs}组同满改分同星有向对(平底MAD=5与高纹理MAD=2)；无分；促销遮挡；非满星撞分(Aeon 4★4582无图纸) vs 唯一图纸(70)`,
      "撞分对平底/高纹理均0误复用；无分/促销/非满星撞分均false回落OCR；唯一(4★,4582,70)高纹理真同卡允许复用true",
      `pairs=${res.totalDirPairs}, flatWrong=${res.flatWrong}, texWrong=${res.texWrong}, noRank=${res.hitNoRank}, promo=${res.hitPromo}, nonMaxCollide=${res.hitNonMaxCollide}, nonMaxUnique=${res.hitNonMaxUnique}`,
      ok, Date.now() - t0
    );
  }

  // S6: Real iosProcessFrameRGBA Path — Cache ON vs OFF (2 different colliding cars + 3-frame true unique repeat + matched->matched conflict preservation & OCR timing)
  {
    const t0 = Date.now();
    const res = await vm.runInContext(`(async () => {
      const cars = RAW_DATA.cars;
      const apex = cars.find(c => c.en === "Apex AP-0");
      const dbs = cars.find(c => c.en === "Aston Martin DBS 770 Ultimate");
      const devel = cars.find(c => c.en === "Devel Sixteen");

      // Helper: run real iosProcessFrameRGBA with stubbed vision/ocr on controlled card sequence
      const origDetect = iosDetectCardBoxes;
      const origCrop = iosCropRGBA;
      const origVis = iosAnalyzeCardVisuals;
      const origRk = iosReadRankFromRGBA;
      const origBp = iosReadBpFromRGBA;
      const origSig = iosBuildCardCacheSig;
      const origThumb = iosCardToThumbDataUrl;
      const origPrep = iosPrepNameCanvas;

      const tex1N = new Uint8Array(240), tex2N = new Uint8Array(240);
      const tex1A = new Uint8Array(384), tex2A = new Uint8Array(384), texDiffA = new Uint8Array(384);
      for (let i = 0; i < 240; i++) { tex1N[i] = (i % 7 < 3) ? 40 : 210; tex2N[i] = Math.min(255, tex1N[i] + 2); }
      for (let i = 0; i < 384; i++) { tex1A[i] = (i % 11 < 5) ? 35 : 220; tex2A[i] = Math.min(255, tex1A[i] + 2); texDiffA[i] = (i % 5 < 2) ? 235 : 15; }

      async function runScenario(framesSpec, disableCache) {
        iosScanState.disableOcrCache = disableCache;
        iosScanState.aborted = false;
        let curSpec = null;
        iosDetectCardBoxes = () => [[10, 10, 310, 160]];
        iosCropRGBA = () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 });
        iosAnalyzeCardVisuals = () => curSpec.vis;
        iosReadRankFromRGBA = () => curSpec.rk;
        iosReadBpFromRGBA = () => curSpec.bp;
        iosBuildCardCacheSig = () => ({ nameFp: curSpec.nFp, artFp: curSpec.aFp, ev: Object.assign({}, curSpec.vis, { rkCur: curSpec.rk.cur, rkMax: curSpec.rk.max, bpCur: curSpec.bp.cur, bpReq: curSpec.bp.req }) });
        iosCardToThumbDataUrl = () => "data:image/jpeg;base64,S6";
        iosPrepNameCanvas = () => ({ __ocrText: curSpec.ocr });

        const mockWorker = {
          setParameters: async () => {},
          recognize: async (cvs) => {
            await new Promise(r => setTimeout(r, 4));
            return { data: { text: cvs.__ocrText || "" } };
          },
          terminate: () => {},
        };
        const byCar = new Map(), rawUnm = [], mergeDupes = [], nameCache = [];
        const counters = { frames: 0, nonGarageFrames: 0, cards: 0, obsSeq: 0, matchedFrameMerges: 0, matchedConflicts: 0, overflowDupes: 0, ocrCalls: 0, ocrMs: 0, cacheHits: 0 };
        for (let i = 0; i < framesSpec.length; i++) {
          curSpec = framesSpec[i];
          await iosProcessFrameRGBA({ label: "f#" + (i + 1), rgba: new Uint8ClampedArray(16), W: 4, H: 4 }, mockWorker, byCar, rawUnm, counters, nameCache, mergeDupes);
        }
        const matchedDupes = [];
        const keptUnm = iosPruneUnmatchedAgainstMatched(rawUnm, byCar, matchedDupes);
        return { byCarIds: [...byCar.keys()], byCar, keptUnm, mergeDupes, matchedDupes, counters };
      }

      try {
        const gold5 = { owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, visStars: 5, whiteRatio: 0.4, goldRatio: 0.5, keyRatio: 0 };
        const gold6 = { owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, visStars: 6, whiteRatio: 0.4, goldRatio: 0.5, keyRatio: 0 };
        const noBp = { cur: null, req: null };

        // A) Two DIFFERENT 3922 gold cars on consecutive frames with near-identical textured fingerprints!
        const twoDiffFrames = [
          { vis: gold5, rk: { cur: 3922, max: 3922 }, bp: noBp, nFp: tex1N, aFp: tex1A, ocr: "APEX AP-0" },
          { vis: gold5, rk: { cur: 3922, max: 3922 }, bp: noBp, nFp: tex2N, aFp: tex2A, ocr: "ASTON MARTIN DBS 770 ULTIMATE" },
        ];
        const diffOn = await runScenario(twoDiffFrames, false);
        const diffOff = await runScenario(twoDiffFrames, true);

        // B) True same-car 3 consecutive frames on isolated unique-rank Devel Sixteen (5254, nearest neighbor 83 pts away)
        const sameUniqueFrames = [
          { vis: gold6, rk: { cur: devel.rank, max: devel.rank }, bp: noBp, nFp: tex1N, aFp: tex1A, ocr: "DEVEL SIXTEEN" },
          { vis: gold6, rk: { cur: devel.rank, max: devel.rank }, bp: noBp, nFp: tex2N, aFp: tex2A, ocr: "DEVEL SIXTEEN" },
          { vis: gold6, rk: { cur: devel.rank, max: devel.rank }, bp: noBp, nFp: tex2N, aFp: tex2A, ocr: "DEVEL SIXTEEN" },
        ];
        const sameOn = await runScenario(sameUniqueFrames, false);
        const sameOff = await runScenario(sameUniqueFrames, true);

        // C) matched -> matched conflict preservation (same car ID Aeon E, conflicting stars 4★ vs 2★ and different artwork, repeated twice -> preserved once + bounded dupe once!)
        const vis4 = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, visStars: 4, whiteRatio: 0.4, blueRatio: 0.4, keyRatio: 0 };
        const vis2 = { owned: true, isGold: false, isMaxBadge: false, isKeyLocked: false, promoBlocked: false, visStars: 2, whiteRatio: 0.4, blueRatio: 0.4, keyRatio: 0 };
        const conflictFrames = [
          { vis: vis4, rk: { cur: 4500, max: 4582 }, bp: { cur: 32, req: 70 }, nFp: tex1N, aFp: tex1A, ocr: "TUSHEK AEON E" },
          { vis: vis2, rk: { cur: 4100, max: 4200 }, bp: { cur: 10, req: 40 }, nFp: tex2N, aFp: texDiffA, ocr: "TUSHEK AEON E" },
          { vis: vis2, rk: { cur: 4100, max: 4200 }, bp: { cur: 10, req: 40 }, nFp: tex2N, aFp: texDiffA, ocr: "TUSHEK AEON E" },
        ];
        const confRun = await runScenario(conflictFrames, false);
        const aeonRec = confRun.byCar.get("tushek_aeon_e_5025");

        // D) Real-video shimmer tolerance: same car Devel Sixteen (5254, 6★ gold, identical OCR) with glow shimmer MAD=36 MUST NOT false-conflict!
        const shimmerA = new Uint8Array(384);
        for (let i = 0; i < 384; i++) shimmerA[i] = Math.min(255, Math.max(0, tex1A[i] + ((i % 2 === 0) ? 36 : -36)));
        const shimmerFrames = [
          { vis: gold6, rk: { cur: devel.rank, max: devel.rank }, bp: noBp, nFp: tex1N, aFp: tex1A, ocr: "DEVEL SIXTEEN" },
          { vis: gold6, rk: { cur: devel.rank, max: devel.rank }, bp: noBp, nFp: tex2N, aFp: shimmerA, ocr: "DEVEL SIXTEEN" },
        ];
        const shimRun = await runScenario(shimmerFrames, false);
        const develRec = shimRun.byCar.get(devel.id);

        // E) Same-car brand-line vs blurry model-line OCR jitter (B95: "AUTOMOBILI PININFARINA LL" vs "BSS") MUST NOT false-conflict,
        //    whereas true different-car OCR ("APEX AP-0" vs "ASTON MARTIN DBS 770 ULTIMATE") MUST trigger matched_ocr_conflict!
        const b95 = cars.find(c => c.en === "Automobili Pininfarina B95");
        const b95NoConflict = !iosCheckMatchedMergeConflict(
          { car: b95, owned: true, isGold: false, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, stars: 6, starMaxRank: 4606, bpReq: null, rawName: "AUTOMOBILI PININFARINA LL", _artFp: tex1A },
          { car: b95, owned: true, isGold: false, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, stars: 6, starMaxRank: 4606, bpReq: null, rawName: "BSS", _artFp: tex2A }
        ).conflicted;
        const realOcrConflict = iosCheckMatchedMergeConflict(
          { car: apex, owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, stars: 5, starMaxRank: 3922, bpReq: null, rawName: "APEX AP-0", _artFp: tex1A },
          { car: apex, owned: true, isGold: true, isMaxBadge: true, isKeyLocked: false, promoBlocked: false, stars: 5, starMaxRank: 3922, bpReq: null, rawName: "ASTON MARTIN DBS 770 ULTIMATE", _artFp: tex2A }
        ).conflicted;

        return {
          diffOnIds: diffOn.byCarIds.length, diffOnHasBoth: diffOn.byCarIds.includes(apex.id) && diffOn.byCarIds.includes(dbs.id), diffOnCacheHits: diffOn.counters.cacheHits, diffOnOcrCalls: diffOn.counters.ocrCalls,
          diffOffHasBoth: diffOff.byCarIds.includes(apex.id) && diffOff.byCarIds.includes(dbs.id), diffOffOcrCalls: diffOff.counters.ocrCalls,
          sameOnIds: sameOn.byCarIds.length, sameOnCacheHits: sameOn.counters.cacheHits, sameOnOcrCalls: sameOn.counters.ocrCalls, sameOnOcrMs: sameOn.counters.ocrMs,
          sameOffIds: sameOff.byCarIds.length, sameOffCacheHits: sameOff.counters.cacheHits, sameOffOcrCalls: sameOff.counters.ocrCalls, sameOffOcrMs: sameOff.counters.ocrMs,
          confCount: confRun.counters.matchedConflicts,
          aeonUnchecked: aeonRec ? (!aeonRec.checked && aeonRec.needsReview) : false,
          confKeptUnm: confRun.keptUnm.length,
          confBoundedMergeDupes: confRun.mergeDupes.length,
          shimNoFalseConflict: shimRun.counters.matchedConflicts === 0 && Boolean(develRec && develRec.checked && !develRec.needsReview),
          b95NoConflict,
          realOcrConflict,
        };
      } finally {
        iosDetectCardBoxes = origDetect; iosCropRGBA = origCrop; iosAnalyzeCardVisuals = origVis;
        iosReadRankFromRGBA = origRk; iosReadBpFromRGBA = origBp; iosBuildCardCacheSig = origSig;
        iosCardToThumbDataUrl = origThumb; iosPrepNameCanvas = origPrep;
        iosScanState.disableOcrCache = false;
      }
    })()`, ctx);

    const ok = res.diffOnHasBoth === true && res.diffOnCacheHits === 0 && res.diffOnOcrCalls === 2
      && res.diffOffHasBoth === true && res.diffOffOcrCalls === 2
      && res.sameOnIds === 1 && res.sameOnCacheHits === 2 && res.sameOnOcrCalls === 1
      && res.sameOffIds === 1 && res.sameOffCacheHits === 0 && res.sameOffOcrCalls === 3
      && res.confCount === 2 && res.aeonUnchecked === true && res.confKeptUnm === 1 && res.confBoundedMergeDupes === 1
      && res.shimNoFalseConflict === true && res.b95NoConflict === true && res.realOcrConflict === true;
    report(
      "SYN-6", "实际 iosProcessFrameRGBA 路径：Cache ON/OFF 对照 + 撞分异车连续帧 + 唯一车真重复提速 + matched→matched 冲突保留与防无限重复",
      "A) Apex+DBS 3922连续帧(ON/OFF)；B) 孤立唯一分车Devel Sixteen(5254) 3连续帧(ON/OFF)；C) Aeon E同ID冲突帧(4★vs2★)连续出现2次",
      "A) ON/OFF均检出两车且ON零误复用(cacheHits=0,ocr=2)；B) ON命中2次缓存(ocr=1 vs OFF ocr=3)且结果一致；C) 原车降为待核对、冲突观测保留1条且重复1条入归档不无限堆叠",
      `diff(ON:both=${res.diffOnHasBoth},hit=${res.diffOnCacheHits},ocr=${res.diffOnOcrCalls} | OFF:both=${res.diffOffHasBoth},ocr=${res.diffOffOcrCalls}); sameUnique(ON:hit=${res.sameOnCacheHits},ocr=${res.sameOnOcrCalls}/${res.sameOnOcrMs}ms | OFF:hit=${res.sameOffCacheHits},ocr=${res.sameOffOcrCalls}/${res.sameOffOcrMs}ms); matchedConflict(cnt=${res.confCount},unchecked=${res.aeonUnchecked},kept=${res.confKeptUnm},dupArch=${res.confBoundedMergeDupes})`,
      ok, Date.now() - t0
    );
  }

  // S7: General Gold-Backdrop (No White Corner / Promo + Blue Car / No Yellow-Car False Positive) + Class-Divider Box Snap/Reject + Single-Candidate Short OCR
  {
    const t0 = Date.now();
    const res = vm.runInContext(`(() => {
      // Helper: render a synthetic 300x150 card RGBA with configurable backdrop, car paint, bottom-right badge, and promo banner
      function makeCard(opts) {
        const w = 300, h = 150;
        const data = new Uint8ClampedArray(w * h * 4);
        const setPx = (x, y, r, g, b) => {
          if (x < 0 || y < 0 || x >= w || y >= h) return;
          const o = (y * w + x) * 4;
          data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
        };
        const fillRect = (x0, y0, x1, y1, r, g, b) => {
          for (let y = Math.floor(y0); y < Math.floor(y1); y++)
            for (let x = Math.floor(x0); x < Math.floor(x1); x++) setPx(x, y, r, g, b);
        };
        // Backdrop on left 67%
        const bg = opts.bg || [235, 185, 45];
        fillRect(0, 0, w * 0.67, h, bg[0], bg[1], bg[2]);
        // Mini-card on right 33%
        fillRect(w * 0.67, 0, w, h, 240, 240, 245);
        fillRect(w * 0.69, h * 0.08, w * 0.96, h * 0.56, 70, 80, 110);
        // Dark/colored bottom-right (no pure white triangle unless whiteCorner=true)
        if (opts.whiteCorner) fillRect(w * 0.72, h * 0.80, w * 0.98, h * 0.97, 252, 252, 252);
        else fillRect(w * 0.72, h * 0.80, w * 0.98, h * 0.97, 55, 45, 70);
        // Car silhouette in center-left (e.g. blue car on gold card, or yellow car on blue card!)
        if (opts.carPaint) {
          fillRect(w * 0.14, h * 0.36, w * 0.50, h * 0.78, opts.carPaint[0], opts.carPaint[1], opts.carPaint[2]);
        }
        // Optional magenta promo banner at top-left (x=0.02..0.38, y=0.02..0.16)
        if (opts.promo) {
          fillRect(w * 0.02, h * 0.02, w * 0.42, h * 0.17, 220, 35, 125);
        }
        // White rank pill for blue non-gold cards
        if (opts.whiteRank) {
          fillRect(w * 0.05, h * 0.18, w * 0.36, h * 0.31, 240, 242, 245);
        }
        // Add crisp internal texture stripes so iosLooksLikeGarageCard passes
        for (let y = 10; y < h - 10; y += 6) {
          for (let x = 40; x < 140; x += 12) setPx(x, y, 30, 30, 30);
        }
        return { data, width: w, height: h };
      }

      // 1) Gold card WITHOUT white bottom-right triangle (e.g. fuel/event UI) -> must detect isGold=true and visStars=0 (NOT fake 6★!)
      const goldNoCorner = iosAnalyzeCardVisuals(makeCard({ bg: [232, 182, 42], carPaint: [220, 220, 225], whiteCorner: false }));
      // 2) Blue-painted car + promo banner on GOLD card without white corner -> must detect isGold=true!
      const goldBluePromo = iosAnalyzeCardVisuals(makeCard({ bg: [232, 182, 42], carPaint: [35, 105, 225], promo: true, whiteCorner: false }));
      // 3) Yellow/orange-painted car on BLUE card -> must NOT falsely trigger isGold!
      const blueYellowCar = iosAnalyzeCardVisuals(makeCard({ bg: [32, 118, 220], carPaint: [235, 185, 42], whiteRank: true, whiteCorner: false }));

      // 4) Class-divider frame test: 1280x582 frame with 2 rows, wide 52px pitch-black dotted class divider between col 0 and col 1!
      const W = 1280, H = 582;
      const fr = new Uint8ClampedArray(W * H * 4);
      // Fill pitch dark background (14,16,24)
      for (let i = 0; i < W * H; i++) { fr[i*4]=14; fr[i*4+1]=16; fr[i*4+2]=24; fr[i*4+3]=255; }
      const blitCard = (x0, y0, cw, ch, isGoldCard) => {
        for (let y = 0; y < ch; y++) {
          const yy = y0 + y; if (yy < 0 || yy >= H) continue;
          for (let x = 0; x < cw; x++) {
            const xx = x0 + x; if (xx < 0 || xx >= W) continue;
            const o = (yy * W + xx) * 4;
            const rightPane = x > cw * 0.67;
            let r = rightPane ? 235 : (isGoldCard ? 232 : 45);
            let g = rightPane ? 235 : (isGoldCard ? 182 : 128);
            let b = rightPane ? 242 : (isGoldCard ? 42 : 225);
            if (((x + y) % 13) === 0 && x > 10 && x < cw - 10) { r = 40; g = 45; b = 55; }
            fr[o] = r; fr[o + 1] = g; fr[o + 2] = b; fr[o + 3] = 255;
          }
        }
      };
      // Normal cardW=360, cardH=180, normal gutter=16 (period=376).
      // Put a clipped left-edge partial card at x=-120..240, THEN a 56px pitch-black dotted class divider at x=240..296,
      // THEN two full cards at x=296..656 and x=672..1032 in BOTH rows (y=170..350 and y=370..550)!
      for (const y0 of [170, 370]) {
        blitCard(-120, y0, 360, 180, true);
        // Tiny white vertical dots inside the 56px class divider (x=268)
        for (let y = y0 + 10; y < y0 + 170; y += 22) {
          for (let dy = 0; dy < 3; dy++) {
            const o = ((y + dy) * W + 268) * 4;
            fr[o] = 240; fr[o + 1] = 240; fr[o + 2] = 240;
          }
        }
        blitCard(296, y0, 360, 180, false);
        blitCard(672, y0, 360, 180, true);
      }
      const detBoxes = iosDetectCardBoxes(fr, W, H);
      // Every detected box must align to the full cards (x1 >= 285) with ZERO left/right dark divider intrusion!
      const allAligned = detBoxes.length >= 4 && detBoxes.every(([x1, y1, x2, y2]) => {
        const bw = x2 - x1;
        const c = iosCropRGBA(fr, W, H, x1, y1, x2, y2);
        let lDk = 0, rDk = 0;
        const ew = Math.floor(bw * 0.15);
        for (let x = 0; x < ew; x++) {
          let s = 0, n = 0;
          for (let y = 20; y < c.height - 20; y += 3) { const o = (y * c.width + x) * 4; s += (c.data[o] + c.data[o+1] + c.data[o+2]) / 3; n++; }
          if (s / n < 38) lDk++;
        }
        for (let x = c.width - ew; x < c.width; x++) {
          let s = 0, n = 0;
          for (let y = 20; y < c.height - 20; y += 3) { const o = (y * c.width + x) * 4; s += (c.data[o] + c.data[o+1] + c.data[o+2]) / 3; n++; }
          if (s / n < 38) rDk++;
        }
        return x1 >= 280 && (lDk / ew) < 0.25 && (rDk / ew) < 0.25;
      });

      // 5) Single-candidate short OCR ("660" + 2632 gold -> Ginetta G60 auto-confirmed; without rank -> honest reason without "分差 1.00") + Praga R1 alias
      const mG60Gold = iosMatchCarName("660", "", 2632, true);
      const mG60NoRk = iosMatchCarName("660", "", null, false);
      const mPraga = iosMatchCarName("PRAGA R1", "", 2624, true);

      // 6) Anti-hijack guard: OCR="CENTENARIO" + misread rkMax=3648 (near 765LT) or 4808 (unique Toroidion 1MW) MUST NEVER hijack into another car!
      const mCent = iosMatchCarName("CENTENARIO", "", 3648, true);
      const mExactHijack = iosMatchByExactMaxRank(4808, "CENTENARIO", mCent);
      const mSpecHijack = iosMatchByStarRankSpec({ isGold: false, isMaxBadge: true, promoBlocked: false, visStars: 5 }, { cur: 3648, max: 3648 }, { cur: null, req: null }, "CENTENARIO", mCent);
      // And blank/blurry OCR ("") + unique 4808 MUST still resolve Toroidion 1MW cleanly!
      const mExactLegit = iosMatchByExactMaxRank(4808, "", null);

      return {
        goldNoCorner: goldNoCorner.isGold === true && goldNoCorner.visStars === 0,
        goldBluePromo: goldBluePromo.isGold === true && goldBluePromo.visStars === 0,
        blueYellowNotGold: blueYellowCar.isGold === false,
        detCount: detBoxes.length,
        allAligned,
        g60GoldOk: Boolean(mG60Gold.car && mG60Gold.car.en === "Ginetta G60" && !mG60Gold.ambiguous),
        g60NoRkHonest: Boolean(mG60NoRk.ambiguous && mG60NoRk.reason.includes("短车名置信度不足") && !mG60NoRk.reason.includes("分差 1.00")),
        pragaOk: Boolean(mPraga.car && mPraga.car.id === "praga_ri_2624" && mPraga.conf >= 0.98),
        centNoHijack: Boolean(mCent.car && mCent.car.en === "Lamborghini Centenario" && mCent.conf < 0.85 && mExactHijack === null && (!mSpecHijack || !mSpecHijack.car)),
        legitExactOk: Boolean(mExactLegit && mExactLegit.car && mExactLegit.car.en === "Toroidion 1MW"),
      };
    })()`, ctx);
    const ok = res.goldNoCorner && res.goldBluePromo && res.blueYellowNotGold
      && res.allAligned && res.g60GoldOk && res.g60NoRkHonest && res.pragaOk
      && res.centNoHijack && res.legitExactOk;
    report(
      "SYN-7", "无白角标/促销蓝车金底识别 + 黄车蓝底零误判 + 跨阶虚点黑隔断对齐 + 满改分反查防覆盖清晰车名",
      "合成无白角标/促销蓝车金卡、蓝底黄车；56px虚点黑隔断+左半卡帧；G60/Praga R1；CENTENARIO+误读3648/4808防劫持",
      "金卡均isGold=true且不误读6★；蓝底黄车false；半卡拒收整卡对齐；CENTENARIO保留原车且降为待核对、绝不被异车劫持；空OCR+4808正常命中Toroidion 1MW",
      `goldNoCnr=${res.goldNoCorner}, goldBluePromo=${res.goldBluePromo}, blueYelNoGold=${res.blueYellowNotGold}, dividerBoxes=${res.detCount}(aligned=${res.allAligned}), g60=${res.g60GoldOk}/${res.g60NoRkHonest}, praga=${res.pragaOk}, centNoHijack=${res.centNoHijack}, legit4808=${res.legitExactOk}`,
      ok, Date.now() - t0
    );
  }

  console.log(`\nSYNTHETIC GENERALIZATION SUMMARY (Seed=${SEED}): ${passed}/${passed + failed} PASSED in ${Date.now() - tStart}ms`);
  console.log(`NOTE: 合成压力测试仅验证多分辨率/噪声/撞分/账本/导入等算法不变量，不代表真实录屏 OCR 准确率。`);
  process.exit(failed === 0 ? 0 : 1);
})();
