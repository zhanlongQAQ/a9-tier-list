// [Layer: Scanner L2 - Vision & Evidence Extraction] Card grid detection, HSV visuals, digit CC OCR, name canvas prep, fingerprints
// ---------------- iOS SCREENSHOT & SCREEN-RECORDING SCANNER ----------------
const iosScanState = {
  items: [], // { obsId, uid, id, sourceLabel, car, candidates, ambiguous, rawName, matchConf, owned, isKeyLocked, promoBlocked, stars, ms, starSource, starNote, fieldConf, curRank, starMaxRank, bpCur, bpReq, checked, needsReview, thumb }
  rawUnmatched: [],        // 非破坏性保留原始未匹配观测与缩略图证据，去重仅派生视图
  unmatchedMergeDupes: [], // 路径1：未匹配对未匹配确证重复归档（有界可恢复）
  prunedDupes: [],         // 合并视图：路径1 + 路径2 全部确证重复记录（可展开核查并一键恢复）
  overflowDupeCount: 0,    // 超出归档上限(200)的重复计数，保证账本总数精确且防内存膨胀
  ledger: null,            // 统一账本计数 { totalObservations, matchedFrameMerges, confirmed, review, lowq, archivedDupes, overflowDupes }
  restoredUids: new Set(),
  lowQExpanded: true,      // 默认展开低清/待确认，且重渲染保持用户展开/折叠状态
  dupesExpanded: false,
  gapExpanded: false,
  filter: "all",
  running: false,
  aborted: false,
  abortListeners: new Set(),
  ocrWorker: null,
  ocrOffline: false,
  disableOcrCache: false,  // 支持 Cache ON/OFF 对照验证与安全回退
  digitTmplsNorm: null,
  carMatchIndex: null,
  lastRunStats: null,
};


function iosNormKey(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function iosOcrFuzzyKey(s) {
  return iosNormKey(s).replace(/[501lb2]/g, ch => ({ "5": "s", "0": "o", "1": "i", "l": "i", "8": "b", "2": "z" }[ch] || ch)).replace(/8/g, "b");
}

function iosRgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const mx = rn > gn ? (rn > bn ? rn : bn) : (gn > bn ? gn : bn);
  const mn = rn < gn ? (rn < bn ? rn : bn) : (gn < bn ? gn : bn);
  const df = mx - mn;
  let h = 0;
  if (df > 1e-6) {
    if (mx === rn) h = (60 * ((gn - bn) / df) + 360) % 360;
    else if (mx === gn) h = (60 * ((bn - rn) / df) + 120) % 360;
    else h = (60 * ((rn - gn) / df) + 240) % 360;
  }
  const s = mx > 1e-6 ? df / mx : 0;
  return [h, s, mx];
}

function iosPercentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = Float32Array.from(arr).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function iosFindDarkRuns(profile, thresh, minLen) {
  const runs = [];
  let start = -1, prev = -1;
  for (let i = 0; i < profile.length; i++) {
    if (profile[i] < thresh) {
      if (start < 0) { start = prev = i; }
      else if (i > prev + 2) {
        if (prev - start + 1 >= minLen) runs.push([start, prev]);
        start = prev = i;
      } else {
        prev = i;
      }
    }
  }
  if (start >= 0 && prev - start + 1 >= minLen) runs.push([start, prev]);
  return runs;
}

function iosLooksLikeGarageCard(cardImg) {
  const { data, width: w, height: h } = cardImg;
  if (w < 120 || h < 55) return false;
  // 1) 整卡亮度与方差校验：过滤纯白/纯灰/纯黑/渐变色块等非车库图，同时兼容金车/满星/R级红底/暗底缺钥匙车
  let sum = 0, sumSq = 0, cnt = 0;
  for (let y = 4; y < h - 4; y += 3) {
    for (let x = 4; x < w - 4; x += 3) {
      const o = (y * w + x) * 4;
      const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      sum += lum; sumSq += lum * lum; cnt++;
    }
  }
  if (cnt < 30) return false;
  const mean = sum / cnt;
  const std = Math.sqrt(Math.max(0, sumSq / cnt - mean * mean));
  if (mean < 22 || std < 18) return false;

  // 2) 边缘梯度密度校验（真实游戏车卡包含车体/文字/边框，梯度显著高于纯色或平滑渐变）
  let edgeHits = 0, edgeTot = 0;
  for (let y = 4; y < h - 4; y += 3) {
    for (let x = 4; x < w - 6; x += 3) {
      const o1 = (y * w + x) * 4;
      const o2 = (y * w + x + 2) * 4;
      const d = Math.abs(data[o1] - data[o2]) + Math.abs(data[o1 + 1] - data[o2 + 1]) + Math.abs(data[o1 + 2] - data[o2 + 2]);
      if (d > 42) edgeHits++;
      edgeTot++;
    }
  }
  return (edgeHits / Math.max(1, edgeTot)) >= 0.05;
}

