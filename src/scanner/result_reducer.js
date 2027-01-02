// [Layer: Scanner L4 - Multi-Frame Reducer, Dedup & Transparent Bucketing]
function iosMergeBestObs(existing, cand) {
  const rankKey = d => [
    d.isGold ? 2 : (d.isMaxBadge ? 1 : 0),
    d.fieldConf && d.fieldConf.stars === "high" ? 2 : (d.fieldConf && d.fieldConf.stars === "inferred" ? 1 : 0),
    d.promoBlocked ? 0 : 1,
    d.matchConf || 0,
    d.starMaxRank ? 1 : 0,
  ];
  const a = rankKey(cand), b = rankKey(existing);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? cand : existing;
  }
  return existing;
}


function iosFpStatsAndCorr(fpA, fpB, len) {
  if (!fpA || !fpB || fpA.length < len || fpB.length < len) return null;
  let sumA = 0, sumB = 0, madSum = 0;
  for (let i = 0; i < len; i++) {
    sumA += fpA[i];
    sumB += fpB[i];
    madSum += Math.abs(fpA[i] - fpB[i]);
  }
  const meanA = sumA / len, meanB = sumB / len;
  let varA = 0, varB = 0, cov = 0;
  for (let i = 0; i < len; i++) {
    const da = fpA[i] - meanA, db = fpB[i] - meanB;
    varA += da * da;
    varB += db * db;
    cov += da * db;
  }
  const stdA = Math.sqrt(varA / len);
  const stdB = Math.sqrt(varB / len);
  const corr = (stdA > 1e-6 && stdB > 1e-6) ? (cov / (len * stdA * stdB)) : 0;
  return { mad: madSum / len, stdA, stdB, corr };
}

// 检查全库 353 车中是否存在另一辆车可在相同 (星级/满改状态, 性能分, 图纸) 下撞分：
// 只要存在任何同分候选、促销遮挡、缺失性能分或缺失可见星级，一律禁止跳过当帧 OCR！
function iosRankStateHasOtherCandidates(car, ev) {
  if (!car || !ev || ev.rkMax == null || ev.promoBlocked) return true;
  const rkMax = Number(ev.rkMax);
  const spCars = (RAW_DATA.star_specs && RAW_DATA.star_specs.cars) || {};
  if (ev.isGold || ev.isMaxBadge) {
    for (const c2 of RAW_DATA.cars) {
      if (c2.id === car.id) continue;
      if (Math.abs(Number(c2.rank) - rkMax) <= 15) return true;
    }
    return false;
  }
  // 非满星/非金车：若未读到可见星级，可能与其他车不同星级撞分 → 不安全，必须实跑 OCR
  const st = Number(ev.visStars || 0);
  if (st < 1) return true;
  const stKey = String(st);
  const bpReq = ev.bpReq != null ? Number(ev.bpReq) : null;
  for (const c2 of RAW_DATA.cars) {
    if (c2.id === car.id) continue;
    const sp2 = spCars[c2.id];
    const r2 = sp2 && sp2.r && sp2.r[stKey] != null ? Number(sp2.r[stKey]) : null;
    if (r2 == null || Math.abs(r2 - rkMax) > 15) continue;
    if (bpReq != null && sp2.b && sp2.b[stKey] != null && Number(sp2.b[stKey]) !== bpReq) continue;
    return true;
  }
  return false;
}

