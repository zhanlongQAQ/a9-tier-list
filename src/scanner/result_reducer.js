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


function iosFindCachedNameMatch(sig, cache) {
  if (!sig || !sig.nameFp || !sig.artFp || !sig.ev || !cache || !cache.length) return null;
  const ev = sig.ev;
  let best = null, bestScore = 1e9;
  for (let ci = cache.length - 1; ci >= Math.max(0, cache.length - 48); ci--) {
    const entry = cache[ci];
    if (!entry || !entry.nameFp || !entry.artFp || !entry.ev || !entry.match || !entry.match.car) continue;
    const eev = entry.ev;
    // 1) 独立视觉状态必须完全一致（禁止把金车/满星/未拥有状态串写到另一辆车）
    if (ev.owned !== eev.owned || ev.isGold !== eev.isGold || ev.isMaxBadge !== eev.isMaxBadge || ev.isKeyLocked !== eev.isKeyLocked || ev.promoBlocked !== eev.promoBlocked) continue;
    if (!ev.promoBlocked && ev.visStars !== eev.visStars) continue;

    // 2) 独立性能分与图纸证据不得矛盾
    if (ev.rkMax != null && !iosRankConsistentWithCar(entry.match.car, ev.rkMax, ev.isGold)) continue;
    if (ev.rkMax != null && eev.rkMax != null && Math.abs(ev.rkMax - eev.rkMax) > 8) continue;
    if (ev.rkCur != null && eev.rkCur != null && Math.abs(ev.rkCur - eev.rkCur) > 8) continue;
    if (ev.bpReq != null && eev.bpReq != null && ev.bpReq !== eev.bpReq) continue;
    if (ev.bpCur != null && eev.bpCur != null && ev.bpCur !== eev.bpCur) continue;

    // 3) 对比度归一化车名指纹 + 车体/卡面 RGB 双重视觉指纹校验
    const bothRankOk = ev.rkMax != null && eev.rkMax != null && Math.abs(ev.rkMax - eev.rkMax) <= 8;
    const maxNameMad = bothRankOk ? 18.0 : 10.5;
    const maxArtMad = bothRankOk ? 18.0 : 12.0;

    let nDiff = 0;
    for (let i = 0; i < 240; i++) nDiff += Math.abs(sig.nameFp[i] - entry.nameFp[i]);
    const nameMad = nDiff / 240;
    if (nameMad >= maxNameMad) continue;

    let aDiff = 0;
    for (let i = 0; i < 384; i++) aDiff += Math.abs(sig.artFp[i] - entry.artFp[i]);
    const artMad = aDiff / 384;
    if (artMad >= maxArtMad) continue;

    const score = nameMad + artMad;
    if (score < bestScore) { bestScore = score; best = entry; }
  }
  return best;
}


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

// 透明三态分桶（confirmed / review / junk）+ 显式原因码，杜绝无解释“鸵鸟折叠”
function iosClassifyScanItem(u) {
  if (!u) return { bucket: "junk", reasonCode: "empty", reasonText: "空条目" };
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
  // P0-1 修复：先检查有效车名候选，再判无分/无图纸！无分数/图纸 ≠ 滑屏残影，已有有效候选必须留给人工核对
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
  const qLen = iosReadableOcrKey(u.rawName).length;
  if (u.starMaxRank == null && u.bpReq == null) {
    return { bucket: "junk", reasonCode: "no_rank_no_bp", reasonText: "无有效候选且未读到性能分与图纸（滑屏残影或边缘半卡）" };
  }
  if (qLen < 2) {
    return { bucket: "junk", reasonCode: "empty_ocr_no_cand", reasonText: "车名不可读且全库无相近逐星分候选" };
  }
  return { bucket: "junk", reasonCode: "gibberish_ocr_no_cand", reasonText: "OCR 乱码且全库 353 车无相近候选（低清压缩残帧）" };
}

function iosIsLowQualityUnmatched(u) {
  return iosClassifyScanItem(u).bucket === "junk";
}

