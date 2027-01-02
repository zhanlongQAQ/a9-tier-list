// [Layer: Scanner L3 - Unified Car & Star Matching Engine] Name/alias index, star-spec lookup, garage bracketing, observation evaluator
function iosBuildCarMatchIndex() {
  if (iosScanState.carMatchIndex) return iosScanState.carMatchIndex;
  const multiPrefixes = [
    "automobili pininfarina", "lego technic", "mercedes-benz mercedes-amg",
    "mercedes-benz", "aston martin", "alfa romeo", "land rover",
    "rolls royce", "ats automobili", "art machines by",
  ];
  const twoWordBrands = new Set(["aston", "mercedes-benz", "alfa", "land", "rolls", "pininfarina", "apollo", "ford", "lego", "automobili", "ats"]);
  const extraAliases = {
    "ART MACHINES by Jannarelly": ["Jannarelly Design-1", "Design-1", "Jannarelly"],
    "Chevrolet Camaro ZL1 50TH": ["Camaro ZL1 50th Edition", "Camaro 50th Edition"],
    "Porsche 911 50 Years Porsche Design": ["911 50 Years", "Porsche 911 50 Years", "911 Targa 50 Years"],
    "LEGO Technic Aston Martin": ["LEGO Technic Aston Martin Valkyrie", "LEGO Aston Martin Valkyrie"],
    "Ford Mustang RTR spec 5 10th": ["Mustang RTR Spec 5", "Mustang RTR 10th"],
    "Mercedes-Benz Mercedes-AMG GT Black Series": ["Mercedes-AMG GT Black Series", "AMG GT Black Series", "GT Black Series"],
    "Chevrolet Corvette Grand Sport Halloween": ["Corvette Grand Sport Halloween", "Grand Sport Halloween"],
    "Chevrolet Corvette Grand Sport": ["Corvette Grand Sport", "Grand Sport"],
    "Chevrolet Corvette C7.R": ["Corvette C7.R", "C7.R", "C7R"],
    "Chevrolet Corvette ZR1": ["Corvette ZR1", "ZR1"],
    "Chevrolet Corvette Stingray": ["Corvette Stingray"],
    "LEGO Technic Ferrari FXX K": ["Ferrari XX K", "Ferrari FXX K", "LEGO Ferrari FXX K", "LEGO Ferrari XX K"],
    "LEGO Technic Ferrari XX K": ["Ferrari XX K", "Ferrari FXX K", "LEGO Ferrari FXX K", "LEGO Ferrari XX K"],
    "Automobili Pininfarina Battista Nino Farina": ["Pininfarina Battista Nino Farina", "Battista Nino Farina"],
    "Praga RI": ["Praga R1", "R1"],
  };
  // 禁止剥离前缀后生成“裸品牌名”作为独立车型键（例如 LEGO Technic Aston Martin 不得生成裸键 "astonmartin"，否则会撞毁 Aston Martin DBS 770 Ultimate 等同品牌车）
  const bareBrandKeys = new Set([
    "astonmartin", "mercedesbenz", "mercedesamg", "alfaromeo", "landrover", "rollsroyce",
    "automobilipininfarina", "pininfarina", "lamborghini", "ferrari", "porsche", "mclaren",
    "bugatti", "chevrolet", "koenigsegg", "pagani", "maserati", "audi", "bmw", "ford",
    "nissan", "toyota", "dodge", "jaguar", "bentley", "lotus", "zenvo", "rimac", "apollo",
    "wmotors", "italdesign", "ginetta", "acura", "honda", "mazda", "peugeot", "renault",
    "volkswagen", "cadillac", "chrysler", "infiniti", "mitsubishi", "subaru", "volvo",
    "legotechnic", "atsautomobili", "artmachines",
  ]);
  iosScanState.carMatchIndex = RAW_DATA.cars.map(c => {
    const enLow = c.en.toLowerCase();
    const parts = c.en.split(/\s+/);
    const m1 = parts.length >= 2 ? parts.slice(1).join(" ") : c.en;
    const m2 = (parts.length >= 3 && twoWordBrands.has(parts[0].toLowerCase())) ? parts.slice(2).join(" ") : m1;
    const rawList = [c.en];
    if (!bareBrandKeys.has(iosNormKey(m1))) rawList.push(m1);
    if (!bareBrandKeys.has(iosNormKey(m2))) rawList.push(m2);
    const brandSet = new Set();
    if (parts[0]) brandSet.add(iosNormKey(parts[0]));
    for (const mp of multiPrefixes) {
      if (enLow.startsWith(mp + " ")) {
        brandSet.add(iosNormKey(mp));
        const stripped = c.en.slice(mp.length + 1).trim();
        if (stripped && !bareBrandKeys.has(iosNormKey(stripped))) rawList.push(stripped);
      }
    }
    if (extraAliases[c.en]) rawList.push(...extraAliases[c.en]);
    const keys = [...new Set(rawList.map(iosNormKey))].filter(k => k.length >= 2);
    const fkeys = [...new Set(rawList.map(iosOcrFuzzyKey))].filter(k => k.length >= 2);
    const keysSpaced = [...new Set(rawList.map(s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()))].filter(k => k.length >= 2);
    const fkeysSpaced = [...new Set(keysSpaced.map(s => s.split(" ").map(iosOcrFuzzyKey).join(" ")))].filter(k => k.length >= 2);
    const brands = [...brandSet].filter(b => b.length >= 3);
    const fbrands = [...new Set(brands.map(iosOcrFuzzyKey))];
    return { car: c, keys, fkeys, keysSpaced, fkeysSpaced, brands, fbrands };
  });
  return iosScanState.carMatchIndex;
}