// 安全 OCR 缓存查询（绝不以牺牲正确性换速度）：
// 1) Cache 关闭、促销遮挡、无性能分、存在全库同分候选车 → 全部强制回落真实 OCR
// 2) 严格校验视觉状态/性能分/图纸完全一致 + 双指纹必须具备真实纹理方差(std>=12)、高相关性(corr>=0.96)与极小像素差(MAD<8.5)
function iosFindCachedNameMatch(sig, cache) {
  if (iosScanState.disableOcrCache) return null;
  if (!sig || !sig.nameFp || !sig.artFp || !sig.ev || !cache || !cache.length) return null;
  const ev = sig.ev;
  // 无性能分或促销遮挡时绝不跳过当帧 OCR
  if (ev.rkMax == null || ev.promoBlocked) return null;

  let best = null, bestScore = 1e9;
  for (let ci = cache.length - 1; ci >= Math.max(0, cache.length - 48); ci--) {
    const entry = cache[ci];
    if (!entry || !entry.nameFp || !entry.artFp || !entry.ev || !entry.match || !entry.match.car) continue;
    const eev = entry.ev;
    // 1) 独立视觉状态必须完全一致
    if (ev.owned !== eev.owned || ev.isGold !== eev.isGold || ev.isMaxBadge !== eev.isMaxBadge || ev.isKeyLocked !== eev.isKeyLocked || ev.promoBlocked !== eev.promoBlocked) continue;
    if (ev.visStars !== eev.visStars) continue;

    // 2) 独立性能分与图纸必须严格一致（且不得存在全库同分候选撞车风险！）
    if (!iosRankConsistentWithCar(entry.match.car, ev.rkMax, ev.isGold)) continue;
    if (eev.rkMax == null || Math.abs(ev.rkMax - eev.rkMax) > 4) continue;
    if (ev.rkCur != null && eev.rkCur != null && Math.abs(ev.rkCur - eev.rkCur) > 4) continue;
    if ((ev.rkCur != null) !== (eev.rkCur != null)) continue;
    if (ev.bpReq !== eev.bpReq || ev.bpCur !== eev.bpCur) continue;
    if (iosRankStateHasOtherCandidates(entry.match.car, ev)) continue;

    // 3) 纹理方差 + 皮尔逊相关 + 紧像素差三重校验（拒绝平底/低清/合成近似指纹绕过）
    const nSt = iosFpStatsAndCorr(sig.nameFp, entry.nameFp, 240);
    if (!nSt || nSt.stdA < 12 || nSt.stdB < 12 || nSt.corr < 0.96 || nSt.mad >= 8.5) continue;

    const aSt = iosFpStatsAndCorr(sig.artFp, entry.artFp, 384);
    if (!aSt || aSt.stdA < 12 || aSt.stdB < 12 || aSt.corr < 0.96 || aSt.mad >= 8.5) continue;

    const score = nSt.mad + aSt.mad;
    if (score < bestScore) { bestScore = score; best = entry; }
  }
  return best;
}

// 检查两条映射到同一 car.id 的已匹配观测是否存在实质冲突（防止 matched->matched 合并悄悄吞掉异车或状态冲突观测）
function iosCheckMatchedMergeConflict(prevM, cand) {
  if (!prevM || !cand) return { conflicted: false };
  if (Boolean(prevM.owned) !== Boolean(cand.owned) || Boolean(prevM.isGold) !== Boolean(cand.isGold) || Boolean(prevM.isKeyLocked) !== Boolean(cand.isKeyLocked)) {
    return { conflicted: true, reasonCode: "matched_state_conflict", reasonText: "拥有/金车/钥匙状态冲突" };
  }
  if (!prevM.promoBlocked && !cand.promoBlocked && prevM.stars != null && cand.stars != null && prevM.stars !== cand.stars) {
    return { conflicted: true, reasonCode: "matched_stars_conflict", reasonText: `星级冲突 (${prevM.stars}★ vs ${cand.stars}★)` };
  }
  if (prevM.starMaxRank != null && cand.starMaxRank != null && Math.abs(prevM.starMaxRank - cand.starMaxRank) > 15) {
    return { conflicted: true, reasonCode: "matched_rank_conflict", reasonText: `性能上限分冲突 (${prevM.starMaxRank} vs ${cand.starMaxRank})` };
  }
  if (prevM.bpReq != null && cand.bpReq != null && prevM.bpReq !== cand.bpReq) {
    return { conflicted: true, reasonCode: "matched_bp_conflict", reasonText: `图纸分母冲突 (/${prevM.bpReq} vs /${cand.bpReq})` };
  }
  // 同车两帧可能一帧读到品牌行("AUTOMOBILI PININFARINA LL")、另一帧读到短/模糊型号行("BSS" / "SIXTEEN II")：
  // 仅当某帧 OCR 清晰指向全库另一辆不同车(pureName>=0.85)，或两帧长车名(>=6)均与当前车名无词级重合且互斥时，才判为真 OCR 冲突
  const ocrPointsToOtherCar = (raw, car) => {
    const q = iosReadableOcrKey(raw);
    if (!car || q.length < 4) return false;
    const pm = iosMatchCarName(raw, "", null, false);
    return Boolean(pm && pm.car && pm.car.id !== car.id && pm.conf >= 0.85);
  };
  if (ocrPointsToOtherCar(cand.rawName, prevM.car) || ocrPointsToOtherCar(prevM.rawName, prevM.car)) {
    return { conflicted: true, reasonCode: "matched_ocr_conflict", reasonText: `OCR 车名冲突 (${prevM.rawName} vs ${cand.rawName})` };
  }
  const qPrev = iosReadableOcrKey(prevM.rawName);
  const qCand = iosReadableOcrKey(cand.rawName);
  if (qPrev.length >= 6 && qCand.length >= 6 && iosNamesConflict(cand.rawName, prevM.rawName, prevM.car) && iosNamesConflict(prevM.rawName, cand.rawName, prevM.car)) {
    return { conflicted: true, reasonCode: "matched_ocr_conflict", reasonText: `OCR 车名冲突 (${prevM.rawName} vs ${cand.rawName})` };
  }
  const mad = iosArtFpMad(prevM._artFp, cand._artFp);
  if (mad != null && mad >= 52.0) {
    // 实拍录屏中金车/R车自带动态流光扫过与 4~6px 滑屏抖动（同一辆车实测 MAD 可达 30~42）：
    // 仅当卡面差异极大(MAD>=52)且缺少双方清晰车名共识、或该车在当前分数下存在同分撞车风险时，才判定为卡面冲突
    const bothNamedSame = iosReadableOcrKey(prevM.rawName).length >= 3
      && iosReadableOcrKey(cand.rawName).length >= 3
      && !iosNamesConflict(cand.rawName, prevM.rawName, prevM.car);
    const hasRankCollision = prevM.car && iosRankStateHasOtherCandidates(prevM.car, {
      isGold: Boolean(prevM.isGold),
      isMaxBadge: Boolean(prevM.isMaxBadge),
      promoBlocked: Boolean(prevM.promoBlocked),
      visStars: prevM.stars || 0,
      rkMax: prevM.starMaxRank,
      bpReq: prevM.bpReq,
    });
    if (!bothNamedSame || hasRankCollision) {
      return { conflicted: true, reasonCode: "matched_artfp_conflict", reasonText: `卡面图像差异过大 (MAD=${mad.toFixed(1)})` };
    }
  }
  return { conflicted: false };
}