function iosDetectCardBoxes(rgba, W, H) {
  if (!rgba || W < 320 || H < 180 || W < H * 1.15) return [];
  const yStart = Math.floor(H * 0.22);
  const yEnd = Math.floor(H * 0.99);
  const xStart = Math.floor(W * 0.04);
  const xEnd = Math.floor(W * 0.94);
  const xStep = Math.max(1, Math.floor((xEnd - xStart) / 160));
  const rowProf = new Float32Array(Math.max(1, yEnd - yStart));
  const rowSample = [];
  for (let y = yStart; y < yEnd; y++) {
    rowSample.length = 0;
    for (let x = xStart; x < xEnd; x += xStep) {
      const off = (y * W + x) * 4;
      rowSample.push((rgba[off] + rgba[off + 1] + rgba[off + 2]) / 3);
    }
    rowSample.sort((a, b) => a - b);
    // 按宽向 90 分位取值：即使同排大部分是暗底缺钥匙车，也能精准贴合卡片顶部星级边沿（不切掉顶行黄星）
    rowProf[y - yStart] = rowSample[Math.min(rowSample.length - 1, Math.floor(rowSample.length * 0.90))] || 0;
  }
  // 使用 p10（1566×720 暗行缝仅占 16.9% 高度，p18 会落进亮卡片导致误杀亮帧！）
  const p10 = iosPercentile(rowProf, 10);
  const p82 = iosPercentile(rowProf, 82);
  if (p10 > 65.0 || (p82 - p10) < 20.0) return [];

  const threshY = Math.min(56.0, p10 + 20.0);
  const rawRuns = iosFindDarkRuns(rowProf, threshY, Math.max(4, Math.floor(H * 0.012)));
  const hRuns = rawRuns.map(([s, e]) => [s + yStart, e + yStart]);

  let bands = [];
  if (hRuns.length >= 2) {
    const pts = hRuns.concat([[yEnd, yEnd]]);
    for (let i = 0; i < hRuns.length; i++) {
      const b1 = hRuns[i][1] + 1;
      const b2 = pts[i + 1][0] - 1;
      const bh = b2 - b1;
      if (bh >= Math.floor(H * 0.22) && bh <= Math.floor(H * 0.40)) {
        let bandSum = 0, bandCnt = 0;
        for (let yy = b1; yy < b2; yy++) {
          const ri = yy - yStart;
          if (ri >= 0 && ri < rowProf.length) { bandSum += rowProf[ri]; bandCnt++; }
        }
        if (bandCnt > 0 && (bandSum / bandCnt) - p10 >= 18.0) bands.push([b1, b2 - 1]);
      }
    }
  }
  if (!bands.length) return [];
  bands = bands.slice(0, 2);

  const cardH = Math.round(bands.reduce((acc, b) => acc + (b[1] - b[0]), 0) / bands.length);
  const estCardW = cardH * 2.005;
  const estPeriod = cardH * 2.092;

  const gutterScore = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    let jt = 0;
    for (const [b1, b2] of bands) {
      const y0 = b1 + 6, y1 = Math.max(y0 + 1, b2 - 6);
      let s = 0;
      for (let y = y0; y < y1; y++) { const o = (y * W + x) * 4; s += rgba[o] + rgba[o + 1] + rgba[o + 2]; }
      const m = s / ((y1 - y0) * 3);
      if (m > jt) jt = m;
    }
    gutterScore[x] = jt >= 48 ? 0 : (48 - jt);
  }

  let bestScore = -1, bestPhase = 0, bestPeriod = estPeriod;
  const gutterW = Math.max(6, Math.round(cardH * 0.080));
  const halfGw = Math.floor(gutterW / 2);
  for (let pi = 0; pi < 17; pi++) {
    const pDelta = -0.04 + (0.08 * pi) / 16;
    const per = estPeriod * (1 + pDelta);
    for (let ph = 0; ph < per; ph += 2.0) {
      let sc = 0, cnt = 0;
      for (let x = ph; x < W; x += per) {
        const gx = Math.round(x);
        const x0 = Math.max(0, gx - halfGw);
        const x1 = Math.min(W, gx + halfGw + 1);
        let s = 0;
        for (let k = x0; k < x1; k++) s += gutterScore[k];
        sc += s / Math.max(1, x1 - x0);
        cnt++;
      }
      if (cnt < 2) continue;
      sc /= cnt;
      if (sc > bestScore) { bestScore = sc; bestPhase = ph; bestPeriod = per; }
    }
  }
  if (bestScore < 10.0) return [];

  const gutters = [];
  for (let x = bestPhase; x < W + bestPeriod; x += bestPeriod) gutters.push(x);
  const boxes = [];
  const halfG = gutterW / 2;
  const colSample = [];
  for (const [b1, b2] of bands) {
    const bh = b2 - b1;
    const cy0 = b1 + Math.floor(bh * 0.12);
    const cy1 = Math.max(cy0 + 1, b2 - Math.floor(bh * 0.12));
    // 预计算本行每列 80 分位亮度：跨阶暗竖隔断（含极细白虚点）恒 < 38，真实暗底未拥有车卡因含性能分框/车身恒 > 50
    const colP80 = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      colSample.length = 0;
      for (let y = cy0; y < cy1; y += 2) {
        const o = (y * W + x) * 4;
        colSample.push((rgba[o] + rgba[o + 1] + rgba[o + 2]) / 3);
      }
      colSample.sort((a, b) => a - b);
      colP80[x] = colSample[Math.min(colSample.length - 1, Math.floor(colSample.length * 0.80))] || 0;
    }
    const bandDarkFrac = (xA, xB) => {
      const s = Math.max(0, xA), e = Math.min(W, xB);
      if (e <= s) return 1;
      let dk = 0;
      for (let x = s; x < e; x++) if (colP80[x] < 38) dk++;
      return dk / (e - s);
    };
    const bandBoxes = [];
    for (let i = 0; i < gutters.length - 1; i++) {
      let cx1 = Math.round(gutters[i] + halfG);
      let cx2 = Math.round(gutters[i + 1] - halfG);
      const cw = cx2 - cx1;
      if (cx1 < 2 || cx2 > W - 2 || cw < Math.floor(estCardW * 0.88)) continue;

      // 跨阶宽黑隔断（D|C|B|A|S|R）会打断全局固定周期导致左右偏移 ~15%：自动向亮边对齐或丢弃已出屏半卡
      const edgeW = Math.max(8, Math.floor(cw * 0.20));
      let lDk = bandDarkFrac(cx1, cx1 + edgeW);
      let rDk = bandDarkFrac(cx2 - edgeW, cx2);
      if (lDk >= 0.40 && rDk >= 0.40) continue;
      if (lDk >= 0.40 && rDk < 0.25) {
        const maxScan = Math.min(W - cw - 2, cx1 + Math.floor(cw * 0.30));
        let found = -1;
        for (let x = cx1; x <= maxScan; x++) {
          if (x + 3 < W && colP80[x] >= 44 && colP80[x + 1] >= 44 && colP80[x + 2] >= 44 && colP80[x + 3] >= 44) {
            found = x; break;
          }
        }
        if (found < 0 || found + cw > W - 2) continue;
        cx1 = found;
        cx2 = found + cw;
        lDk = bandDarkFrac(cx1, cx1 + edgeW);
        rDk = bandDarkFrac(cx2 - edgeW, cx2);
        if (lDk >= 0.30 || rDk >= 0.30) continue;
      } else if (rDk >= 0.40 && lDk < 0.25) {
        const minScan = Math.max(cw + 2, cx2 - Math.floor(cw * 0.30));
        let found = -1;
        for (let x = cx2 - 1; x >= minScan; x--) {
          if (x - 3 >= 0 && colP80[x] >= 44 && colP80[x - 1] >= 44 && colP80[x - 2] >= 44 && colP80[x - 3] >= 44) {
            found = x + 1; break;
          }
        }
        if (found < 0 || found - cw < 2) continue;
        cx2 = found;
        cx1 = found - cw;
        lDk = bandDarkFrac(cx1, cx1 + edgeW);
        rDk = bandDarkFrac(cx2 - edgeW, cx2);
        if (lDk >= 0.30 || rDk >= 0.30) continue;
      }

      const dupOverlap = bandBoxes.some(pb => {
        const ov = Math.min(pb[2], cx2) - Math.max(pb[0], cx1);
        return ov > cw * 0.50;
      });
      if (dupOverlap) continue;
      const cardImg = iosCropRGBA(rgba, W, H, cx1, b1, cx2, b2);
      if (iosLooksLikeGarageCard(cardImg)) {
        const b = [cx1, b1, cx2, b2];
        bandBoxes.push(b);
        boxes.push(b);
      }
    }
  }
  return boxes;
}