function iosMatchCarName(ocrText, ocrCls, starMaxRank, isExactMax, ev) {
  const qRaw = iosNormKey(ocrText);
  const qfRaw = iosOcrFuzzyKey(ocrText);
  const q = qRaw.replace(/edition$/i, "") || qRaw;
  const qf = qfRaw.replace(/edition$/i, "") || qfRaw;
  if (q.length < 2) return { car: null, conf: 0, ambiguous: false, gap: 0, candidates: [], reason: "识别文本过短" };
  const idx = iosBuildCarMatchIndex();
  const scored = [];
  for (const entry of idx) {
    let sBest = 0;
    let isExactKey = false;
    const allowShortSub = (q.length >= 6) || entry.keysSpaced.some(ks => ks.includes(q));
    const allowShortFSub = (qf.length >= 6) || entry.fkeysSpaced.some(fks => fks.includes(qf));
    for (const k of entry.keys) {
      let s;
      if (q === k || qRaw === k) { s = 1.0; isExactKey = true; }
      else if (q.length >= 3 && k.includes(q) && allowShortSub) {
        // 按覆盖比例打分，避免短词（如 911）虚高到 92%+，并禁止短碎片跨词拼接误撞（如 en 50 -> mclar[en so]lus）
        s = 0.62 + 0.30 * (q.length / k.length);
      } else if (k.length >= 4 && q.includes(k)) {
        s = 0.72 + 0.22 * (k.length / q.length);
      } else {
        s = Math.max(iosSeqSim(q, k), iosSeqSim(qRaw, k));
      }
      if (s > sBest) sBest = s;
    }
    for (const fk of entry.fkeys) {
      let s;
      if (qf === fk || qfRaw === fk) { s = 0.98; isExactKey = true; }
      else if (qf.length >= 3 && fk.includes(qf) && allowShortFSub) {
        s = (0.60 + 0.30 * (qf.length / fk.length));
      } else if (fk.length >= 4 && qf.includes(fk)) {
        s = (0.70 + 0.22 * (fk.length / qf.length));
      } else {
        s = Math.max(iosSeqSim(qf, fk), iosSeqSim(qfRaw, fk)) * 0.98;
      }
      if (s > sBest) sBest = s;
    }
    const brandHit = entry.brands.some(b => (b.length >= 4 && (q.includes(b) || qRaw.includes(b))) || (b.length === 3 && (q === b || q.startsWith(b))))
      || entry.fbrands.some(fb => (fb.length >= 4 && (qf.includes(fb) || qfRaw.includes(fb))) || (fb.length === 3 && (qf === fb || qf.startsWith(fb))));
    let sc = sBest;
    const hasLegoOcr = /le[gc]o|technic/i.test(ocrText || "");
    const carIsLego = /^lego\b/i.test(entry.car.en);
    if (hasLegoOcr && !carIsLego) sc -= 0.22;
    if (ocrCls && ["D", "C", "B", "A", "S", "R"].includes(ocrCls)) {
      sc += entry.car.cls === ocrCls ? 0.05 : -0.10;
    }
    const spEntry = RAW_DATA.star_specs && RAW_DATA.star_specs.cars && RAW_DATA.star_specs.cars[entry.car.id];
    if (starMaxRank && entry.car.rank > 0) {
      if (isExactMax) {
        const diff = Math.abs(starMaxRank - entry.car.rank);
        if (diff > 35) {
          // 若 OCR 精确命中全车名（如 CENTENARIO），性能分差 <=120 时降为待核对而非重罚清空，防止被错误性能分反查劫持成异车！
          sc -= (isExactKey && sBest >= 0.95 && diff <= 120) ? 0.18 : 0.75;
        } else if (diff <= 8) {
          sc += 0.14;
          // 品牌 + 满改分精确吻合（全库 349/353 唯一；上限 0.90 避免干扰 1.00 精确全名匹配）
          if (brandHit) sc = Math.max(sc, 0.90);
        }
      } else {
        if (starMaxRank > entry.car.rank + 40) sc -= 0.55;
        else if (starMaxRank < entry.car.rank * 0.36) sc -= 0.55;
        else if (Math.abs(starMaxRank - entry.car.rank) <= 6) {
          sc += brandHit ? 0.16 : 0.08;
          if (brandHit && q.length >= 4) sc = Math.max(sc, 0.89);
        } else if (sBest >= 0.60 && q.length >= 3) {
          if (spEntry && spEntry.r && Object.values(spEntry.r).some(v => Math.abs(Number(v) - starMaxRank) <= 4)) {
            sc += 0.10;
          }
        }
      }
    }
    // 联合可见星级 + 国服逐星改满分 / 升星图纸分母消歧（防止五菱 vs 五菱万圣版、J50 vs Solus GT 等错配）
    if (ev && !ev.promoBlocked && ev.visStars >= 1 && spEntry) {
      const stKey = String(ev.visStars);
      if (starMaxRank && spEntry.r && spEntry.r[stKey] != null) {
        const dSt = Math.abs(Number(spEntry.r[stKey]) - starMaxRank);
        if (dSt <= 12) sc += 0.14;
        else if (dSt > 150 && !Object.values(spEntry.r).some(v => Math.abs(Number(v) - starMaxRank) <= 15)) sc -= 0.18;
      }
      if (ev.bpReq != null && spEntry.b && spEntry.b[stKey] != null) {
        if (Number(spEntry.b[stKey]) === ev.bpReq) sc += 0.12;
        else sc -= 0.10;
      }
    }
    if (sc >= 0.55) {
      scored.push({ car: entry.car, score: Math.min(1, sc), isExactKey, brandHit });
    }
  }
  scored.sort((a, b) => (b.score - a.score) || (b.car.rank - a.car.rank));
  if (!scored.length || scored[0].score < 0.60) {
    return { car: null, conf: scored.length ? Math.round(scored[0].score * 1000) / 1000 : 0, ambiguous: false, gap: 0, candidates: scored.slice(0, 6), reason: "未达到匹配阈值" };
  }
  const top1 = scored[0];
  const top2 = scored[1] || null;
  const gap = top2 ? (top1.score - top2.score) : 1.0;
  const closeCands = scored.filter(x => x.score >= top1.score - 0.08).slice(0, 8);
  const top1Sp = RAW_DATA.star_specs && RAW_DATA.star_specs.cars && RAW_DATA.star_specs.cars[top1.car.id];
  const top1ExactRankHit = Boolean(
    starMaxRank && top1.car.rank > 0 && (
      Math.abs(starMaxRank - top1.car.rank) <= 8 ||
      (top1Sp && top1Sp.r && Object.values(top1Sp.r).some(v => Math.abs(Number(v) - starMaxRank) <= 5))
    )
  );
  const rankExactResolved = Boolean(top1ExactRankHit && gap >= 0.12 && top1.score >= 0.80);
  const exactBeatsNonExact = Boolean(top1.isExactKey && (!top2 || !top2.isExactKey) && (gap >= 0.05 || (top1ExactRankHit && gap >= 0.01)));
  const shortAmbig = q.length <= 3 && !rankExactResolved && (!top1.isExactKey || gap < 0.12);
  const ambiguous = (closeCands.length >= 2 && gap < 0.08 && !exactBeatsNonExact) || shortAmbig;

  if (ambiguous) {
    const capped = Math.round(Math.min(0.59, Math.max(0.30, top1.score - 0.35)) * 1000) / 1000;
    const ambigReason = closeCands.length >= 2
      ? `候选存在歧义（${closeCands.map(x => x.car.en).slice(0, 3).join(" / ")}，分差 ${gap.toFixed(2)}），需人工确认`
      : `短车名置信度不足（${top1.car.en}），需人工确认`;
    return {
      car: null,
      suggestedCar: top1.car,
      conf: capped,
      ambiguous: true,
      gap: Math.round(gap * 1000) / 1000,
      candidates: scored.slice(0, 8),
      reason: ambigReason,
    };
  }
  return {
    car: top1.car,
    suggestedCar: top1.car,
    conf: Math.min(1, Math.round(top1.score * 1000) / 1000),
    ambiguous: false,
    gap: Math.round(gap * 1000) / 1000,
    candidates: scored.slice(0, 6),
    reason: "",
  };
}