const IOS_MAX_ARCHIVED_DUPES = 200;
const IOS_MAX_ARCHIVED_THUMBS = 60;

// 提取可读 OCR 规范键（排除 "(未能识出车名)" 等系统占位文案）
function iosReadableOcrKey(raw) {
  const s = String(raw || "").trim();
  if (!s || s.startsWith("(") || s.startsWith("（")) return "";
  return iosNormKey(s);
}

function iosArtFpMad(fpA, fpB) {
  if (!fpA || !fpB || fpA.length < 384 || fpB.length < 384) return null;
  let diff = 0;
  for (let j = 0; j < 384; j++) diff += Math.abs(fpA[j] - fpB[j]);
  return diff / 384;
}

// 两个可读 OCR 车名是否互相冲突（冲突则硬否决去重/合并，绝不误删不同车）
function iosNamesConflict(rawA, rawB, carB) {
  const ka = iosReadableOcrKey(rawA);
  const kb = iosReadableOcrKey(rawB);
  if (ka.length < 3) return false;
  const fa = iosOcrFuzzyKey(rawA);
  if (kb.length >= 3) {
    const fb = iosOcrFuzzyKey(rawB);
    if (ka === kb || fa === fb || ka.includes(kb) || kb.includes(ka) || fa.includes(fb) || fb.includes(fa)) return false;
    if (Math.max(iosSeqSim(ka, kb), iosSeqSim(fa, fb)) >= 0.58) return false;
  }
  if (carB && carB.en) {
    const kc = iosNormKey(carB.en);
    const fc = iosOcrFuzzyKey(carB.en);
    if (kc === ka || fc === fa || kc.includes(ka) || ka.includes(kc) || fc.includes(fa) || fa.includes(fc)) return false;
    if (Math.max(iosSeqSim(ka, kc), iosSeqSim(fa, fc)) >= 0.58) return false;
    return true;
  }
  return kb.length >= 3;
}

// 提取观测的主身份 ID（来自已确认 car、suggestedCar 或唯一强候选）
function iosExtractPrimaryIdentityId(obs) {
  if (!obs) return "";
  if (obs.car && obs.car.id) return obs.car.id;
  if (obs.suggestedCar && obs.suggestedCar.id) return obs.suggestedCar.id;
  if (obs.candidates && obs.candidates.length === 1 && obs.candidates[0] && obs.candidates[0].car && (obs.candidates[0].score || 0) >= 0.60) {
    return obs.candidates[0].car.id;
  }
  return "";
}