function iosCropRGBA(rgba, W, H, x1, y1, x2, y2) {
  const cw = Math.max(1, x2 - x1), ch = Math.max(1, y2 - y1);
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((y1 + y) * W + x1) * 4;
    out.set(rgba.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return { data: out, width: cw, height: ch };
}

function iosResizeRGBA(src, dstW, dstH) {
  const { data, width: sw, height: sh } = src;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const sxRatio = sw / dstW, syRatio = sh / dstH;
  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.min(sh - 1, Math.max(0, (dy + 0.5) * syRatio - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(sh - 1, y0 + 1), fy = sy - y0;
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.min(sw - 1, Math.max(0, (dx + 0.5) * sxRatio - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(sw - 1, x0 + 1), fx = sx - x0;
      const o00 = (y0 * sw + x0) * 4, o10 = (y0 * sw + x1) * 4;
      const o01 = (y1 * sw + x0) * 4, o11 = (y1 * sw + x1) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const doff = (dy * dstW + dx) * 4;
      out[doff] = data[o00] * w00 + data[o10] * w10 + data[o01] * w01 + data[o11] * w11;
      out[doff + 1] = data[o00 + 1] * w00 + data[o10 + 1] * w10 + data[o01 + 1] * w01 + data[o11 + 1] * w11;
      out[doff + 2] = data[o00 + 2] * w00 + data[o10 + 2] * w10 + data[o01 + 2] * w01 + data[o11 + 2] * w11;
      out[doff + 3] = 255;
    }
  }
  return { data: out, width: dstW, height: dstH };
}

function iosAnalyzeCardVisuals(cardImg) {
  const { data, width: w, height: h } = cardImg;
  // 1) 性能分白框亮度 + 卡片主背景色（兼容蓝底、R级红底、金车橙金底）
  const rx0 = Math.floor(w * 0.05), rx1 = Math.floor(w * 0.38);
  const ry0 = Math.floor(h * 0.18), ry1 = Math.floor(h * 0.32);
  let whCnt = 0, whTot = 0;
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const o = (y * w + x) * 4;
      if (data[o] > 175 && data[o + 1] > 175 && data[o + 2] > 175) whCnt++;
      whTot++;
    }
  }
  const whiteRatio = whCnt / Math.max(1, whTot);

  const bx0 = Math.floor(w * 0.03), bx1 = Math.floor(w * 0.62);
  const by0 = Math.floor(h * 0.30), by1 = Math.floor(h * 0.86);
  let blCnt = 0, redCnt = 0, goldCnt = 0, bgTot = 0;
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      const o = (y * w + x) * 4;
      const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
      if (hh >= 190 && hh <= 230 && ss >= 0.45 && vv >= 0.38) blCnt++;
      if ((hh >= 348 || hh <= 14) && ss >= 0.48 && vv >= 0.40) redCnt++;
      if (hh >= 28 && hh <= 56 && ss >= 0.52 && vv >= 0.58) goldCnt++;
      bgTot++;
    }
  }
  const blueRatio = blCnt / Math.max(1, bgTot);
  const redRatio = redCnt / Math.max(1, bgTot);
  const goldRatio = goldCnt / Math.max(1, bgTot);

  // 2) 右下角「最高」标区 + 顶右/中右纯背景金底联合校验（同时兼容车库白角标版与无白角标/燃料条/促销遮挡金车）
  const brx0 = Math.floor(w * 0.72), brx1 = Math.floor(w * 0.96);
  const bry0 = Math.floor(h * 0.82), bry1 = Math.floor(h * 0.95);
  let brYelCnt = 0, brWhCnt = 0, brTot = 0;
  for (let y = bry0; y < bry1; y++) {
    for (let x = brx0; x < brx1; x++) {
      const o = (y * w + x) * 4;
      const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
      if (hh >= 42 && hh <= 66 && ss >= 0.55 && vv >= 0.70) brYelCnt++;
      if (ss <= 0.20 && vv >= 0.80) brWhCnt++;
      brTot++;
    }
  }
  const brYel = brYelCnt / Math.max(1, brTot);
  const brWh = brWhCnt / Math.max(1, brTot);

  // 顶右纯背景条(x=0.32..0.64, y=0.03..0.18，不被星级/促销横幅/车身遮挡) + 车身右侧背景条(x=0.54..0.65, y=0.18..0.85)
  let topGoldCnt = 0, topBlueCnt = 0, topRedCnt = 0, topTot = 0;
  for (let y = Math.floor(h * 0.03); y < Math.floor(h * 0.18); y++) {
    for (let x = Math.floor(w * 0.32); x < Math.floor(w * 0.64); x++) {
      const o = (y * w + x) * 4;
      const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
      if (hh >= 26 && hh <= 58 && ss >= 0.48 && vv >= 0.52) topGoldCnt++;
      if (hh >= 190 && hh <= 235 && ss >= 0.38 && vv >= 0.32) topBlueCnt++;
      if ((hh >= 345 || hh <= 14) && ss >= 0.45 && vv >= 0.38) topRedCnt++;
      topTot++;
    }
  }
  let midGoldCnt = 0, midTot = 0;
  for (let y = Math.floor(h * 0.18); y < Math.floor(h * 0.85); y++) {
    for (let x = Math.floor(w * 0.54); x < Math.floor(w * 0.65); x++) {
      const o = (y * w + x) * 4;
      const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
      if (hh >= 26 && hh <= 58 && ss >= 0.48 && vv >= 0.52) midGoldCnt++;
      midTot++;
    }
  }
  const topGoldRatio = topGoldCnt / Math.max(1, topTot);
  const topBlueRatio = topBlueCnt / Math.max(1, topTot);
  const topRedRatio = topRedCnt / Math.max(1, topTot);
  const midGoldRatio = midGoldCnt / Math.max(1, midTot);

  const isGoldBackdrop = goldRatio >= 0.20 && topGoldRatio >= 0.35 && midGoldRatio >= 0.18 && topBlueRatio < 0.06 && topRedRatio < 0.06 && brYel < 0.10;
  const isRClassGold = redRatio >= 0.18 && goldRatio >= 0.08 && brWh >= 0.25;
  const isGold = (goldRatio >= 0.20 && brWh >= 0.25) || isGoldBackdrop || isRClassGold;
  const isMaxBadge = !isGold && brYel >= 0.13;
  const coloredBg = Math.max(blueRatio, redRatio, goldRatio);

  // 3) 6 槽位黄星精准计数（金车亮金底本身落在黄星色域内，已确证金车时跳过防把 3★~5★ 金车误读成 6★）
  let visStars = 0;
  if (!isGold) {
    const sy0 = Math.floor(h * 0.03), sy1 = Math.floor(h * 0.15);
    const slotStart = 0.022, slotPitch = 0.0405, slotW = 0.036;
    const minPx = Math.max(6, Math.round((sy1 - sy0) * (w * slotW) * 0.065));
    for (let k = 0; k < 6; k++) {
      const sx0 = Math.max(0, Math.round(w * (slotStart + k * slotPitch)));
      const sx1 = Math.min(w, Math.round(w * (slotStart + k * slotPitch + slotW)));
      let yCnt = 0;
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const o = (y * w + x) * 4;
          const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
          if (hh >= 24 && hh <= 66 && ss >= 0.28 && vv >= 0.30) yCnt++;
        }
      }
      if (yCnt >= minPx) visStars = k + 1;
      else break;
    }
  }

  // 4) 严格洋红色促销横幅检测（实测洋红条 H≈341°, B-G≈+58；排除 R 级深红底渐变 H≈350°..4° 且可见黄星）
  const px0 = Math.floor(w * 0.02), px1 = Math.floor(w * 0.56);
  const py0 = Math.floor(h * 0.02), py1 = Math.floor(h * 0.17);
  let pCnt = 0, pTot = 0;
  for (let y = py0; y < py1; y++) {
    for (let x = px0; x < px1; x++) {
      const o = (y * w + x) * 4;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      const [hh, ss, vv] = iosRgbToHsv(r, g, b);
      if (hh >= 320 && hh <= 347 && ss >= 0.50 && vv >= 0.50 && (b - g) >= 32) pCnt++;
      pTot++;
    }
  }
  const promoBlocked = (pCnt / Math.max(1, pTot)) >= 0.20 && !(redRatio >= 0.22 && visStars >= 1);
  if (promoBlocked) visStars = 0;

  // 5) 缺钥匙圆环检测与综合拥有状态判断
  const kx0 = Math.floor(w * 0.40), kx1 = Math.floor(w * 0.58);
  const ky0 = Math.floor(h * 0.22), ky1 = Math.floor(h * 0.64);
  let kCnt = 0, kTot = 0;
  for (let y = ky0; y < ky1; y++) {
    for (let x = kx0; x < kx1; x++) {
      const o = (y * w + x) * 4;
      if (data[o] > 190 && data[o + 1] > 190 && data[o + 2] > 190) kCnt++;
      kTot++;
    }
  }
  const keyRatio = kCnt / Math.max(1, kTot);

  let owned = isGold || isMaxBadge || whiteRatio >= 0.14 || (coloredBg >= 0.20 && whiteRatio >= 0.07);
  const isKeyLocked = !owned && keyRatio >= 0.055;
  // 缺钥匙暗卡的星级会被游戏压暗（V≈0.22~0.30），若标准阈值未检出黄星则用暗星阈值补测一次
  if (isKeyLocked && !promoBlocked && visStars === 0) {
    const sy0 = Math.floor(h * 0.03), sy1 = Math.floor(h * 0.15);
    const slotStart = 0.022, slotPitch = 0.0405, slotW = 0.036;
    const minPx = Math.max(6, Math.round((sy1 - sy0) * (w * slotW) * 0.065));
    for (let k = 0; k < 6; k++) {
      const sx0 = Math.max(0, Math.round(w * (slotStart + k * slotPitch)));
      const sx1 = Math.min(w, Math.round(w * (slotStart + k * slotPitch + slotW)));
      let yCnt = 0;
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const o = (y * w + x) * 4;
          const [hh, ss, vv] = iosRgbToHsv(data[o], data[o + 1], data[o + 2]);
          if (hh >= 24 && hh <= 66 && ss >= 0.24 && vv >= 0.21) yCnt++;
        }
      }
      if (yCnt >= minPx) visStars = k + 1;
      else break;
    }
  }
  // 非钥匙车只要有 >=1 颗黄星且无钥匙圆环，必为已拥有（兼容特殊暗色/紫色卡底如 Lotus E-R9）
  if (!owned && !isKeyLocked && !promoBlocked && visStars >= 1 && keyRatio < 0.045) {
    owned = true;
  }

  return { owned, isGold, isMaxBadge, isKeyLocked, promoBlocked, visStars, whiteRatio, blueRatio, redRatio, goldRatio, topGoldRatio, midGoldRatio, coloredBg, keyRatio };
}