function iosInferStarWhenPromo(car, owned, isKeyLocked, starMaxRank, bpReq) {
  // 兼容旧 4 参数调用 iosInferStarWhenPromo(car, owned, starMaxRank, bpReq)
  if (typeof isKeyLocked === "number" || (isKeyLocked === null && bpReq === undefined && starMaxRank !== undefined)) {
    bpReq = starMaxRank;
    starMaxRank = isKeyLocked;
    isKeyLocked = false;
  }
  // 非钥匙未拥有车才是明确 0★；缺钥匙车可能已积攒 1★~6★，绝不能一律按 0★ 处理
  if (!owned && !isKeyLocked) {
    return { stars: 0, source: "unowned", conf: "high", note: "未拥有（非钥匙车）" };
  }
  const ms = getMaxStars(car);
  const maxRank = car.rank || 0;
  const spAll = RAW_DATA.star_specs || {};
  const spCar = (spAll.cars && spAll.cars[car.id]) || {};

  if (starMaxRank && maxRank > 0 && Math.abs(starMaxRank - maxRank) <= 10) {
    return { stars: ms, source: "max_rank_exact", conf: "high", note: `性能上限 ${starMaxRank} 等于满改分 ${maxRank} → 满星 ${ms}★` };
  }
  const bpHints = [];
  if (spCar.b && bpReq) {
    for (const [stS, b] of Object.entries(spCar.b)) {
      if (Number(b) === bpReq) bpHints.push(Number(stS));
    }
  }
  // 1) 精确逐星改满分表查表（仅国服校验通过的 Wiki/实测表，误差 <=12 且距次近星 >=60，且不与国服精确图纸分母矛盾）
  if (spCar.r && starMaxRank) {
    const exactEntries = Object.entries(spCar.r)
      .map(([stS, rk]) => ({ st: Number(stS), rk: Number(rk), d: Math.abs(Number(rk) - starMaxRank) }))
      .filter(e => e.st >= 1 && e.st <= ms && !(bpReq != null && e.st === ms))
      .sort((a, b) => a.d - b.d);
    if (exactEntries.length) {
      const top = exactEntries[0];
      const sec = exactEntries[1] || null;
      const bpContradict = Boolean(bpReq != null && spCar.b && spCar.b[String(top.st)] != null && Number(spCar.b[String(top.st)]) !== bpReq);
      const tightExact = top.d <= 12 && (!sec || sec.d - top.d >= 60);
      const wideUnambigExact = exactEntries.length >= Math.max(2, ms - 1) && top.d <= 40 && sec && (sec.d - top.d >= 150) && (sec.d >= top.d * 4);
      if ((tightExact || wideUnambigExact) && !bpContradict) {
        const bpConfirmTag = bpHints.includes(top.st) ? ` + 图纸/${bpReq}吻合` : "";
        return {
          stars: top.st,
          source: "star_rank_exact",
          conf: "high",
          note: `命中精确逐星改满分表 (${starMaxRank}≈${top.rk}${bpConfirmTag}) → ${top.st}★`,
        };
      }
    }
  }
  // 分档校准星级分比例曲线：高分 S/R 车(>=4750) 1★ 起点约 0.79；D/C/B/A/低分 S 车(<4750) 1★ 起点约 0.58~0.65
  const lowMidCurves = {
    3: [0.66, 0.83, 1.0],
    4: [0.62, 0.74, 0.87, 1.0],
    5: [0.58, 0.72, 0.80, 0.89, 1.0],
    6: [0.65, 0.73, 0.795, 0.855, 0.925, 1.0],
  };
  const isHighSR = (car.cls === "R") || (maxRank >= 4750);
  let curve = isHighSR
    ? ((spAll.curves && (spAll.curves[String(ms)] || spAll.curves[ms]))
        || Array.from({ length: ms }, (_, i) => 0.78 + (0.22 * i) / Math.max(1, ms - 1)))
    : (lowMidCurves[ms] || (spAll.curves && (spAll.curves[String(ms)] || spAll.curves[ms]))
        || Array.from({ length: ms }, (_, i) => 0.60 + (0.40 * i) / Math.max(1, ms - 1)));
  // 若该车有国服精确 1★ 与满星改满分锚点（如 Venom GT），用实测端点插值替换通用曲线
  if (spCar.r && spCar.r["1"] && maxRank > 0 && ms >= 3) {
    const r1 = Number(spCar.r["1"]) / maxRank;
    if (r1 >= 0.45 && r1 <= 0.92) {
      curve = Array.from({ length: ms }, (_, i) => {
        const sKey = String(i + 1);
        if (spCar.r[sKey]) return Number(spCar.r[sKey]) / maxRank;
        const frac = i / (ms - 1);
        return r1 + (1.0 - r1) * Math.pow(frac, 1.06);
      });
    }
  }
  const bpTyp = (spAll.bp_typ && (spAll.bp_typ[String(ms)] || spAll.bp_typ[ms])) || {};

  // 2) 国服精确图纸分母 + 逐星曲线双重校验：若精确国服图纸分母唯一命中且与曲线最优星完全一致，升级为高置信度
  if (starMaxRank && maxRank > 0) {
    const ratio = starMaxRank / maxRank;
    const candStars = bpReq != null
      ? Array.from({ length: Math.max(1, ms - 1) }, (_, i) => i + 1)
      : Array.from({ length: ms }, (_, i) => i + 1);
    const ranked = candStars.map(st => {
      const rawDiff = Math.abs(ratio - (curve[st - 1] || 0.85));
      let loss = rawDiff;
      if (bpHints.includes(st)) loss -= 0.045;
      else if (bpReq != null) {
        const rng = bpTyp[String(st)] || bpTyp[st];
        if (rng && (bpReq < rng[0] - 4 || bpReq > rng[1] + 4)) loss += 0.035;
      }
      return { st, rawDiff, loss };
    }).sort((a, b) => a.loss - b.loss);
    const best = ranked[0];
    const second = ranked[1] || null;
    const bestSt = best.st;
    const curveOnlyBest = [...ranked].sort((a, b) => a.rawDiff - b.rawDiff)[0];
    const keyTag = (!owned && isKeyLocked) ? "缺钥匙车·" : "";

    if (bpHints.length === 1 && bpHints[0] === bestSt && curveOnlyBest.st === bestSt && best.rawDiff <= 0.035 && (!second || second.loss - best.loss >= 0.03)) {
      return {
        stars: bestSt,
        source: "star_rank_bp_exact",
        conf: "high",
        note: `${keyTag}国服逐星图纸 /${bpReq} + 改满分 (${starMaxRank}/${maxRank}) 双重精确吻合 → ${bestSt}★`,
      };
    }

    const bpTag = bpHints.includes(bestSt) ? ` + 图纸分母/${bpReq}参考吻合` : (bpReq ? ` + 图纸/${bpReq}` : "");
    return {
      stars: bestSt,
      source: "rank_bp_estimated",
      conf: "inferred",
      note: `${keyTag}促销遮挡估算（非精确值，请核对）：${starMaxRank}/${maxRank} (${ratio.toFixed(3)})${bpTag} → 推定 ${bestSt}★`,
    };
  }
  // 缺少性能分时证据不足：保留 stars: null，绝不盲猜 1★ 写入车库
  return {
    stars: null,
    source: "needs_confirm",
    conf: "unknown",
    note: (!owned && isKeyLocked)
      ? "缺钥匙车且星级未知（证据不足），请手动点选当前星级"
      : "未读到有效星级与性能分（证据不足），请手动点选星级",
  };
}

function iosRankConsistentWithCar(car, rkMax, isGold) {
  const maxRank = car && (car.rank || car.mr) ? Number(car.rank || car.mr) : 0;
  if (!car || rkMax == null || !maxRank) return true;
  if (rkMax > maxRank + 150 || rkMax < maxRank * 0.36) return false;
  if (isGold && Math.abs(rkMax - maxRank) > 180) return false;
  return true;
}