// P0-2 修复：严格身份核验剪枝（禁止仅凭同满改分/同金车/同图纸或单一候选命中就静默删除撞分车型！）
// 可选参数 outPruned 用于非破坏性收集被去重的确证重复项及其证据，支持用户展开审查与一键恢复
function iosPruneUnmatchedAgainstMatched(unmatchedList, byCarMap, outPruned) {
  const matchedArr = Array.from(byCarMap.values());
  const matchedIds = new Set(byCarMap.keys());
  const out = [];
  for (const u of unmatchedList) {
    const uKey = iosReadableOcrKey(u.rawName);
    const hasValidCand = Boolean(u.suggestedCar || (u.candidates && u.candidates.length && (u.candidates[0].score || 0) >= 0.48));
    // 1) 过滤「新车型 即将推出」纯空白占位卡（无分、无图纸、未拥有且非钥匙车、无车名、无候选）
    if (!u.owned && !u.isKeyLocked && u.starMaxRank == null && u.bpReq == null && uKey.length < 2 && !hasValidCand) continue;

    // 2) 仅当存在强身份证据（画面指纹一致 / 完整车名一致 / 唯一单候选无冲突）且无任何反向冲突否决时，才认定为同一辆车的重复观测
    let coveredBy = null;
    let proofText = "";
    const topScore = (u.candidates && u.candidates.length && u.candidates[0].score) ? u.candidates[0].score : 0;

    for (const m of matchedArr) {
      if (!m || !m.car) continue;
      // 反向否决 1：可读车名互相冲突（例如 DBS 770 vs Apex AP-0）→ 绝非同一辆车
      if (iosNamesConflict(u.rawName, m.rawName, m.car)) continue;

      // 反向否决 2：卡面画面指纹明确不同（MAD >= 25）→ 绝非同一张车卡
      const mad = iosArtFpMad(u._artFp, m._artFp);
      if (mad != null && mad >= 25.0) continue;

      const rkClose = (u.starMaxRank == null || m.starMaxRank == null || Math.abs(u.starMaxRank - m.starMaxRank) <= 15);
      if (!rkClose) continue;

      const strongVisualProof = (mad != null && mad < 15.0);

      // 反向否决 3：存在其他尚未确认的相近候选车型（如多候选 [DBS, Apex] 中仅 Apex 已确认）→ 除非强像素指纹确证同卡，否则绝不误删
      const hasOtherUnconfirmedCand = Boolean(
        u.candidates && u.candidates.length >= 2 &&
        u.candidates.some(x => x && x.car && x.car.id !== m.car.id && !matchedIds.has(x.car.id) && (x.score || 0) >= topScore - 0.15)
      );
      if (hasOtherUnconfirmedCand && !strongVisualProof) continue;

      // 反向否决 4：suggestedCar 指向另一辆尚未入库的车 → 除非强像素指纹确证同卡，否则绝不误删
      if (u.suggestedCar && u.suggestedCar.id !== m.car.id && !matchedIds.has(u.suggestedCar.id) && !strongVisualProof) continue;

      // 正向确证 A：卡面画面指纹高度吻合（且无车名冲突）
      if (mad != null && mad < 19.5 && (u.owned === m.owned || mad < 14.5)) {
        coveredBy = m;
        proofText = `卡面指纹一致 (MAD=${mad.toFixed(1)})`;
        break;
      }

      // 正向确证 B：完整可读 OCR 车名完全一致（长度 >= 5）且性能分兼容、无指纹冲突
      const mKey = iosReadableOcrKey(m.rawName);
      if (uKey.length >= 5 && mKey.length >= 5 && uKey === mKey) {
        coveredBy = m;
        proofText = `OCR 车名完全一致 (${u.rawName})`;
        break;
      }

      // 正向确证 C：唯一单候选就是该已确认车（无其他相近未确认候选）且星级/拥有一致、无指纹与车名冲突
      const soleCandIsM = Boolean(
        u.suggestedCar && u.suggestedCar.id === m.car.id &&
        (!u.candidates || u.candidates.length <= 1) &&
        u.owned === m.owned &&
        (u.stars == null || m.stars == null || u.stars === m.stars)
      );
      if (soleCandIsM) {
        coveredBy = m;
        proofText = `唯一候选已确认 (${m.car.en})`;
        break;
      }
    }

    if (coveredBy) {
      if (Array.isArray(outPruned)) {
        outPruned.push({ item: u, matchedCar: coveredBy.car, proof: proofText });
      }
    } else {
      out.push(u);
    }
  }
  return out;
}

// P0-3 修复：两个未匹配车卡去重必须基于真实身份证据（卡面指纹或可读车名一致），绝不把同分/同金车/同图纸的不同车误合并！
function iosIsSameUnmatchedCard(obs, sig, existingList) {
  if (!existingList || !existingList.length) return false;
  const obsKey = iosReadableOcrKey(obs.rawName);
  const obsLowQ = iosIsLowQualityUnmatched(obs);
  const obsFp = (sig && sig.artFp) ? sig.artFp : obs._artFp;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const ex = existingList[i];
    if (!ex) continue;
    const exKey = iosReadableOcrKey(ex.rawName);

    // 反向否决 1：两个可读 OCR 车名互相冲突 → 绝不合并
    if (iosNamesConflict(obs.rawName, ex.rawName, null)) continue;

    // 反向否决 2：画面指纹明确不同（MAD >= 25）→ 绝不合并
    const mad = iosArtFpMad(obsFp, ex._artFp);
    if (mad != null && mad >= 25.0) continue;

    // 反向否决 3：性能分相差过大（> 15）→ 绝不合并
    if (obs.starMaxRank != null && ex.starMaxRank != null && Math.abs(obs.starMaxRank - ex.starMaxRank) > 15) continue;

    // 反向否决 4：各自的首选建议车不同且无强视觉像素一致 → 绝不合并
    if (obs.suggestedCar && ex.suggestedCar && obs.suggestedCar.id !== ex.suggestedCar.id && !(mad != null && mad < 15.0)) continue;

    // 正向确证 A：完整可读车名完全一致（长度 >= 5）且性能分/指纹不冲突
    if (obsKey.length >= 5 && exKey.length >= 5 && obsKey === exKey) {
      return true;
    }

    // 正向确证 B：卡面视觉指纹高度一致（同车连续帧）
    if (mad != null) {
      const sameState = (obs.owned === ex.owned && obs.isGold === ex.isGold && obs.isKeyLocked === ex.isKeyLocked && obs.promoBlocked === ex.promoBlocked);
      if (sameState && mad < 19.5) return true;
      if (obsLowQ && iosIsLowQualityUnmatched(ex) && mad < 24.0) return true;
      if (mad < 14.5) return true;
    }
  }
  return false;
}