function iosGetDigitTemplates() {
  if (iosScanState.digitTmplsNorm) return iosScanState.digitTmplsNorm;
  const raw = RAW_DATA.digit_tmpls;
  if (!raw || !raw.glyphs) return null;
  const norm = { w: raw.w, h: raw.h, glyphs: {} };
  for (const [ch, arr] of Object.entries(raw.glyphs)) {
    const v = Float32Array.from(arr);
    let mean = 0;
    for (let i = 0; i < v.length; i++) mean += v[i];
    mean /= v.length;
    let sq = 0;
    for (let i = 0; i < v.length; i++) { v[i] -= mean; sq += v[i] * v[i]; }
    const nrm = Math.sqrt(sq) || 1;
    for (let i = 0; i < v.length; i++) v[i] /= nrm;
    norm.glyphs[ch] = v;
  }
  iosScanState.digitTmplsNorm = norm;
  return norm;
}

function iosLabelCC(mask, w, h) {
  const lbl = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const comps = [];
  let cid = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!mask[idx] || lbl[idx]) continue;
      cid++;
      let qh = 0, qt = 0;
      queue[qt++] = idx;
      lbl[idx] = cid;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (qh < qt) {
        const cur = queue[qh++];
        const cx = cur % w, cy = (cur - cx) / w;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (cx > 0 && mask[cur - 1] && !lbl[cur - 1]) { lbl[cur - 1] = cid; queue[qt++] = cur - 1; }
        if (cx + 1 < w && mask[cur + 1] && !lbl[cur + 1]) { lbl[cur + 1] = cid; queue[qt++] = cur + 1; }
        if (cy > 0 && mask[cur - w] && !lbl[cur - w]) { lbl[cur - w] = cid; queue[qt++] = cur - w; }
        if (cy + 1 < h && mask[cur + w] && !lbl[cur + w]) { lbl[cur + w] = cid; queue[qt++] = cur + w; }
      }
      comps.push({ id: cid, minX, maxX, minY, maxY, bw: maxX - minX + 1, bh: maxY - minY + 1 });
    }
  }
  return { lbl, comps };
}