function iosEvaluateCardObservation(carMatch, vis, rk, bp, rawName, thumb) {
  const bestCar = carMatch.car || null;
  const bestConf = carMatch.conf || 0;
  const ambiguous = Boolean(carMatch.ambiguous);
  const candidates = carMatch.candidates || [];
  const rankContradiction = Boolean(bestCar && rk && rk.max != null && !iosRankConsistentWithCar(bestCar, rk.max, vis.isGold));

  // 分别评估车型、拥有状态、星级、图纸四项可信度
  const coloredBg = vis.coloredBg != null ? vis.coloredBg : Math.max(vis.blueRatio || 0, vis.redRatio || 0, vis.goldRatio || 0);
  const ownHigh = vis.owned
    ? Boolean(vis.isGold || vis.isMaxBadge || vis.whiteRatio >= 0.14 || (coloredBg >= 0.20 && vis.whiteRatio >= 0.07) || (!vis.isKeyLocked && !vis.promoBlocked && vis.visStars >= 1 && vis.keyRatio < 0.045))
    : (vis.isKeyLocked ? vis.keyRatio >= 0.055 : (vis.whiteRatio < 0.06));
  const exactMaxConfirmed = Boolean(
    bestCar && !ambiguous && !rankContradiction && (vis.isGold || vis.isMaxBadge) && rk && rk.max != null && bestCar.rank > 0 && (
      (bestConf >= 0.72 && Math.abs(rk.max - bestCar.rank) <= 6) ||
      (bestConf >= 0.62 && Math.abs(rk.max - bestCar.rank) <= 3)
    )
  );
  const spCarEval = (bestCar && RAW_DATA.star_specs && RAW_DATA.star_specs.cars && RAW_DATA.star_specs.cars[bestCar.id]) || null;
  let exactStarSpecConfirmed = false;
  if (bestCar && !ambiguous && !rankContradiction && bestConf >= 0.65 && rk && rk.max != null && spCarEval && spCarEval.r) {
    for (const [stS, rkVal] of Object.entries(spCarEval.r)) {
      if (Math.abs(Number(rkVal) - rk.max) <= 5) {
        const stNum = Number(stS);
        const starAgree = (!vis.promoBlocked && vis.visStars === stNum) || vis.isGold || vis.isMaxBadge;
        const bpAgree = Boolean(bp && bp.req != null && spCarEval.b && spCarEval.b[stS] != null && Number(spCarEval.b[stS]) === bp.req);
        if (starAgree || bpAgree) { exactStarSpecConfirmed = true; break; }
      }
    }
  }
  const fieldConf = {
    car: bestCar ? (rankContradiction ? "low" : ((bestConf >= 0.85 || exactMaxConfirmed || exactStarSpecConfirmed) && !ambiguous ? "high" : "medium")) : (ambiguous ? "ambiguous" : "none"),
    ownership: ownHigh ? "high" : "low",
    stars: "unknown",
    bp: (bp && bp.req != null && bp.cur != null && bp.cur <= bp.req) ? "high" : "none",
  };

  let stars = null;
  let starSource = "needs_confirm";
  let starNote = "星级未知，请手动确认";
  const ms = bestCar ? getMaxStars(bestCar) : 6;

  if (bestCar) {
    if (vis.isGold) {
      stars = ms;
      starSource = "gold_badge_exact";
      starNote = `👑 金车卡底 → 满改金车 ${ms}★`;
      fieldConf.stars = "high";
    } else if (vis.isMaxBadge) {
      stars = ms;
      starSource = "max_badge_exact";
      starNote = `⭐ 右下角黄色「最高」角标 → 满星 ${ms}★`;
      fieldConf.stars = "high";
    } else if (vis.promoBlocked) {
      const inf = iosInferStarWhenPromo(bestCar, vis.owned, vis.isKeyLocked, rk.max, bp.req);
      stars = inf.stars;
      starSource = inf.source;
      starNote = inf.note;
      fieldConf.stars = inf.conf || "unknown";
    } else if (vis.owned && vis.visStars === 0) {
      const inf = iosInferStarWhenPromo(bestCar, true, false, rk.max, bp.req);
      stars = inf.stars;
      starSource = inf.source;
      starNote = inf.source === "needs_confirm" ? "已拥有但未检测到黄星且缺少性能分，请手动点选星级" : inf.note;
      fieldConf.stars = inf.conf || "unknown";
    } else {
      stars = Math.max(0, Math.min(ms, vis.visStars));
      starSource = "visual_stars";
      starNote = `直接读取黄星 ${stars}★`;
      fieldConf.stars = "high";
    }
  } else {
    if (vis.isGold) {
      stars = null;
      starSource = "gold_badge_exact";
      starNote = "👑 金车（选定车型后自动设为该车满改金车）";
      fieldConf.stars = "unknown";
    } else if (vis.isMaxBadge) {
      stars = null;
      starSource = "max_badge_exact";
      starNote = "⭐ 满星车（选定车型后自动设为该车满星）";
      fieldConf.stars = "unknown";
    } else if (vis.promoBlocked) {
      stars = null;
      starSource = "needs_confirm";
      starNote = ambiguous
        ? (carMatch.reason || "车型存在歧义且星级被促销遮挡，请选车并确认星级")
        : "促销遮挡：选定车型后将估算星级，仍需人工确认";
      fieldConf.stars = "unknown";
    } else if (vis.owned && vis.visStars === 0) {
      stars = null;
      starSource = "needs_confirm";
      starNote = "已拥有但未检测到黄星，请选定车型并手动点选星级";
      fieldConf.stars = "unknown";
    } else {
      stars = vis.visStars;
      starSource = "visual_stars";
      starNote = ambiguous ? (carMatch.reason || `车型存在歧义 · 黄星 ${vis.visStars}★`) : `直接读取黄星 ${vis.visStars}★`;
      fieldConf.stars = "high";
    }
  }

  if (rankContradiction && bestCar) {
    starNote = `⚠️ 实读性能分 ${rk.max} 与该车满改分 ${bestCar.rank || bestCar.mr || "?"} 矛盾，请人工核对（原：${starNote}）`;
  }

  const allHigh = Boolean(
    bestCar &&
    !ambiguous &&
    !rankContradiction &&
    fieldConf.car === "high" &&
    fieldConf.ownership === "high" &&
    fieldConf.stars === "high" &&
    stars !== null
  );
  const needsReview = !allHigh;
  const checked = allHigh;

  return {
    uid: bestCar ? ("ios_" + bestCar.id) : ("unm_" + Date.now() + "_" + Math.floor(Math.random() * 1e6)),
    id: bestCar ? bestCar.id : "",
    car: bestCar,
    suggestedCar: carMatch.suggestedCar || null,
    candidates,
    ambiguous,
    matchReason: carMatch.reason || "",
    rawName: rawName || (iosScanState.ocrOffline ? "(离线模式：请手动选车)" : "(未能识出车名)"),
    matchConf: bestConf,
    owned: vis.owned,
    isGold: Boolean(vis.isGold),
    isMaxBadge: Boolean(vis.isMaxBadge),
    isKeyLocked: vis.isKeyLocked,
    promoBlocked: vis.promoBlocked,
    stars,
    ms,
    starSource,
    starNote,
    fieldConf,
    curRank: rk.cur,
    starMaxRank: rk.max,
    bpCur: bp.cur,
    bpReq: bp.req,
    checked,
    needsReview,
    thumb: thumb || "",
  };
}


const IOS_CLS_ORD = { D: 0, C: 1, B: 2, A: 3, S: 4, R: 5 };

function iosEffGarageCls(car) {
  if (!car) return "S";
  // 国服游戏内 Chevrolet Camaro LT (1546) 实际排在 D 级区
  if (car.en === "Chevrolet Camaro LT" && Number(car.rank) === 1546) return "D";
  return car.cls || "S";
}