function iosExtractStrongCandIdSet(obs) {
  const s = new Set();
  if (!obs) return s;
  if (obs.car && obs.car.id) s.add(obs.car.id);
  if (obs.suggestedCar && obs.suggestedCar.id) s.add(obs.suggestedCar.id);
  if (Array.isArray(obs.candidates)) {
    for (const c of obs.candidates) {
      if (c && c.car && c.car.id && (c.score || 0) >= 0.60) s.add(c.car.id);
    }
  }
  return s;
}

// 统一单一身份判定器（L4 两条去重路径共享：matched_prune 与 unmatched_merge 严格遵循同一证据优先级）
// 核心铁律：显式身份冲突（不同车 ID / 互斥强候选 / 多候选未决 / OCR 冲突 / 分数图纸状态冲突）拥有绝对否决权，
//           近似图像指纹 artFp MAD 永远不得凌驾于身份冲突之上！
function iosJudgeIdentityRelation(a, b, matchedIds, sigA) {
  if (!a || !b) return { relation: "uncertain", proofCode: "missing_obs", proofText: "观测为空" };

  // 0) 若 a 明确标记为与 b 冲突的保留观测，绝对禁止再剪枝回 b
  if (a.conflictWithUid && b.uid && a.conflictWithUid === b.uid) {
    return { relation: "conflict", proofCode: "explicit_matched_conflict", proofText: "已标记为同车ID冲突观测，禁止剪枝" };
  }

  // 1) 硬冲突否决：显式主身份 ID 冲突（修补 P0-A：即使 artFp MAD=5 也绝不能把 DBS 770 合并到 Apex AP-0）
  const idA = iosExtractPrimaryIdentityId(a);
  const idB = iosExtractPrimaryIdentityId(b);
  if (idA && idB && idA !== idB) {
    return { relation: "conflict", proofCode: "identity_id_conflict", proofText: `候选车型 ID 明确冲突 (${idA} ≠ ${idB})` };
  }

  // 2) 硬冲突否决：强候选集合完全无交集（如各自高分候选指向不同车）
  const setA = iosExtractStrongCandIdSet(a);
  const setB = iosExtractStrongCandIdSet(b);
  if (setA.size > 0 && setB.size > 0) {
    let overlap = false;
    for (const id of setA) { if (setB.has(id)) { overlap = true; break; } }
    if (!overlap) {
      return { relation: "conflict", proofCode: "disjoint_candidates", proofText: "强候选车型集合无交集" };
    }
  }

  // 3) 硬冲突否决：对已确认车剪枝时，若未匹配观测存在其他尚未入库的相近多候选（如 [DBS, Apex] 中仅 Apex 已确认），严禁静默剪枝
  if (b.car && b.car.id && Array.isArray(a.candidates) && a.candidates.length >= 2) {
    const topScore = (a.candidates[0] && a.candidates[0].score) ? a.candidates[0].score : 0;
    const hasUnconfirmedAlt = a.candidates.some(
      x => x && x.car && x.car.id !== b.car.id && !(matchedIds && matchedIds.has(x.car.id)) && (x.score || 0) >= topScore - 0.15
    );
    if (hasUnconfirmedAlt) {
      return { relation: "conflict", proofCode: "ambiguous_multi_candidate", proofText: "存在其他未确认相近候选，禁止误剪枝" };
    }
  }

  // 4) 硬冲突否决：可读 OCR 车名冲突
  if (iosNamesConflict(a.rawName, b.rawName, b.car) || iosNamesConflict(b.rawName, a.rawName, a.car)) {
    return { relation: "conflict", proofCode: "ocr_name_conflict", proofText: "OCR 车名互相冲突" };
  }

  // 5) 硬冲突否决：性能分或图纸分母冲突
  if (a.starMaxRank != null && b.starMaxRank != null && Math.abs(a.starMaxRank - b.starMaxRank) > 15) {
    return { relation: "conflict", proofCode: "rank_conflict", proofText: "星级上限分冲突" };
  }
  if (a.curRank != null && b.curRank != null && Math.abs(a.curRank - b.curRank) > 25) {
    return { relation: "conflict", proofCode: "cur_rank_conflict", proofText: "当前性能分冲突" };
  }
  if (a.bpReq != null && b.bpReq != null && a.bpReq !== b.bpReq) {
    return { relation: "conflict", proofCode: "bp_conflict", proofText: "图纸分母冲突" };
  }

  // 6) 硬冲突否决：关键状态冲突（拥有 / 金车 / 缺钥匙）
  const sameCoreState = (Boolean(a.owned) === Boolean(b.owned) && Boolean(a.isGold) === Boolean(b.isGold) && Boolean(a.isKeyLocked) === Boolean(b.isKeyLocked));
  if (!sameCoreState) {
    return { relation: "conflict", proofCode: "state_conflict", proofText: "拥有/金车/钥匙状态冲突" };
  }

  // 7) 硬冲突否决：卡面画面指纹差异过大
  const fpA = (sigA && sigA.artFp) ? sigA.artFp : a._artFp;
  const fpB = b._artFp;
  const mad = iosArtFpMad(fpA, fpB);
  if (mad != null && mad >= 25.0) {
    return { relation: "conflict", proofCode: "artfp_conflict", proofText: `卡面指纹差异过大 (MAD=${mad.toFixed(1)})` };
  }

  // ---- 以下仅在“零硬冲突”前提下检查严格正向身份证明（绝不以同分/同星/同图纸单独判重） ----
  const ka = iosReadableOcrKey(a.rawName);
  const kb = iosReadableOcrKey(b.rawName);

  // 正向确证 1：完整可读 OCR 车名完全一致（长度 >= 5）
  if (ka.length >= 5 && kb.length >= 5 && ka === kb) {
    return { relation: "duplicate", proofCode: "exact_ocr_match", proofText: `OCR 车名完全一致 (${a.rawName})` };
  }

  // 正向确证 2：卡面画面指纹高度吻合（且零身份/候选/车名/分数/图纸/状态冲突）
  const samePromo = Boolean(a.promoBlocked) === Boolean(b.promoBlocked);
  if (mad != null && ((samePromo && mad < 18.0) || mad < 13.0)) {
    return { relation: "duplicate", proofCode: "artfp_same_card", proofText: `卡面指纹一致且零身份冲突 (MAD=${mad.toFixed(1)})` };
  }

  // 正向确证 3：仅针对已确认车，未匹配观测的唯一单候选正是该车且星级兼容、无任何冲突
  if (b.car && b.car.id && a.suggestedCar && a.suggestedCar.id === b.car.id && (!a.candidates || a.candidates.length <= 1) && (a.stars == null || b.stars == null || a.stars === b.stars)) {
    return { relation: "duplicate", proofCode: "sole_candidate_matched", proofText: `唯一候选已确认 (${b.car.en})` };
  }

  return { relation: "uncertain", proofCode: "insufficient_proof", proofText: "缺少独立身份证明，保留独立核对" };
}