function iosRemoveBorderCC(gray, w, h, thr) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) if (gray[i] < thr) mask[i] = 1;
  const { lbl, comps } = iosLabelCC(mask, w, h);
  if (!comps.length) return gray;
  const kill = new Uint8Array(comps.length + 1);
  for (const c of comps) {
    const touchesRight = c.maxX >= w - 3;
    const touchesTB = c.minY <= 2 || c.maxY >= h - 3;
    if (c.bw > w * 0.45 || (touchesRight && c.bw <= 18 && c.bh > h * 0.50) || (touchesTB && c.bh <= 9 && c.bw > w * 0.22)) {
      kill[c.id] = 1;
    }
  }
  const out = Uint8Array.from(gray);
  for (let i = 0; i < out.length; i++) if (lbl[i] && kill[lbl[i]]) out[i] = 255;
  return out;
}

function iosDecodeGrayDigits(gray, w, h, thr, dropLeftEdge, minScore) {
  const tmpls = iosGetDigitTemplates();
  if (!tmpls) return "";
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) if (gray[i] < thr) mask[i] = 1;
  const { comps } = iosLabelCC(mask, w, h);
  const boxes = [];
  for (const c of comps) {
    if (dropLeftEdge && c.minX === 0) continue;
    // 排除进度条竖直边界细条（比正常数字 '1' 更细长，宽高比 < 0.215）
    if (dropLeftEdge && (c.bw / Math.max(1, c.bh)) < 0.215) continue;
    if (c.bw >= 4 && c.bh >= 10) boxes.push(c);
  }
  if (!boxes.length) return "";
  let maxH = 0;
  for (const b of boxes) if (b.bh > maxH) maxH = b.bh;
  const hRatio = dropLeftEdge ? 0.62 : 0.52;
  const keep = boxes.filter(b => b.bh >= maxH * hRatio && b.bw <= maxH * 1.4).sort((a, b) => a.minX - b.minX);
  const tw = tmpls.w, th = tmpls.h;
  const vec = new Float32Array(tw * th);
  let out = "";
  for (const b of keep) {
    const bw = b.bw, bh = b.bh;
    let mean = 0;
    for (let dy = 0; dy < th; dy++) {
      const sy = Math.min(bh - 1, Math.max(0, (dy + 0.5) * (bh / th) - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(bh - 1, y0 + 1), fy = sy - y0;
      for (let dx = 0; dx < tw; dx++) {
        const sx = Math.min(bw - 1, Math.max(0, (dx + 0.5) * (bw / tw) - 0.5));
        const x0 = Math.floor(sx), x1 = Math.min(bw - 1, x0 + 1), fx = sx - x0;
        const v00 = 255 - gray[(b.minY + y0) * w + (b.minX + x0)];
        const v10 = 255 - gray[(b.minY + y0) * w + (b.minX + x1)];
        const v01 = 255 - gray[(b.minY + y1) * w + (b.minX + x0)];
        const v11 = 255 - gray[(b.minY + y1) * w + (b.minX + x1)];
        const val = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
        vec[dy * tw + dx] = val;
        mean += val;
      }
    }
    mean /= vec.length;
    let sq = 0;
    for (let i = 0; i < vec.length; i++) { vec[i] -= mean; sq += vec[i] * vec[i]; }
    const nrm = Math.sqrt(sq);
    if (nrm <= 1e-6) continue;
    for (let i = 0; i < vec.length; i++) vec[i] /= nrm;
    let bestCh = "", bestSc = -1;
    for (const [ch, tv] of Object.entries(tmpls.glyphs)) {
      let dot = 0;
      for (let i = 0; i < vec.length; i++) dot += vec[i] * tv[i];
      if (dot > bestSc) { bestSc = dot; bestCh = ch; }
    }
    if (bestSc >= minScore) out += bestCh;
  }
  return out;
}

function iosReadRankFromRGBA(cardImg, isGoldHint) {
  const { data, width: w, height: h } = cardImg;
  const cr = iosCropRGBA(data, w, h, Math.floor(w * 0.055), Math.floor(h * 0.148), Math.floor(w * 0.405), Math.floor(h * 0.318));
  const up = iosResizeRGBA(cr, cr.width * 3, cr.height * 3);
  const iw = up.width, ih = up.height, ud = up.data;
  const V = new Float32Array(iw * ih), S = new Float32Array(iw * ih), H = new Float32Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) {
    const [hh, ss, vv] = iosRgbToHsv(ud[i * 4], ud[i * 4 + 1], ud[i * 4 + 2]);
    H[i] = hh; S[i] = ss; V[i] = vv;
  }
  const midVals = [], midSats = [];
  let midGoldPx = 0, midTotPx = 0;
  for (let y = Math.floor(ih * 0.30); y < Math.floor(ih * 0.75); y++) {
    for (let x = Math.floor(iw * 0.10); x < Math.floor(iw * 0.85); x++) {
      const idx = y * iw + x;
      midVals.push(V[idx]);
      midSats.push(S[idx]);
      if (H[idx] >= 24 && H[idx] <= 62 && S[idx] >= 0.42 && V[idx] >= 0.48) midGoldPx++;
      midTotPx++;
    }
  }
  const medV = iosPercentile(midVals, 50), medS = iosPercentile(midSats, 50);
  const midGoldFrac = midGoldPx / Math.max(1, midTotPx);
  // 金车专用分支：必须明确是金车（或未传 hint 时色相确为金黄 H∈[24°,62°]），严禁误伤高饱和蓝卡/红卡导致吞掉 "/上限分"！
  const looksGoldBox = isGoldHint === true || (isGoldHint === undefined && midGoldFrac >= 0.42 && medS >= 0.45 && medV >= 0.52);
  if (looksGoldBox) {
    const gCr = iosCropRGBA(data, w, h, Math.floor(w * 0.055), Math.floor(h * 0.148), Math.floor(w * 0.285), Math.floor(h * 0.318));
    const gUp = iosResizeRGBA(gCr, gCr.width * 3, gCr.height * 3);
    const giw = gUp.width, gih = gUp.height, gud = gUp.data;
    const gScore = new Float32Array(giw * gih);
    for (let i = 0; i < giw * gih; i++) {
      const [, ss, vv] = iosRgbToHsv(gud[i * 4], gud[i * 4 + 1], gud[i * 4 + 2]);
      gScore[i] = vv - 0.90 * ss;
    }
    const glo = iosPercentile(gScore, 55), ghi = Math.max(iosPercentile(gScore, 97), 0.45);
    const gden = Math.max(ghi - glo, 0.15);
    let gg = new Uint8Array(giw * gih);
    for (let i = 0; i < giw * gih; i++) {
      let n = (gScore[i] - glo) / gden;
      if (n < 0) n = 0; else if (n > 1) n = 1;
      gg[i] = Math.round(255 * (1 - n));
    }
    gg = iosRemoveBorderCC(gg, giw, gih, 165);
    const gRaw = iosDecodeGrayDigits(gg, giw, gih, 155, false, 0.56);
    if (!gRaw.includes("/")) {
      const gm1 = gRaw.match(/(\d{4})/);
      if (gm1) {
        const v = parseInt(gm1[1], 10);
        if (v >= 900 && v <= 6500) return { cur: v, max: v, raw: gRaw };
      }
    }
  }
  let g, gw = iw, gh = ih;
  if (medV > 0.65 && medS < 0.45) {
    const boxRows = [];
    for (let y = 0; y < ih; y++) {
      let wh = 0;
      for (let x = 0; x < iw; x++) if (V[y * iw + x] > 0.65) wh++;
      if (wh / iw > 0.40) boxRows.push(y);
    }
    const r0 = boxRows.length >= 10 ? boxRows[0] + 2 : 0;
    const r1 = boxRows.length >= 10 ? boxRows[boxRows.length - 1] - 1 : ih;
    gh = Math.max(1, r1 - r0);
    g = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const val = ((V[(r0 + y) * iw + x] - 0.25) / 0.50) * 255;
        g[y * gw + x] = val < 0 ? 0 : (val > 255 ? 255 : val);
      }
    }
  } else {
    const score = new Float32Array(iw * ih);
    for (let i = 0; i < iw * ih; i++) {
      const pink = H[i] >= 315 && H[i] <= 355 && S[i] >= 0.35;
      score[i] = pink ? 0 : V[i] * (1 - 0.5 * S[i]);
    }
    const lo = iosPercentile(score, 52), hi = iosPercentile(score, 97);
    const denom = Math.max(hi - lo, 0.12);
    g = new Uint8Array(iw * ih);
    for (let i = 0; i < iw * ih; i++) {
      let n = (score[i] - lo) / denom;
      if (n < 0) n = 0; else if (n > 1) n = 1;
      g[i] = Math.round(255 * (1 - n));
    }
  }
  g = iosRemoveBorderCC(g, gw, gh, 175);
  let raw = iosDecodeGrayDigits(g, gw, gh, 165, false, 0.58);
  const parsePair = (txt) => {
    const m = txt.match(/(\d{3,4})\/(\d{3,4})/);
    if (m) {
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a >= 400 && a <= 6500 && b >= 800 && b <= 6500 && a <= b + 50) return { cur: a, max: b, raw: txt };
    }
    // 斜杠 "/" 被压缩吞掉导致两个 4 位数紧挨在一起（如 26552884）时安全拆回 cur/max
    const m2 = txt.match(/(\d{4})\D{0,2}(\d{4})/);
    if (m2) {
      const a = parseInt(m2[1], 10), b = parseInt(m2[2], 10);
      if (a >= 800 && a <= 6500 && b >= 800 && b <= 6500 && a <= b + 50) return { cur: a, max: b, raw: txt };
    }
    return null;
  };
  const pair1 = parsePair(raw);
  if (pair1) return pair1;
  // 若首次未读出完整 cur/max，放宽一次阈值尝试挽回发淡的 "/" 与右半段星级上限分
  if (!looksGoldBox) {
    const rawSoft = iosDecodeGrayDigits(g, gw, gh, 150, false, 0.52);
    const pair2 = parsePair(rawSoft);
    if (pair2) return pair2;
  }
  // 兼容金车单性能分显示：严禁在含 "/" 的残缺双分数或非金车右半段仍有明显墨迹（如 2,655/2,884 漏读后半段）时把当前分误当上限分！
  if (!raw.includes("/")) {
    const m1 = raw.match(/(\d{4})/);
    if (m1) {
      const v = parseInt(m1[1], 10);
      if (v >= 900 && v <= 6500) {
        if (!looksGoldBox) {
          let rightDark = 0, rightTotal = 0;
          const xStart = Math.floor(gw * 0.56);
          for (let y = Math.floor(gh * 0.15); y < Math.floor(gh * 0.85); y++) {
            for (let x = xStart; x < Math.floor(gw * 0.94); x++) {
              rightTotal++;
              if (g[y * gw + x] < 165) rightDark++;
            }
          }
          if (rightTotal > 0 && rightDark / rightTotal >= 0.045) {
            return { cur: v, max: null, raw };
          }
        }
        return { cur: v, max: v, raw };
      }
    }
  }
  return { cur: null, max: null, raw };
}