function iosGarageOrderCmp(a, b) {
  const ca = IOS_CLS_ORD[iosEffGarageCls(a)] ?? 9;
  const cb = IOS_CLS_ORD[iosEffGarageCls(b)] ?? 9;
  if (ca !== cb) return ca - cb;
  return (Number(a.rank) || 0) - (Number(b.rank) || 0);
}

function iosGetGarageSortedCars() {
  if (iosScanState.garageSortedCars) return iosScanState.garageSortedCars;
  iosScanState.garageSortedCars = [...RAW_DATA.cars].sort((a, b) => iosGarageOrderCmp(a, b) || a.en.localeCompare(b.en));
  return iosScanState.garageSortedCars;
}

function iosSortBoxesColumnMajor(boxes) {
  if (!boxes || boxes.length <= 1) return (boxes || []).slice();
  const avgW = boxes.reduce((acc, b) => acc + (b[2] - b[0]), 0) / boxes.length;
  const xTol = Math.max(32, avgW * 0.25);
  const cols = [];
  for (const b of boxes) {
    const cx = (b[0] + b[2]) / 2;
    let col = cols.find(c => Math.abs(c.cx - cx) <= xTol);
    if (!col) { col = { cx, items: [] }; cols.push(col); }
    col.items.push(b);
  }
  cols.sort((a, b) => a.cx - b.cx);
  const out = [];
  for (const col of cols) {
    col.items.sort((a, b) => a[1] - b[1]);
    for (const b of col.items) out.push(b);
  }
  return out;
}