// 透明三态分桶（confirmed / review / lowq）+ 显式原因码，不把低置信度隐藏成“垃圾”
function iosClassifyScanItem(u) {
  if (!u) return { bucket: "lowq", reasonCode: "empty", reasonText: "空条目" };
  if (u.car) {
    if (!u.needsReview && u.checked && u.stars != null) {
      return { bucket: "confirmed", reasonCode: u.starSource || "exact_match", reasonText: "高置信度自动确认" };
    }
    if (u.starSource === "rank_bp_estimated") {
      return { bucket: "review", reasonCode: "promo_estimated", reasonText: "促销遮挡估算，待点星确认" };
    }
    if (u.fieldConf && u.fieldConf.car === "low") {
      return { bucket: "review", reasonCode: "rank_contradiction", reasonText: "性能分与该车不符，待人工核对" };
    }
    if (u.stars == null) {
      return { bucket: "review", reasonCode: "star_unknown", reasonText: "星级证据不足，待点星" };
    }
    return { bucket: "review", reasonCode: "low_car_conf", reasonText: "车名置信度偏低，待确认" };
  }
  // P0-1：先判有效车名候选，再判低清（无分/无图纸 ≠ 残影）
  if (u.ambiguous && u.candidates && u.candidates.length >= 2) {
    return { bucket: "review", reasonCode: "name_ambiguous", reasonText: "存在多候选车型，待点选" };
  }
  if (u.suggestedCar) {
    return { bucket: "review", reasonCode: "star_spec_candidates", reasonText: "已有高匹配候选车型，待一键确认" };
  }
  const topCandScore = (u.candidates && u.candidates.length && u.candidates[0].score) ? u.candidates[0].score : 0;
  if (topCandScore >= 0.48) {
    return { bucket: "review", reasonCode: "name_candidate", reasonText: "已有有效车名候选，待人工核对" };
  }
  // P0-B：未拥有且缺失字段不静默删除，归入低清可核查区并说明原因
  if (!u.owned && !u.isKeyLocked && u.starMaxRank == null && u.bpReq == null) {
    return { bucket: "lowq", reasonCode: "unowned_missing_fields", reasonText: "未拥有且未读到车名/性能分/图纸（可能为低清未拥有车或空白占位，已保留可核查）" };
  }
  if (u.starMaxRank == null && u.bpReq == null) {
    return { bucket: "lowq", reasonCode: "no_rank_no_bp", reasonText: "无有效候选且未读到性能分与图纸（低清残帧，已保留可核查）" };
  }
  const qLen = iosReadableOcrKey(u.rawName).length;
  if (qLen < 2) {
    return { bucket: "lowq", reasonCode: "empty_ocr_no_cand", reasonText: "车名不可读且全库无相近逐星分候选（低清观测）" };
  }
  return { bucket: "lowq", reasonCode: "gibberish_ocr_no_cand", reasonText: "OCR 模糊且全库 353 车无相近候选（低清压缩观测）" };
}