function iosReadBpFromRGBA(cardImg) {
  const { data, width: w, height: h } = cardImg;
  const cr = iosCropRGBA(data, w, h, Math.floor(w * 0.780), Math.floor(h * 0.822), Math.floor(w * 0.955), Math.floor(h * 0.942));
  const up = iosResizeRGBA(cr, cr.width * 3, cr.height * 3);
  const iw = up.width, ih = up.height, ud = up.data;
  const score = new Float32Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) {
    const [, ss, vv] = iosRgbToHsv(ud[i * 4], ud[i * 4 + 1], ud[i * 4 + 2]);
    score[i] = vv - 0.90 * ss;
  }
  const lo = iosPercentile(score, 55), hi = Math.max(iosPercentile(score, 97), 0.35);
  const denom = Math.max(hi - lo, 0.15);
  let g = new Uint8Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) {
    let n = (score[i] - lo) / denom;
    if (n < 0) n = 0; else if (n > 1) n = 1;
    g[i] = Math.round(255 * (1 - n));
  }
  g = iosRemoveBorderCC(g, iw, ih, 155);
  const raw = iosDecodeGrayDigits(g, iw, ih, 140, true, 0.64);
  const m = raw.match(/(\d{1,3})\/(\d{1,3})/);
  if (m) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
    if (a >= 0 && a <= 300 && b >= 5 && b <= 200) return { cur: a, req: b, raw };
  }
  return { cur: null, req: null, raw };
}

function iosSeqSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const la = a.length, lb = b.length;
  const dp = new Uint16Array(lb + 1);
  for (let j = 0; j <= lb; j++) dp[j] = j;
  for (let i = 1; i <= la; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= lb; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const ins = dp[j] + 1, del = dp[j - 1] + 1, sub = prev + cost;
      dp[j] = ins < del ? (ins < sub ? ins : sub) : (del < sub ? del : sub);
      prev = tmp;
    }
  }
  return 1 - dp[lb] / Math.max(la, lb);
}


function iosPrepNameCanvas(cardImg, scale, tallMode) {
  const { data, width: w, height: h } = cardImg;
  const effScale = (!tallMode && h < 200) ? Math.max(scale, 4) : scale;
  // tallMode 覆盖顶部品牌行(y=0.560)至多行超长车名底边(y=0.788)，配合 PSM 6 读取品牌+2~3行车名
  const yStartFrac = tallMode ? 0.560 : 0.625;
  const yEndFrac = tallMode ? 0.788 : 0.742;
  const cr = iosCropRGBA(data, w, h, Math.floor(w * 0.695), Math.floor(h * yStartFrac), Math.floor(w * 0.958), Math.floor(h * yEndFrac));
  const up = iosResizeRGBA(cr, cr.width * effScale, cr.height * effScale);
  const iw = up.width, ih = up.height, ud = up.data;
  const gray = new Float32Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) {
    gray[i] = 0.299 * ud[i * 4] + 0.587 * ud[i * 4 + 1] + 0.114 * ud[i * 4 + 2];
  }
  const p2 = iosPercentile(gray, 2), p98 = iosPercentile(gray, 98);
  const span = Math.max(p98 - p2, 12);
  const g2 = new Uint8Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) {
    let v = ((gray[i] - p2) / span) * 255;
    // 温和对比度拉伸（保留微信压缩 1280×582 视频里的细笔画，不再把浅灰字母洗白）
    if (!tallMode) v = ((v - 40) / 165) * 255;
    g2[i] = v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
  }
  if (!tallMode) {
    // 清除顶部残留的黑色品牌胶囊底边（最多清顶部 18% 行），防止黑条粘连压死 Tesseract
    const maxTopClear = Math.max(3, Math.floor(ih * 0.18));
    for (let r = 0; r < maxTopClear; r++) {
      let rs = 0;
      for (let x = 0; x < iw; x++) rs += g2[r * iw + x];
      if (rs / iw < 140 || r < 2) {
        for (let x = 0; x < iw; x++) g2[r * iw + x] = 255;
      } else break;
    }
    for (let x = 0; x < iw; x++) {
      g2[(ih - 1) * iw + x] = 255; g2[(ih - 2) * iw + x] = 255;
    }
    for (let col = iw - 1; col > Math.floor(iw * 0.70); col--) {
      let topSum = 0;
      const topN = Math.min(6, ih);
      for (let r = 0; r < topN; r++) topSum += g2[r * iw + col];
      if (topSum / topN < 185) {
        for (let r = 0; r < ih; r++) g2[r * iw + col] = 255;
      } else break;
    }
  }
  const pad = 20;
  const cvs = document.createElement("canvas");
  cvs.width = iw + pad * 2;
  cvs.height = ih + pad * 2;
  const ctx = cvs.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, cvs.width, cvs.height);
  const idata = ctx.createImageData(iw, ih);
  for (let i = 0; i < iw * ih; i++) {
    const v = g2[i];
    idata.data[i * 4] = v; idata.data[i * 4 + 1] = v; idata.data[i * 4 + 2] = v; idata.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(idata, pad, pad);
  return cvs;
}