function iosScoreCarInWindow(entry, ocrText, rkMax, isExactMax) {
  const qRaw = iosNormKey(ocrText);
  const qfRaw = iosOcrFuzzyKey(ocrText);
  const q = qRaw.replace(/edition$/i, "") || qRaw;
  const qf = qfRaw.replace(/edition$/i, "") || qfRaw;
  let sBest = 0;
  if (q.length >= 2) {
    for (const k of entry.keys) {
      let s;
      if (q === k || qRaw === k) s = 1.0;
      else if (q.length >= 3 && k.includes(q)) s = 0.65 + 0.30 * (q.length / k.length);
      else if (k.length >= 3 && q.includes(k)) s = 0.72 + 0.22 * (k.length / q.length);
      else s = Math.max(iosSeqSim(q, k), iosSeqSim(qRaw, k));
      if (s > sBest) sBest = s;
    }
    for (const fk of entry.fkeys) {
      let s;
      if (qf === fk || qfRaw === fk) s = 0.98;
      else if (qf.length >= 3 && fk.includes(qf)) s = 0.63 + 0.30 * (qf.length / fk.length);
      else if (fk.length >= 3 && qf.includes(fk)) s = 0.70 + 0.22 * (fk.length / qf.length);
      else s = Math.max(iosSeqSim(qf, fk), iosSeqSim(qfRaw, fk)) * 0.98;
      if (s > sBest) sBest = s;
    }
    // 词级命中（专治三行超长乐高/周年/黑梅奔/万圣版等 OCR 局部残缺）
    const tokens = String(ocrText || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(t => t.length >= 3);
    const carToks = entry.car.en.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(t => t.length >= 3);
    if (tokens.length && carToks.length) {
      let hit = 0;
      for (const ct of carToks) {
        const ctf = iosOcrFuzzyKey(ct);
        if (tokens.some(t => t === ct || iosOcrFuzzyKey(t) === ctf || (t.length >= 4 && ct.length >= 4 && iosSeqSim(iosOcrFuzzyKey(t), ctf) >= 0.72))) {
          hit++;
        }
      }
      const tokSc = hit > 0 ? Math.min(0.95, 0.45 + 0.45 * (hit / Math.min(3, carToks.length))) : 0;
      if (tokSc > sBest) sBest = tokSc;
    }
  }
  if (rkMax != null && entry.car.rank > 0) {
    if (Math.abs(rkMax - entry.car.rank) <= 8) sBest += isExactMax ? 0.20 : 0.12;
  }
  return Math.min(1.0, sBest);
}

function iosBracketResolveFrameSlots(slots) {
  if (!slots || slots.length < 3) return;
  const sorted = iosGetGarageSortedCars();
  const idxMap = new Map(iosBuildCarMatchIndex().map(e => [e.car.id, e]));

  // 1) 找出本帧高置信度锚点的最长单调不降子序列（LNDS），阈值与 fieldConf.car==="high" (0.85) 对齐
  const rawAnchors = [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s.bestMatch && s.bestMatch.car && !s.bestMatch.ambiguous && s.bestMatch.conf >= 0.85 && iosRankConsistentWithCar(s.bestMatch.car, s.rk.max, s.vis.isGold)) {
      rawAnchors.push(i);
    }
  }
  if (rawAnchors.length < 2) return;

  const nA = rawAnchors.length;
  const dp = new Int32Array(nA).fill(1);
  const prev = new Int32Array(nA).fill(-1);
  let bestEnd = 0;
  for (let i = 0; i < nA; i++) {
    for (let j = 0; j < i; j++) {
      if (iosGarageOrderCmp(slots[rawAnchors[j]].bestMatch.car, slots[rawAnchors[i]].bestMatch.car) <= 0 && dp[j] + 1 >= dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (dp[i] >= dp[bestEnd]) bestEnd = i;
  }
  const trustedSet = new Set();
  for (let cur = bestEnd; cur >= 0; cur = prev[cur]) trustedSet.add(rawAnchors[cur]);
  if (trustedSet.size < 2 || (nA >= 3 && trustedSet.size < Math.ceil(nA / 2))) return;

  // 标记被多数单调锚点证伪的离群卡（例如乐高PS龙被误配成普通PS龙导致顺序越界），允许在夹逼窗口内重新纠偏
  const outlierSet = new Set();
  for (const idx of rawAnchors) {
    if (!trustedSet.has(idx)) outlierSet.add(idx);
  }

  // 2) 同屏车阶共识纠偏（例如 R 级卡槽中 "TUATARA" 误匹配成 S 级 SSC Tuatara 而非 R 级 Striker）
  for (let k = 0; k < slots.length; k++) {
    if (trustedSet.has(k)) continue;
    let kL = -1, kR = -1;
    for (let i = k - 1; i >= 0; i--) if (trustedSet.has(i)) { kL = i; break; }
    for (let i = k + 1; i < slots.length; i++) if (trustedSet.has(i)) { kR = i; break; }
    if (kL < 0 || kR < 0) continue;
    const carL = slots[kL].bestMatch.car, carR = slots[kR].bestMatch.car;
    const cL = iosEffGarageCls(carL), cR = iosEffGarageCls(carR);
    if (cL === cR && slots[k].rawName && slots[k].bestMatch && slots[k].bestMatch.car && iosEffGarageCls(slots[k].bestMatch.car) !== cL) {
      const mCls = iosMatchCarName(slots[k].rawName, cL, slots[k].rk.max, slots[k].isExactMax, { visStars: slots[k].vis.visStars, bpReq: slots[k].bp ? slots[k].bp.req : null, promoBlocked: slots[k].vis.promoBlocked });
      if (mCls.car && !mCls.ambiguous && iosEffGarageCls(mCls.car) === cL && mCls.conf >= 0.80 && iosGarageOrderCmp(carL, mCls.car) <= 0 && iosGarageOrderCmp(mCls.car, carR) <= 0) {
        slots[k].bestMatch = mCls;
        trustedSet.add(k);
        outlierSet.delete(k);
      }
    }
  }

  const anchoredIds = new Set([...trustedSet].map(i => slots[i].bestMatch.car.id));

  // 3) 多轮迭代夹逼（最多 3 轮）：前轮刚解出的邻居立即成为下轮锚点，连环收窄剩余单空位（如黑梅奔 / 红秋王）
  for (let pass = 0; pass < 3; pass++) {
    let resolvedAny = false;
    for (let k = 0; k < slots.length; k++) {
      const s = slots[k];
      if (trustedSet.has(k)) continue;
      const isOutlier = outlierSet.has(k);
      if (!isOutlier && s.bestMatch && s.bestMatch.car && !s.bestMatch.ambiguous && s.bestMatch.conf >= 0.88 && iosRankConsistentWithCar(s.bestMatch.car, s.rk.max, s.vis.isGold)) continue;

      let kL = -1, kR = -1;
      for (let i = k - 1; i >= 0; i--) if (trustedSet.has(i)) { kL = i; break; }
      for (let i = k + 1; i < slots.length; i++) if (trustedSet.has(i)) { kR = i; break; }
      if (kL < 0 || kR < 0) continue;

      const carL = slots[kL].bestMatch.car;
      const carR = slots[kR].bestMatch.car;
      const clsSpan = (IOS_CLS_ORD[iosEffGarageCls(carR)] ?? 9) - (IOS_CLS_ORD[iosEffGarageCls(carL)] ?? 9);
      if (clsSpan < 0 || clsSpan > 1) continue;
      if (clsSpan === 0 && ((Number(carR.rank) || 0) - (Number(carL.rank) || 0) > 1200 || (Number(carR.rank) || 0) < (Number(carL.rank) || 0))) continue;

      const winCars = sorted.filter(c => {
        if (anchoredIds.has(c.id)) return false;
        if (iosGarageOrderCmp(carL, c) <= 0 && iosGarageOrderCmp(c, carR) <= 0) return true;
        // 兼容国服微调满改分导致同阶相邻 ±15 分轻微错位（如 Audi R18 4705 实排在 4709~4720 之间）
        const cCls = iosEffGarageCls(c);
        if (clsSpan === 0 && cCls === iosEffGarageCls(carL)) {
          const r = Number(c.rank) || 0;
          return r >= (Number(carL.rank) || 0) - 15 && r <= (Number(carR.rank) || 0) + 15;
        }
        return false;
      });
      const maxWin = clsSpan === 0 ? 36 : 14;
      if (!winCars.length || winCars.length > maxWin) continue;
      const strictWinCars = winCars.filter(c => iosGarageOrderCmp(carL, c) <= 0 && iosGarageOrderCmp(c, carR) <= 0);

      const rankValid = winCars.filter(c => {
        if (s.rk.max == null) return true;
        if (!iosRankConsistentWithCar(c, s.rk.max, s.vis.isGold)) return false;
        if (s.isExactMax && c.rank > 0 && Math.abs(c.rank - s.rk.max) > 35) return false;
        return true;
      });
      if (!rankValid.length) continue;

      // Tier A-Rank：金车/满星车在局部物理顺序窗口内满改分唯一精确命中（解决跨阶近分如 2627/2633/2704/2836/3627）
      if (s.isExactMax && s.rk.max != null) {
        const exactInWin = rankValid.filter(c => Number(c.rank) === s.rk.max);
        if (exactInWin.length === 1) {
          const eCar = exactInWin[0];
          const globalConflict = !isOutlier && s.bestMatch && s.bestMatch.car && s.bestMatch.car.id !== eCar.id && s.bestMatch.conf >= 0.90;
          if (!globalConflict) {
            s.bestMatch = {
              car: eCar,
              suggestedCar: eCar,
              conf: 0.93,
              ambiguous: false,
              gap: 1.0,
              candidates: [{ car: eCar, score: 0.93 }],
              reason: "车库顺序 + 金车/满星满改分精确命中",
            };
            trustedSet.add(k);
            anchoredIds.add(eCar.id);
            outlierSet.delete(k);
            resolvedAny = true;
            continue;
          }
        }
      }

      // Tier A-StarRank：非满星模糊卡在局部车库窗口内精确命中 Wiki/国服逐星改满分表（车名被微信压糊时也能精准捞回）
      if (!s.isExactMax && s.rk && s.rk.max != null && winCars.length <= 24) {
        const spCars = (RAW_DATA.star_specs && RAW_DATA.star_specs.cars) || {};
        const slotBpReq = s.bp ? s.bp.req : null;
        const exactStarHits = [];
        for (const c of rankValid) {
          const sp = spCars[c.id];
          if (!sp || !sp.r) continue;
          const cms = getMaxStars(c);
          let hitSt = null;
          for (const [stS, rkVal] of Object.entries(sp.r)) {
            const st = Number(stS);
            if (slotBpReq != null && st === cms) continue;
            if (Math.abs(Number(rkVal) - s.rk.max) <= 3) {
              if (slotBpReq != null && sp.b && sp.b[stS] != null && Number(sp.b[stS]) !== slotBpReq) continue;
              hitSt = st;
              break;
            }
          }
          if (hitSt != null) exactStarHits.push(c);
        }
        if (exactStarHits.length === 1) {
          const eCar = exactStarHits[0];
          const eScore = iosScoreCarInWindow(idxMap.get(eCar.id), s.rawName, s.rk.max, false);
          const qLenS = iosNormKey(s.rawName).length;
          const globalConflict = !isOutlier && s.bestMatch && s.bestMatch.car && s.bestMatch.car.id !== eCar.id && s.bestMatch.conf >= 0.85;
          if (!globalConflict && qLenS >= 2 && eScore >= 0.42) {
            s.bestMatch = {
              car: eCar,
              suggestedCar: eCar,
              conf: 0.91,
              ambiguous: false,
              gap: 1.0,
              candidates: [{ car: eCar, score: 0.91 }],
              reason: "车库顺序 + 精确逐星改满分表唯一命中",
            };
            trustedSet.add(k);
            anchoredIds.add(eCar.id);
            outlierSet.delete(k);
            resolvedAny = true;
            continue;
          }
        }
      }

      const scored = rankValid.map(c => ({
        car: c,
        score: iosScoreCarInWindow(idxMap.get(c.id), s.rawName, s.rk.max, s.isExactMax),
      })).sort((a, b) => (b.score - a.score) || (b.car.rank - a.car.rank));

      const top1 = scored[0], top2 = scored[1] || null;
      const gap = top2 ? (top1.score - top2.score) : 1.0;
      const qLen = iosNormKey(s.rawName).length;
      const wideBeginnerWin = winCars.length > 14;
      const minScoreA = wideBeginnerWin ? 0.55 : 0.42;
      const minGapA = wideBeginnerWin ? 0.16 : 0.14;

      // Tier A：局部物理窗口内，残缺 OCR + 性能分形成明确唯一胜者
      if (qLen >= (wideBeginnerWin ? 3 : 2) && top1.score >= minScoreA && (rankValid.length === 1 || gap >= minGapA)) {
        s.bestMatch = {
          car: top1.car,
          suggestedCar: top1.car,
          conf: Math.max(0.90, Math.min(0.96, 0.50 + top1.score * 0.48)),
          ambiguous: false,
          gap: Math.round(gap * 1000) / 1000,
          candidates: scored.slice(0, 6),
          reason: isOutlier ? "车库顺序纠偏 + 局部特征唯一命中" : "车库顺序夹逼 + 局部特征唯一命中",
        };
        trustedSet.add(k);
        anchoredIds.add(top1.car.id);
        outlierSet.delete(k);
        resolvedAny = true;
        continue;
      }

      // Tier B：左右紧邻直接夹逼（kR - kL === 2）且严格顺序窗口内仅有唯一 1 辆车满足性能分约束
      const strictRankValid = strictWinCars.filter(c => rankValid.includes(c));
      if (kR - kL === 2 && strictWinCars.length === 1 && strictRankValid.length === 1) {
        const sCar = strictRankValid[0];
        const globalConflict = !isOutlier && s.bestMatch && s.bestMatch.car && s.bestMatch.car.id !== sCar.id && s.bestMatch.conf >= 0.92;
        if (!globalConflict) {
          s.bestMatch = {
            car: sCar,
            suggestedCar: sCar,
            conf: 0.90,
            ambiguous: false,
            gap: 1.0,
            candidates: scored.slice(0, 6),
            reason: isOutlier ? "车库相邻唯一空位纠偏命中" : "车库相邻唯一空位夹逼命中",
          };
          trustedSet.add(k);
          anchoredIds.add(sCar.id);
          outlierSet.delete(k);
          resolvedAny = true;
          continue;
        }
      }

      // 未命中 Tier A/B 时先跳过，待迭代结束后统一填充 Tier C 精准候选
    }
    if (!resolvedAny) break;
  }

  // 4) Tier C：迭代结束后仍未解出的卡绝不盲猜，但把夹逼后的精准候选置于手动下拉框顶部
  for (let k = 0; k < slots.length; k++) {
    const s = slots[k];
    if (trustedSet.has(k)) continue;
    const isOutlier = outlierSet.has(k);
    if (!isOutlier && s.bestMatch && s.bestMatch.car) continue;
    let kL = -1, kR = -1;
    for (let i = k - 1; i >= 0; i--) if (trustedSet.has(i)) { kL = i; break; }
    for (let i = k + 1; i < slots.length; i++) if (trustedSet.has(i)) { kR = i; break; }
    if (kL < 0 || kR < 0) continue;
    const carL = slots[kL].bestMatch.car, carR = slots[kR].bestMatch.car;
    const clsSpan = (IOS_CLS_ORD[iosEffGarageCls(carR)] ?? 9) - (IOS_CLS_ORD[iosEffGarageCls(carL)] ?? 9);
    if (clsSpan < 0 || clsSpan > 1) continue;
    if (clsSpan === 0 && ((Number(carR.rank) || 0) - (Number(carL.rank) || 0) > 480 || (Number(carR.rank) || 0) < (Number(carL.rank) || 0))) continue;
    const winCars = sorted.filter(c => !anchoredIds.has(c.id) && iosGarageOrderCmp(carL, c) <= 0 && iosGarageOrderCmp(c, carR) <= 0);
    if (!winCars.length || winCars.length > 14) continue;
    const rankValid = winCars.filter(c => {
      if (s.rk.max == null) return true;
      if (!iosRankConsistentWithCar(c, s.rk.max, s.vis.isGold)) return false;
      if (s.isExactMax && c.rank > 0 && Math.abs(c.rank - s.rk.max) > 35) return false;
      return true;
    });
    if (!rankValid.length) continue;
    const scored = rankValid.map(c => ({
      car: c,
      score: iosScoreCarInWindow(idxMap.get(c.id), s.rawName, s.rk.max, s.isExactMax),
    })).sort((a, b) => (b.score - a.score) || (b.car.rank - a.car.rank));
    const top1 = scored[0], top2 = scored[1] || null;
    const gap = top2 ? (top1.score - top2.score) : 1.0;
    s.bestMatch = {
      car: null,
      suggestedCar: top1.car,
      conf: Math.min(0.58, top1.score),
      ambiguous: true,
      gap: Math.round(gap * 1000) / 1000,
      candidates: scored.slice(0, 6),
      reason: `车库顺序缩小至 ${rankValid.length} 辆候选（${rankValid.slice(0, 3).map(c => c.en).join(" / ")}），请人工确认`,
    };
  }
}

function iosComputeScanGaps(items) {
  const scannedIds = new Set((items || []).filter(x => x.car).map(x => x.car.id));
  if (scannedIds.size < 6) return [];
  const sorted = iosGetGarageSortedCars();
  const gaps = [];
  for (const cls of ["D", "C", "B", "A", "S", "R"]) {
    const clsCars = sorted.filter(c => iosEffGarageCls(c) === cls);
    const hitIdx = [];
    for (let i = 0; i < clsCars.length; i++) if (scannedIds.has(clsCars[i].id)) hitIdx.push(i);
    if (hitIdx.length < 3) continue;
    for (let h = 0; h < hitIdx.length - 1; h++) {
      const a = hitIdx[h], b = hitIdx[h + 1];
      const miss = b - a - 1;
      if (miss >= 8) {
        gaps.push({ cls, fromCar: clsCars[a].en, toCar: clsCars[b].en, missCount: miss });
      }
    }
  }
  return gaps;
}

function iosMatchByExactMaxRank(rkMax, ocrText, currentBest) {
  if (rkMax == null || rkMax < 900 || rkMax > 6500) return null;
  const exact = RAW_DATA.cars.filter(c => Number(c.rank) === rkMax);
  if (exact.length !== 1) return null;
  const near = RAW_DATA.cars.filter(c => Math.abs(Number(c.rank) - rkMax) <= 4);
  if (near.length !== 1) return null;
  const cand = exact[0];
  if (currentBest && currentBest.car && currentBest.car.id !== cand.id && currentBest.conf >= 0.80) return null;
  // 严格校验可读 OCR 车名：若 OCR 清晰指向另一辆车（如 CENTENARIO ≠ McLaren 765LT），严禁凭误读性能分劫持改车！
  const qClean = iosReadableOcrKey(ocrText);
  if (qClean.length >= 4 && iosNamesConflict(ocrText, "", cand)) return null;
  if (qClean.length >= 3) {
    const pureName = iosMatchCarName(ocrText, "", null, false);
    if (pureName.car && pureName.car.id !== cand.id && pureName.conf >= 0.85) return null;
  }
  const qLen = qClean.length;
  return {
    car: cand,
    suggestedCar: cand,
    conf: qLen >= 2 ? 0.93 : 0.91,
    ambiguous: false,
    gap: 1.0,
    candidates: [{ car: cand, score: 0.93 }],
    reason: "金车/满星精确满改分唯一命中",
    exactRankOnly: qLen < 2,
  };
}

// 全库 353 车逐星精确表反查：用 (可见星级 + 星级改满分 + 图纸分母 + 局部OCR) 捞回字糊但分数清晰的真实车卡，避免被误折叠
function iosMatchByStarRankSpec(vis, rk, bp, ocrText, currentBest) {
  const rkMax = rk && rk.max != null ? Number(rk.max) : null;
  if (rkMax == null || rkMax < 800 || rkMax > 6500) return null;
  if (currentBest && currentBest.car && !currentBest.ambiguous && currentBest.conf >= 0.85) return null;
  const spCars = (RAW_DATA.star_specs && RAW_DATA.star_specs.cars) || {};
  const qNorm = iosNormKey(ocrText || "");
  const qFuzzy = iosOcrFuzzyKey(ocrText || "");
  const digitsInOcr = (String(ocrText || "").match(/\d{2,}/g) || []);
  const idx = iosBuildCarMatchIndex();
  const idxById = new Map(idx.map(e => [e.car.id, e]));
  const useExactStar = Boolean(vis && !vis.promoBlocked && !vis.isGold && !vis.isMaxBadge && vis.visStars >= 1);
  const useMaxStar = Boolean(vis && (vis.isGold || vis.isMaxBadge));
  const bpReq = (bp && bp.req != null) ? Number(bp.req) : null;

  const hits = [];
  for (const c of RAW_DATA.cars) {
    const sp = spCars[c.id];
    if (!sp || !sp.r) continue;
    const ms = getMaxStars(c);
    let starsToCheck;
    if (useMaxStar) starsToCheck = [ms];
    else if (useExactStar) {
      if (vis.visStars > ms) continue;
      starsToCheck = [vis.visStars];
    } else {
      starsToCheck = Object.keys(sp.r).map(Number).filter(s => s >= 1 && s <= ms && !(bpReq != null && s === ms));
    }
    let bestHit = null;
    for (const st of starsToCheck) {
      const targetRk = sp.r[String(st)];
      if (targetRk == null) continue;
      const d = Math.abs(Number(targetRk) - rkMax);
      if (d > 8) continue;
      let bpHit = false;
      if (bpReq != null && sp.b && sp.b[String(st)] != null) {
        if (Number(sp.b[String(st)]) !== bpReq) continue; // 图纸分母矛盾直接排除
        bpHit = true;
      }
      if (!bestHit || d < bestHit.d || (d === bestHit.d && bpHit && !bestHit.bpHit)) {
        bestHit = { st, d, bpHit };
      }
    }
    if (!bestHit) continue;
    // 计算局部 OCR 佐证（如 "en 50" 中的 "50" 命中 Ferrari J50）
    let ocrSupport = false;
    let ocrBonus = 0;
    const entry = idxById.get(c.id);
    if (entry && qNorm.length >= 2) {
      for (const k of entry.keys) {
        if ((qNorm.length >= 3 && (k.includes(qNorm) || qNorm.includes(k))) || iosSeqSim(qNorm, k) >= 0.42) {
          ocrSupport = true; ocrBonus = Math.max(ocrBonus, 0.14);
        }
      }
      for (const fk of entry.fkeys) {
        if (iosSeqSim(qFuzzy, fk) >= 0.44) {
          ocrSupport = true; ocrBonus = Math.max(ocrBonus, 0.12);
        }
      }
      for (const dig of digitsInOcr) {
        if (entry.keys.some(k => k.includes(dig))) {
          ocrSupport = true; ocrBonus = Math.max(ocrBonus, 0.15);
        }
      }
    }
    const baseScore = Math.max(0.56, 0.84 - bestHit.d * 0.025 + (bestHit.bpHit ? 0.12 : 0) + ocrBonus);
    hits.push({ car: c, score: Math.min(0.96, baseScore), d: bestHit.d, st: bestHit.st, bpHit: bestHit.bpHit, ocrSupport });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => (b.score - a.score) || (a.d - b.d) || (b.car.rank - a.car.rank));
  const top1 = hits[0];
  const top2 = hits[1] || null;

  // 严格自动确车门槛：全库唯一命中（或分差极悬殊 / 精确分+精确图纸双命中碾压无图纸候选）且具备 图纸吻合 / 局部OCR佐证 / 原候选命中 之一，且严禁与清晰可读 OCR 车名矛盾
  const inPrevCands = Boolean(currentBest && currentBest.candidates && currentBest.candidates.some(x => x.car && x.car.id === top1.car.id));
  const strictlyUnique = (hits.length === 1 && top1.d <= 5)
    || (top1.d === 0 && top1.bpHit && (!top2 || top2.d >= 4))
    || (top1.d <= 2 && (!top2 || top2.d >= 8));
  const corroborated = Boolean(top1.bpHit || top1.ocrSupport || inPrevCands);
  const qReadable = iosReadableOcrKey(ocrText);
  const pureNameMatch = qReadable.length >= 3 ? iosMatchCarName(ocrText, "", null, false) : null;
  const ocrMatchesOtherCar = Boolean(pureNameMatch && pureNameMatch.car && pureNameMatch.car.id !== top1.car.id && pureNameMatch.conf >= 0.85);
  const ocrContradictsTop1 = ocrMatchesOtherCar || (qReadable.length >= 6 && !top1.ocrSupport && iosNamesConflict(ocrText, "", top1.car));
  if (strictlyUnique && corroborated && !ocrContradictsTop1) {
    const why = top1.bpHit ? "星级改满分+图纸分母唯一命中" : (top1.ocrSupport ? "星级改满分+局部车名唯一命中" : "星级改满分+候选唯一命中");
    return {
      car: top1.car,
      suggestedCar: top1.car,
      conf: Math.max(0.89, Math.round(top1.score * 1000) / 1000),
      ambiguous: false,
      gap: top2 ? Math.round((top1.score - top2.score) * 1000) / 1000 : 1.0,
      candidates: hits.slice(0, 6).map(h => ({ car: h.car, score: h.score })),
      reason: why,
    };
  }
  // 多候选或缺少第二佐证：绝不盲猜自动勾选，但把精确反查出的 1~6 个候选置顶供 1 秒确认（不再被折叠当垃圾帧！）
  if (hits.length <= 6) {
    return {
      car: null,
      suggestedCar: top1.car,
      conf: Math.min(0.58, Math.round(top1.score * 1000) / 1000),
      ambiguous: true,
      gap: top2 ? Math.round((top1.score - top2.score) * 1000) / 1000 : 0.20,
      candidates: hits.slice(0, 6).map(h => ({ car: h.car, score: h.score })),
      reason: `按 ${useExactStar ? vis.visStars + "★ " : ""}性能分 ${rkMax} 反查到 ${hits.length} 辆候选车（请一键确认）`,
    };
  }
  return null;
}

// 统一帧级决策入口（L3 单一编排点：同帧列序夹逼 → 全库逐星精确表反查 → 孤立单卡安全护栏）
function iosResolveFrameSlots(slotEntries) {
  if (!slotEntries || !slotEntries.length) return;
  if (!iosScanState.aborted && slotEntries.length >= 3) {
    iosBracketResolveFrameSlots(slotEntries);
  }
  for (const s of slotEntries) {
    if (!s.bestMatch || !s.bestMatch.car || s.bestMatch.ambiguous || s.bestMatch.conf < 0.85) {
      const mSpec = iosMatchByStarRankSpec(s.vis, s.rk, s.bp, s.rawName, s.bestMatch);
      if (mSpec && (mSpec.car || !s.bestMatch || !s.bestMatch.car)) {
        s.bestMatch = mSpec;
      }
    }
  }
  // 单卡孤立帧仅凭满改分且无任何 OCR 佐证时降为待核对，避免单数字误读无邻居校验直接勾选
  if (slotEntries.length === 1 && slotEntries[0].bestMatch && slotEntries[0].bestMatch.exactRankOnly) {
    slotEntries[0].bestMatch.conf = 0.82;
  }
}