function iosIsLowQualityUnmatched(u) {
  return iosClassifyScanItem(u).bucket === "lowq";
}

// 有界归档确证重复帧（防长录屏内存爆炸与 DOM 卡顿，同时保证每条路径的重复都可审计与恢复）
function iosArchiveDupeBounded(archiveArr, entry, overflowHolder) {
  if (!Array.isArray(archiveArr) || !entry || !entry.item) return;
  if (archiveArr.some(x => x && x.item && x.item.uid === entry.item.uid)) return;
  if (archiveArr.length >= IOS_MAX_ARCHIVED_DUPES) {
    if (overflowHolder) overflowHolder.overflowDupes = (overflowHolder.overflowDupes || 0) + 1;
    return;
  }
  // 超过缩略图上限后仅保留轻量元数据与恢复能力，裁剪超多冗余 base64 缩略图以控内存
  let storedItem = entry.item;
  if (archiveArr.length >= IOS_MAX_ARCHIVED_THUMBS && storedItem.thumb) {
    storedItem = Object.assign({}, storedItem, { thumb: "" });
  }
  archiveArr.push(Object.assign({}, entry, { item: storedItem }));
}

// P0-A + P0-B 修复：
// 1) 绝不静默删除任何低清未拥有观测（移除旧的“空白占位直接 continue”黑洞）
// 2) 严格调用统一 iosJudgeIdentityRelation，身份冲突绝对否决近似 artFp
function iosPruneUnmatchedAgainstMatched(unmatchedList, byCarMap, outPruned) {
  const matchedArr = Array.from(byCarMap.values());
  const matchedIds = new Set(byCarMap.keys());
  const out = [];
  for (const u of unmatchedList) {
    if (!u) continue;
    let coveredBy = null;
    let rel = null;
    for (const m of matchedArr) {
      if (!m || !m.car) continue;
      const j = iosJudgeIdentityRelation(u, m, matchedIds, null);
      if (j.relation === "duplicate") {
        coveredBy = m;
        rel = j;
        break;
      }
    }
    if (coveredBy && rel) {
      if (Array.isArray(outPruned)) {
        iosArchiveDupeBounded(outPruned, {
          obsId: u.obsId || u.uid,
          item: u,
          matchedCar: coveredBy.car,
          targetUid: coveredBy.uid,
          targetLabel: `[${coveredBy.car.cls}] ${coveredBy.car.en}`,
          path: "matched_prune",
          proofCode: rel.proofCode,
          proof: rel.proofText,
        });
      }
    } else {
      out.push(u);
    }
  }
  return out;
}

// 返回命中的已有未匹配条目与判定证据（供 media_decoder 归档可恢复重复，不再静默丢弃）
function iosFindSameUnmatchedCard(obs, sig, existingList) {
  if (!existingList || !existingList.length || !obs) return null;
  for (let i = existingList.length - 1; i >= 0; i--) {
    const ex = existingList[i];
    if (!ex) continue;
    const j = iosJudgeIdentityRelation(obs, ex, null, sig);
    if (j.relation === "duplicate") {
      return {
        match: ex,
        proofCode: j.proofCode,
        proofText: j.proofText,
      };
    }
  }
  return null;
}

function iosIsSameUnmatchedCard(obs, sig, existingList) {
  return Boolean(iosFindSameUnmatchedCard(obs, sig, existingList));
}
if (typeof window !== "undefined") window.iosIsSameUnmatchedCard = iosIsSameUnmatchedCard;