function iosCardToThumbDataUrl(cardImg) {
  const cvs = document.createElement("canvas");
  cvs.width = cardImg.width; cvs.height = cardImg.height;
  const ctx = cvs.getContext("2d");
  ctx.putImageData(new ImageData(cardImg.data, cardImg.width, cardImg.height), 0, 0);
  const out = document.createElement("canvas");
  out.width = 320; out.height = 160;
  const octx = out.getContext("2d");
  octx.drawImage(cvs, 0, 0, 320, 160);
  return out.toDataURL("image/jpeg", 0.82);
}


function iosComputeNameFingerprint(cardImg) {
  const { data, width: w, height: h } = cardImg;
  const cr = iosCropRGBA(data, w, h, Math.floor(w * 0.695), Math.floor(h * 0.61), Math.floor(w * 0.958), Math.floor(h * 0.745));
  const sm = iosResizeRGBA(cr, 24, 10);
  const raw = new Float32Array(240);
  for (let i = 0; i < 240; i++) {
    raw[i] = 0.299 * sm.data[i * 4] + 0.587 * sm.data[i * 4 + 1] + 0.114 * sm.data[i * 4 + 2];
  }
  const p2 = iosPercentile(raw, 2), p98 = iosPercentile(raw, 98);
  const span = Math.max(p98 - p2, 18);
  const fp = new Uint8Array(240);
  for (let i = 0; i < 240; i++) {
    const v = ((raw[i] - p2) / span) * 255;
    fp[i] = v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
  }
  return fp;
}

function iosComputeCardArtFingerprint(cardImg) {
  const { data, width: w, height: h } = cardImg;
  // 融合左侧车辆主体(8x8 RGB) + 右侧图纸卡面与车阶标(8x8 RGB)，共 384 字节，防止不同车误复用缓存
  const body = iosResizeRGBA(iosCropRGBA(data, w, h, Math.floor(w * 0.06), Math.floor(h * 0.28), Math.floor(w * 0.62), Math.floor(h * 0.84)), 8, 8);
  const art = iosResizeRGBA(iosCropRGBA(data, w, h, Math.floor(w * 0.70), Math.floor(h * 0.14), Math.floor(w * 0.95), Math.floor(h * 0.58)), 8, 8);
  const fp = new Uint8Array(384);
  for (let i = 0; i < 64; i++) {
    fp[i * 3] = body.data[i * 4];
    fp[i * 3 + 1] = body.data[i * 4 + 1];
    fp[i * 3 + 2] = body.data[i * 4 + 2];
    fp[192 + i * 3] = art.data[i * 4];
    fp[192 + i * 3 + 1] = art.data[i * 4 + 1];
    fp[192 + i * 3 + 2] = art.data[i * 4 + 2];
  }
  return fp;
}

function iosBuildCardCacheSig(cardImg, vis, rk, bp) {
  return {
    nameFp: iosComputeNameFingerprint(cardImg),
    artFp: iosComputeCardArtFingerprint(cardImg),
    ev: {
      owned: Boolean(vis && vis.owned),
      isGold: Boolean(vis && vis.isGold),
      isMaxBadge: Boolean(vis && vis.isMaxBadge),
      isKeyLocked: Boolean(vis && vis.isKeyLocked),
      promoBlocked: Boolean(vis && vis.promoBlocked),
      visStars: vis ? Number(vis.visStars || 0) : 0,
      rkCur: rk && rk.cur != null ? rk.cur : null,
      rkMax: rk && rk.max != null ? rk.max : null,
      bpCur: bp && bp.cur != null ? bp.cur : null,
      bpReq: bp && bp.req != null ? bp.req : null,
    },
  };
}

