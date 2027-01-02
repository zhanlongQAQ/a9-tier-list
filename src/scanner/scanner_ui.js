// [Layer: Scanner L5 - Scanner Modal UI, Filter Pills, Import Planner & Risk Confirmation]
function iosDescribeGarageState(car, rec) {
  if (!rec) return "未拥有";
  const ms = getMaxStars(car);
  if (rec.gold) return `👑 金车(${ms}★)`;
  if (rec.own) return rec.st >= ms ? `⭐ ${ms}★满星` : `✅ ${rec.st}★`;
  if (rec.key && rec.st > 0) return `🔑 缺钥匙 ${rec.st}★`;
  return "⬜ 未拥有";
}

function iosBuildCandidateRawRecord(it, car) {
  const base = getGarage(car);
  const ms = getMaxStars(car);
  // 保留车型固有钥匙车属性（base.key / car.g.key），已拥有时绝不覆盖为 key:false
  const inherentKey = Boolean(base.key || (car.g && car.g.key));
  const rawItem = {
    owned: it.owned,
    stars: it.stars,
    key: Boolean(inherentKey || it.isKeyLocked),
  };
  if (it.isGold && it.owned && it.stars === ms) {
    rawItem.gold = true;
  } else if (!it.owned || (it.stars != null && it.stars < ms)) {
    // 未拥有或低于满星时显式清除金车标记，使风险变更检测准确捕获「取消金车」；非金满星保留原有金车状态
    rawItem.gold = false;
  }
  if (it.owned && it.stars != null && it.stars < ms && it.bpReq != null && it.bpCur != null && it.bpReq >= it.bpCur) {
    rawItem.nextBp = it.bpReq - it.bpCur;
  }
  return rawItem;
}

function iosPlanImport(checkedItems) {
  const byId = new Map();
  for (const it of checkedItems) {
    if (!it || !it.car) continue;
    const arr = byId.get(it.car.id) || [];
    arr.push(it);
    byId.set(it.car.id, arr);
  }
  const duplicates = [];
  const invalid = [];
  const ready = [];
  const safe = [];
  const risky = [];

  for (const [cid, arr] of byId.entries()) {
    const car = arr[0].car;
    if (arr.length >= 2) {
      duplicates.push({
        car,
        items: arr,
        summary: arr.map(x => `${x.owned ? "已拥有" : (x.isKeyLocked ? "缺钥匙" : "未拥有")} ${x.stars == null ? "未知星" : x.stars + "★"}`).join(" vs "),
      });
      continue;
    }
    const it = arr[0];
    if (it.stars == null || !Number.isInteger(it.stars)) {
      invalid.push({ car, item: it, errors: ["星级尚未确认（未知星级禁止写入）"] });
      continue;
    }
    const base = getGarage(car);
    const rawItem = iosBuildCandidateRawRecord(it, car);
    const res = validateAndNormalizeCarRecord(car, rawItem, base, { strict: false });
    if (!res.ok) {
      invalid.push({ car, item: it, errors: res.errors });
      continue;
    }
    const after = res.record;
    const risks = [];
    if (base.own && !after.own) risks.push("取消拥有");
    if (after.st < base.st) risks.push(`降低星级(${base.st}★→${after.st}★)`);
    if (base.gold && !after.gold) risks.push("取消金车");
    if (isEffectivelyMaxed(car, base) && !isEffectivelyMaxed(car, after)) risks.push("取消满星");

    const entry = {
      car,
      item: it,
      before: base,
      after,
      beforeText: iosDescribeGarageState(car, base),
      afterText: iosDescribeGarageState(car, after),
      unchanged: garageRecordEqual(base, after),
      risks,
      isRisky: risks.length > 0,
    };
    ready.push(entry);
    if (entry.isRisky) risky.push(entry);
    else safe.push(entry);
  }
  return { ready, safe, risky, duplicates, invalid };
}

function renderIosScanResults() {
  const modalBox = document.getElementById("iosModalBox");
  const dropzone = document.getElementById("iosDropzone");
  const compactBar = document.getElementById("iosCompactAddBar");
  const compactInfo = document.getElementById("iosCompactInfo");
  const progWrap = document.getElementById("iosProgressWrap");
  const abortBtn = document.getElementById("iosAbortBtn");
  const sumBar = document.getElementById("iosSummaryBar");
  const sumText = document.getElementById("iosSummaryText");
  const listEl = document.getElementById("iosResultsList");
  const applyBtn = document.getElementById("iosApplyBtn");
  const clearBtn = document.getElementById("iosClearBtn");
  const expBtn = document.getElementById("iosExportJsonBtn");

  const items = iosScanState.items;
  const prunedDupesInit = Array.isArray(iosScanState.prunedDupes) ? iosScanState.prunedDupes : [];
  const hasResults = items.length > 0 || prunedDupesInit.length > 0;
  if (modalBox) modalBox.classList.toggle("has-results", hasResults);
  if (abortBtn) abortBtn.style.display = iosScanState.running ? "inline-flex" : "none";

  // 扫出结果且非运行中时，自动折叠大上传区和进度条，把手机屏 70%+ 空间还给结果核对列表
  if (hasResults && !iosScanState.running) {
    if (dropzone) dropzone.style.display = "none";
    if (progWrap) progWrap.style.display = "none";
    if (compactBar) compactBar.style.display = "flex";
    const pTxt = document.getElementById("iosProgressText");
    if (compactInfo) compactInfo.textContent = (pTxt && pTxt.textContent) ? pTxt.textContent : `已识别 ${items.filter(x => x.car).length} 辆`;
  } else {
    if (dropzone) dropzone.style.display = iosScanState.running ? "none" : "block";
    if (compactBar) compactBar.style.display = "none";
  }

  if (!hasResults) {
    if (sumBar) sumBar.style.display = "none";
    if (listEl) { listEl.style.display = "none"; listEl.innerHTML = ""; }
    if (applyBtn) applyBtn.style.display = "none";
    if (clearBtn) clearBtn.style.display = "none";
    if (expBtn) expBtn.style.display = "none";
    return;
  }

  const confirmedItems = [];
  const reviewItems = [];
  const lowQItems = [];
  for (const x of items) {
    const b = iosClassifyScanItem(x).bucket;
    if (b === "confirmed") confirmedItems.push(x);
    else if (b === "lowq") lowQItems.push(x);
    else reviewItems.push(x);
  }
  const mainItems = [...confirmedItems, ...reviewItems];
  const prunedDupes = Array.isArray(iosScanState.prunedDupes) ? iosScanState.prunedDupes : [];
  const overflowDupes = Number(iosScanState.overflowDupeCount) || 0;
  const totalDupesCnt = prunedDupes.length + overflowDupes;
  // 仅统计真正靠曲线估算的促销车（排除金车/满星角标及精确逐星表已 100% 确定星级的车）
  const promoCnt = mainItems.filter(x => x.car && x.starSource === "rank_bp_estimated").length;
  const checkedItems = items.filter(x => x.checked && x.car);
  const plan = iosPlanImport(checkedItems);
  const dupIds = new Set(plan.duplicates.map(d => d.car.id));
  const checkedCnt = checkedItems.length;

  if (sumBar) sumBar.style.display = "flex";
  if (listEl) listEl.style.display = "block";
  if (applyBtn) applyBtn.style.display = "inline-flex";
  if (clearBtn) clearBtn.style.display = "inline-flex";
  if (expBtn) expBtn.style.display = "inline-flex";

  if (sumText) {
    let txt = `已确认 ${confirmedItems.length} 辆 · 待确认 ${reviewItems.length} 条 · 低清 ${lowQItems.length} 条 · 确证重复 ${totalDupesCnt} 条（已勾选 ${checkedCnt} 辆）`;
    if (plan.duplicates.length) txt += ` · 🛑 重复冲突 ${plan.duplicates.length} 辆`;
    if (plan.risky.length) txt += ` · ⚠️ 风险变更 ${plan.risky.length} 辆`;
    sumText.textContent = txt;
  }
  const fAll = document.getElementById("iosFilterAll");
  const fPromo = document.getElementById("iosFilterPromo");
  const fReview = document.getElementById("iosFilterReview");
  const fLowQ = document.getElementById("iosFilterLowQ");
  // 真正的「全部」与「需确认」均完整计入低清项，绝不静默排除
  if (fAll) fAll.textContent = `全部 (${items.length})`;
  if (fPromo) fPromo.textContent = `🏷️ 促销估算 (${promoCnt})`;
  if (fReview) fReview.textContent = `⚠️ 需确认 (${reviewItems.length + lowQItems.length})`;
  if (fLowQ) fLowQ.textContent = `🗑️ 低清 (${lowQItems.length})`;

  if (applyBtn) {
    applyBtn.textContent = plan.duplicates.length
      ? `🛑 请先解决 ${plan.duplicates.length} 组重复车型冲突`
      : (plan.risky.length
          ? `⚠️ 核对并导入 ${plan.ready.length} 辆（含 ${plan.risky.length} 辆风险变更）`
          : `✅ 合并导入已勾选的 ${plan.ready.length} 辆车（支持撤销）`);
    applyBtn.disabled = checkedCnt === 0 || plan.duplicates.length > 0 || plan.ready.length === 0;
  }

  document.querySelectorAll("[data-ios-filter]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.iosFilter === iosScanState.filter);
  });

  const shown = iosScanState.filter === "lowq"
    ? lowQItems
    : mainItems.filter(it => {
        if (iosScanState.filter === "promo") return Boolean(it.car && it.starSource === "rank_bp_estimated");
        if (iosScanState.filter === "review") return it.needsReview || !it.car || it.stars == null;
        return true;
      });
  const showLowQSection = Boolean(lowQItems.length && (iosScanState.filter === "all" || iosScanState.filter === "review"));

  const batchConfirmable = shown.filter(it => it.car && it.stars != null && !it.ambiguous && !it.checked);
  const batchBtn = document.getElementById("iosCheckAllShownBtn");
  if (batchBtn) {
    if (batchConfirmable.length > 0) {
      batchBtn.style.display = "inline-flex";
      batchBtn.textContent = `✅ 一键勾选当前估算 (${batchConfirmable.length})`;
    } else {
      batchBtn.style.display = "none";
    }
  }

  const sortedCars = [...RAW_DATA.cars].sort((a, b) => b.rank - a.rank);

  const gaps = iosComputeScanGaps(items);
  const gapBannerHtml = gaps.length
    ? `<details class="ios-gap-details" id="iosGapDetails" ${iosScanState.gapExpanded ? "open" : ""}>
        <summary><span>💡 检测到 ${gaps.length} 处较大空档（可能滑屏较快或暂未拥有）</span><span style="opacity:.85;font-size:11px;">点击展开/收起 ▾</span></summary>
        <div class="ios-gap-body">${gaps.slice(0, 6).map(g => `${esc(g.cls)}级「${esc(g.fromCar)} ～ ${esc(g.toCar)}」`).join("；")}${gaps.length > 6 ? " 等" : ""}。如有漏扫车辆，点右上角「补传图/录屏」补截对应车页即可自动合并，不会覆盖已扫车辆。</div>
      </details>`
    : "";

  const dupBannerHtml = plan.duplicates.length
    ? `<div style="padding:8px 12px;background:rgba(239,68,68,0.14);border-bottom:1px solid rgba(239,68,68,0.35);font-size:12px;color:#fca5a5;">
        🛑 <b>检测到重复车型勾选：</b>${plan.duplicates.map(d => `${esc(d.car.en)}（${esc(d.summary)}）`).join("；")}。请取消多余勾选项，每辆车仅保留一条记录后再导入。
      </div>`
    : "";
  const combinedBannerHtml = dupBannerHtml + gapBannerHtml;

  const renderOneRow = (it) => {
    const ms = it.car ? getMaxStars(it.car) : 6;
    const isDup = Boolean(it.car && dupIds.has(it.car.id));
    const fc = it.fieldConf || { car: it.car ? "high" : "none", ownership: "high", stars: it.stars == null ? "unknown" : "high" };

    // 计算导入前后变化与风险
    let diffHtml = "";
    let isRiskyRow = false;
    if (it.car && it.stars != null) {
      const base = getGarage(it.car);
      const rawItem = iosBuildCandidateRawRecord(it, it.car);
      const vres = validateAndNormalizeCarRecord(it.car, rawItem, base, { strict: false });
      if (vres.ok) {
        const after = vres.record;
        const risks = [];
        if (base.own && !after.own) risks.push("取消拥有");
        if (after.st < base.st) risks.push("降低星级");
        if (base.gold && !after.gold) risks.push("取消金车");
        if (isEffectivelyMaxed(it.car, base) && !isEffectivelyMaxed(it.car, after)) risks.push("取消满星");
        isRiskyRow = risks.length > 0;
        const beforeT = iosDescribeGarageState(it.car, base);
        const afterT = iosDescribeGarageState(it.car, after);
        if (garageRecordEqual(base, after)) {
          diffHtml = `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">车库变化：与当前记录一致（${esc(beforeT)}）</div>`;
        } else if (isRiskyRow) {
          diffHtml = `<div style="font-size:11px;color:#f87171;font-weight:700;margin-top:2px;">⚠️ 风险变化：${esc(beforeT)} → ${esc(afterT)}（${esc(risks.join("、"))}）</div>`;
        } else {
          diffHtml = `<div style="font-size:11px;color:#34d399;margin-top:2px;">车库变化：${esc(beforeT)} → ${esc(afterT)}</div>`;
        }
      }
    }

    const rowCls = (!it.car || isDup || it.stars == null)
      ? "ios-row err"
      : ((it.needsReview || isRiskyRow) ? "ios-row warn" : "ios-row");

    let badge;
    if (isDup) badge = `<span class="ios-badge ios-badge-warn">🛑 重复冲突</span>`;
    else if (it.ambiguous) badge = `<span class="ios-badge ios-badge-warn">⚠️ 重名歧义（需选车）</span>`;
    else if (!it.car) badge = `<span class="ios-badge ios-badge-warn">❓ 未匹配车型</span>`;
    else if (it.stars == null || fc.stars === "unknown") badge = `<span class="ios-badge ios-badge-warn">⚠️ 星级未知（需确认）</span>`;
    else if (it.isGold) badge = `<span class="ios-badge ios-badge-ok">👑 金车满改</span>`;
    else if (it.isMaxBadge) badge = `<span class="ios-badge ios-badge-ok">⭐ 满星确认</span>`;
    else if (it.promoBlocked && (it.starSource === "star_rank_exact" || it.starSource === "star_rank_bp_exact" || it.starSource === "max_rank_exact")) badge = `<span class="ios-badge ios-badge-ok">🏷️ 促销精确 ✓</span>`;
    else if (it.promoBlocked && fc.stars === "inferred") badge = `<span class="ios-badge ios-badge-promo">🏷️ 促销估算（点高亮星即确认）</span>`;
    else if (it.needsReview) badge = `<span class="ios-badge ios-badge-warn">⚠️ 需确认</span>`;
    else badge = `<span class="ios-badge ios-badge-ok">✅ 高置信度</span>`;

    // 为未匹配、歧义或待核对项提供一键候选大按钮 + 全宽下拉选车（候选区与全库兜底区明确分组，全库按与实读性能分最接近排序）
    let quickCandsHtml = "";
    let carSelectHtml = "";
    if (!it.car || it.needsReview || it.ambiguous) {
      const candIds = new Set((it.candidates || []).map(x => x.car.id));
      const topCands = (it.candidates || []).map(x => x.car);
      if (it.suggestedCar && !candIds.has(it.suggestedCar.id)) {
        topCands.unshift(it.suggestedCar);
        candIds.add(it.suggestedCar.id);
      }
      const showChips = topCands.length > 0 && (!it.car || it.ambiguous || topCands.length >= 2);
      if (showChips) {
        quickCandsHtml = `<div class="ios-quick-cands">${topCands.slice(0, 3).map(c => {
          const isSel = Boolean(it.car && it.car.id === c.id);
          return `<button type="button" class="ios-cand-chip ${isSel ? "selected" : ""}" data-ios-pick-car="${esc(it.uid)}" data-car-id="${esc(c.id)}">${isSel ? "✅" : "👆 一键选定"} [${esc(c.cls)}] ${esc(c.en)}${c.zh ? ` (${esc(c.zh)})` : ""} · ${c.rank}</button>`;
        }).join("")}</div>`;
      }
      const restCars = sortedCars.filter(c => !candIds.has(c.id));
      const restSorted = it.starMaxRank
        ? restCars.sort((a, b) => {
            const aFit = (a.rank >= it.starMaxRank - 35 && a.rank <= it.starMaxRank * 1.9) ? 0 : 1;
            const bFit = (b.rank >= it.starMaxRank - 35 && b.rank <= it.starMaxRank * 1.9) ? 0 : 1;
            if (aFit !== bFit) return aFit - bFit;
            return Math.abs(a.rank - it.starMaxRank) - Math.abs(b.rank - it.starMaxRank);
          })
        : restCars;
      const optList = [`<option value="">-- 点此搜索/手选其他车型（全库 353 车） --</option>`];
      if (topCands.length) {
        optList.push(`<optgroup label="⭐ 系统推荐候选（共 ${topCands.length} 辆）">`);
        for (const c of topCands) {
          optList.push(`<option value="${esc(c.id)}" ${it.car && it.car.id === c.id ? "selected" : ""}>⭐ 候选 [${esc(c.cls)}] ${esc(c.en)}${c.zh ? ` (${esc(c.zh)})` : ""} · 满改${c.rank}</option>`);
        }
        optList.push(`</optgroup>`);
      }
      optList.push(`<optgroup label="—— 全部车型兜底（${it.starMaxRank ? `按接近 ${it.starMaxRank} 分排序` : "按满改分排序"}）——">`);
      for (const c of restSorted) {
        optList.push(`<option value="${esc(c.id)}" ${it.car && it.car.id === c.id ? "selected" : ""}>[${esc(c.cls)}] ${esc(c.en)}${c.zh ? ` (${esc(c.zh)})` : ""} · 满改${c.rank}</option>`);
      }
      optList.push(`</optgroup>`);
      carSelectHtml = `<select class="ios-car-sel" data-ios-car="${esc(it.uid)}">${optList.join("")}</select>`;
    }

    const starBtns = Array.from({ length: ms + 1 }, (_, s) => {
      const lbl = s === 0 ? "0★" : (s === ms ? `${s}★满` : `${s}★`);
      return `<button class="ios-mini-btn ${it.stars === s ? "active" : ""}" data-ios-st="${esc(it.uid)}" data-val="${s}">${lbl}</button>`;
    }).join("");

    const clsInfo = iosClassifyScanItem(it);
    const foldReasonHtml = clsInfo.bucket === "lowq"
      ? `<div style="font-size:12px;color:#fbbf24;margin-top:4px;">低清归类依据：${esc(clsInfo.reasonText)}${it.obsId ? ` · ${esc(it.obsId)}` : ""}</div>`
      : "";
    const rkStr = it.starMaxRank ? `${it.curRank ?? "-"}/${it.starMaxRank}` : "-";
    const bpStr = it.bpReq ? `${it.bpCur ?? "-"}/${it.bpReq}` : "-";
    const canCheck = Boolean(it.car && it.stars != null);

    return `<div class="${rowCls}">
      <input type="checkbox" data-ios-chk="${esc(it.uid)}" ${it.checked && canCheck ? "checked" : ""} ${!canCheck ? "disabled" : ""} />
      <span class="ios-thumb-wrap" data-ios-zoom="${esc(it.uid)}" title="点击放大查看原车卡">
        <img class="ios-thumb" src="${esc(it.thumb)}" alt="" />
        <span class="ios-thumb-zoom-hint">🔍</span>
      </span>
      <div class="ios-row-info">
        <div style="font-weight:800;font-size:14px;line-height:1.35;">${it.car ? `[${esc(it.car.cls)}] ${esc(it.car.en)}` : (it.ambiguous ? "存在多个候选车型（请一键点选或手选）" : "待手动指定车型")} ${badge}</div>
        <div style="font-size:12px;color:var(--text-sub);margin-top:3px;">
          ${it.car && it.car.zh ? `${esc(it.car.zh)} · ` : ""}分 ${esc(rkStr)} · 图纸 ${esc(bpStr)}
          ${it.rawName ? ` · OCR:${esc(it.rawName.slice(0, 24))}` : ""}
        </div>
        ${foldReasonHtml}
        ${diffHtml}
        ${quickCandsHtml}
        ${carSelectHtml}
      </div>
      <div class="ios-row-actions">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:7px;">
          <button class="ios-mini-btn ${it.owned ? "own-active" : ""}" data-ios-own="${esc(it.uid)}" data-val="owned">✅ 已拥有</button>
          <button class="ios-mini-btn ${!it.owned && it.isKeyLocked ? "key-active" : ""}" data-ios-own="${esc(it.uid)}" data-val="key">🔑 缺钥匙</button>
          <button class="ios-mini-btn ${!it.owned && !it.isKeyLocked ? "unown-active" : ""}" data-ios-own="${esc(it.uid)}" data-val="unowned">⬜ 未拥有</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">${starBtns}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:5px;">${esc(it.starNote)}</div>
      </div>
    </div>`;
  };
  const rowsHtml = shown.map(renderOneRow).join("") || (!showLowQSection ? `<div style="padding:18px;text-align:center;color:var(--text-sub);font-size:13px;">当前筛选下暂无条目</div>` : "");
  const lowQHtml = showLowQSection
    ? `<details class="ios-lowq-details" id="iosLowQDetails" ${iosScanState.lowQExpanded ? "open" : ""}>
        <summary><span>🔎 低清/无候选观测（${lowQItems.length} 条 · 默认展开可自主收起，不隐藏任何记录）</span><span style="opacity:.8;font-size:11px;">展开/收起 ▾</span></summary>
        <div>${lowQItems.map(renderOneRow).join("")}</div>
      </details>`
    : "";
  const dupesHtml = prunedDupes.length
    ? `<details class="ios-lowq-details" id="iosDupesDetails" ${iosScanState.dupesExpanded ? "open" : ""}>
        <summary><span>♻️ 确证重复观测（${prunedDupes.length} 条可核查${overflowDupes ? `，另有 ${overflowDupes} 条超上限重复已仅计账本` : ""} · 支持一键恢复）</span><span style="opacity:.8;font-size:11px;">展开核查 ▾</span></summary>
        <div>${prunedDupes.map(d => {
          const targetDesc = d.targetLabel || (d.matchedCar ? `[${d.matchedCar.cls}] ${d.matchedCar.en}` : "同类观测");
          const pathTag = d.path === "unmatched_merge" ? "未匹配同卡合并" : "已确认车去重";
          return `<div class="ios-row" style="grid-template-columns:56px 1fr auto;align-items:center;">
          ${d.item.thumb ? `<img class="ios-thumb" src="${esc(d.item.thumb)}" alt="" />` : `<div class="ios-thumb" style="display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--text-muted);">已省图</div>`}
          <div style="font-size:12px;">
            <div style="font-weight:700;">[${esc(pathTag)}] → ${esc(targetDesc)}</div>
            <div style="font-size:11px;color:var(--text-sub);margin-top:2px;">依据：${esc(d.proof || "视觉/车名一致")}${d.obsId ? ` · ${esc(d.obsId)}` : ""}${d.item.sourceLabel ? ` · ${esc(d.item.sourceLabel)}` : ""} · OCR:${esc((d.item.rawName || "").slice(0, 24))} · 分 ${esc(d.item.starMaxRank ? `${d.item.curRank ?? "-"}/${d.item.starMaxRank}` : "-")}</div>
          </div>
          <button class="ios-mini-btn" data-ios-restore-dup="${esc(d.item.uid)}">↩️ 恢复到待确认</button>
        </div>`;
        }).join("")}</div>
      </details>`
    : "";

  if (listEl) {
    listEl.innerHTML = combinedBannerHtml + rowsHtml + lowQHtml + dupesHtml;

    const lowQDet = listEl.querySelector("#iosLowQDetails");
    if (lowQDet) lowQDet.ontoggle = () => { iosScanState.lowQExpanded = Boolean(lowQDet.open); };
    const dupDet = listEl.querySelector("#iosDupesDetails");
    if (dupDet) dupDet.ontoggle = () => { iosScanState.dupesExpanded = Boolean(dupDet.open); };
    const gapDet = listEl.querySelector("#iosGapDetails");
    if (gapDet) gapDet.ontoggle = () => { iosScanState.gapExpanded = Boolean(gapDet.open); };
    listEl.querySelectorAll("[data-ios-restore-dup]").forEach(btn => {
      btn.onclick = () => {
        const uid = btn.dataset.iosRestoreDup;
        const idx = (iosScanState.prunedDupes || []).findIndex(d => d.item && d.item.uid === uid);
        if (idx < 0) return;
        const [entry] = iosScanState.prunedDupes.splice(idx, 1);
        if (Array.isArray(iosScanState.unmatchedMergeDupes)) {
          const mi = iosScanState.unmatchedMergeDupes.findIndex(d => d.item && d.item.uid === uid);
          if (mi >= 0) iosScanState.unmatchedMergeDupes.splice(mi, 1);
        }
        if (!iosScanState.restoredUids) iosScanState.restoredUids = new Set();
        iosScanState.restoredUids.add(uid);
        if (!Array.isArray(iosScanState.rawUnmatched)) iosScanState.rawUnmatched = [];
        if (!iosScanState.rawUnmatched.some(x => x.uid === uid)) iosScanState.rawUnmatched.push(entry.item);
        if (!iosScanState.items.some(x => x.uid === uid)) iosScanState.items.push(entry.item);
        renderIosScanResults();
        showToast("已恢复该观测记录到待确认列表");
      };
    });

    // Bind row interactions
    listEl.querySelectorAll("[data-ios-chk]").forEach(el => {
      el.onchange = () => {
        const it = iosScanState.items.find(x => x.uid === el.dataset.iosChk);
        if (it && it.car && it.stars != null) { it.checked = el.checked; renderIosScanResults(); }
      };
    });
    listEl.querySelectorAll("[data-ios-own]").forEach(el => {
      el.onclick = () => {
        const it = iosScanState.items.find(x => x.uid === el.dataset.iosOwn);
        if (!it) return;
        const v = el.dataset.val;
        if (v === "owned") {
          it.owned = true; it.isKeyLocked = false;
          if (it.stars === 0) { it.stars = null; it.starNote = "已切换为已拥有，请点选当前星级"; if (it.fieldConf) it.fieldConf.stars = "unknown"; it.checked = false; it.needsReview = true; }
        } else if (v === "key") {
          it.owned = false; it.isKeyLocked = true;
        } else {
          it.owned = false; it.isKeyLocked = false; it.stars = 0;
          if (it.fieldConf) it.fieldConf.stars = "high";
        }
        renderIosScanResults();
      };
    });
    listEl.querySelectorAll("[data-ios-st]").forEach(el => {
      el.onclick = () => {
        const it = iosScanState.items.find(x => x.uid === el.dataset.iosSt);
        if (!it) return;
        const st = Number(el.dataset.val);
        it.stars = st;
        if (st > 0 && !it.owned && !it.isKeyLocked) it.owned = true;
        if (st === 0 && it.owned) { it.owned = false; }
        it.starSource = "manual";
        it.starNote = `已手动确认为 ${st}★`;
        if (!it.fieldConf) it.fieldConf = {};
        it.fieldConf.stars = "high";
        it.fieldConf.ownership = "high";
        if (it.car) { it.needsReview = false; it.checked = true; }
        renderIosScanResults();
      };
    });
    listEl.querySelectorAll("[data-ios-zoom]").forEach(el => {
      el.onclick = () => {
        const it = iosScanState.items.find(x => x.uid === el.dataset.iosZoom);
        if (!it || !it.thumb) return;
        const ov = document.getElementById("iosZoomOverlay");
        const im = document.getElementById("iosZoomImg");
        const cap = document.getElementById("iosZoomCaption");
        if (im) im.src = it.thumb;
        if (cap) cap.textContent = `${it.car ? `[${it.car.cls}] ${it.car.en}` : "待选车型"} · 分 ${it.starMaxRank ? `${it.curRank ?? "-"}/${it.starMaxRank}` : "-"} · 图纸 ${it.bpReq ? `${it.bpCur ?? "-"}/${it.bpReq}` : "-"}`;
        if (ov) ov.classList.add("open");
      };
    });
    const assignCarById = (uid, carId) => {
      const it = iosScanState.items.find(x => x.uid === uid);
      if (!it) return;
      const car = RAW_DATA.cars.find(c => c.id === carId) || null;
      it.car = car;
      it.id = car ? car.id : "";
      it.ambiguous = false;
      if (!it.fieldConf) it.fieldConf = {};
      if (car) {
        it.ms = getMaxStars(car);
        it.fieldConf.car = "high";
        if (it.isGold) {
          it.stars = it.ms; it.starSource = "gold_badge_exact"; it.starNote = `👑 金车满改 ${it.ms}★`;
          it.fieldConf.stars = "high"; it.needsReview = false; it.checked = true;
        } else if (it.isMaxBadge) {
          it.stars = it.ms; it.starSource = "max_badge_exact"; it.starNote = `⭐ 满星 ${it.ms}★`;
          it.fieldConf.stars = "high"; it.needsReview = false; it.checked = true;
        } else if (it.promoBlocked) {
          const inf = iosInferStarWhenPromo(car, it.owned, it.isKeyLocked, it.starMaxRank, it.bpReq);
          it.stars = inf.stars; it.starSource = inf.source; it.starNote = inf.note;
          it.fieldConf.stars = inf.conf || "unknown";
          it.needsReview = it.fieldConf.stars !== "high";
          it.checked = it.fieldConf.stars === "high";
        } else if (it.stars != null) {
          it.stars = Math.min(it.ms, it.stars);
          it.needsReview = it.fieldConf.stars !== "high";
          it.checked = it.fieldConf.stars === "high";
        } else {
          it.needsReview = true;
          it.checked = false;
        }
      } else {
        it.fieldConf.car = "none";
        it.checked = false;
        it.needsReview = true;
      }
      renderIosScanResults();
    };
    listEl.querySelectorAll("[data-ios-pick-car]").forEach(el => {
      el.onclick = () => assignCarById(el.dataset.iosPickCar, el.dataset.carId);
    });
    listEl.querySelectorAll("[data-ios-car]").forEach(el => {
      el.onchange = () => assignCarById(el.dataset.iosCar, el.value);
    });
  }
}

function openIosScanModal() {
  const m = document.getElementById("iosScanModal");
  if (m) m.classList.add("open");
  renderIosScanResults();
}

function closeIosScanModal() {
  if (iosScanState.running) iosTriggerAbort();
  const m = document.getElementById("iosScanModal");
  if (m) m.classList.remove("open");
}

function commitIosPlanEntries(entries, invalidCount) {
  if (!entries.length) {
    showToast("没有可写入的有效车辆记录");
    return { ok: false, count: 0 };
  }
  const prev = cloneOverrides(overrides);
  const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  for (const e of entries) {
    overrides[e.car.id] = e.after;
  }
  setUndoState(prev, prevOwned, "iOS 识图导入");
  saveOverrides();
  render();
  closeIosScanModal();
  notifySaveResult(`✅ 已通过 iOS 识图合并导入 ${entries.length} 辆车${invalidCount ? `（跳过 ${invalidCount} 条未确认/异常）` : ""}！`);
  return { ok: true, count: entries.length };
}

function applyIosScanCheckedItems(opts = {}) {
  const checked = iosScanState.items.filter(x => x.checked && x.car);
  if (!checked.length) {
    showToast("请先勾选至少一辆已确认的车辆");
    return { ok: false, reason: "empty", count: 0 };
  }
  const plan = iosPlanImport(checked);
  if (plan.duplicates.length > 0) {
    const names = plan.duplicates.map(d => `${d.car.en}(${d.summary})`).join("、");
    showToast(`🛑 存在重复车型冲突，请先取消重复项：${names}`, 4500);
    renderIosScanResults();
    return { ok: false, reason: "duplicates", count: 0, plan };
  }
  if (plan.ready.length === 0) {
    showToast(`导入已拦截：${plan.invalid.length} 条记录星级未确认或校验不通过`, 4000);
    return { ok: false, reason: "invalid", count: 0, plan };
  }
  if (plan.risky.length > 0 && !opts.allowRisky) {
    const lines = plan.risky.map(r => `• ${r.car.en}：${r.beforeText} → ${r.afterText}（${r.risks.join("、")}）`).join("\n");
    const msg = `本次导入包含 ${plan.risky.length} 辆有风险的覆盖变更（降星/取消拥有/取消金车或满星）：\n\n${lines}\n\n确认要覆盖这些车辆吗？（导入后仍可点顶部「↩️ 撤销导入」回滚）`;
    openConfirmModal("⚠️ 确认风险车库变更", msg, () => {
      commitIosPlanEntries(plan.ready, plan.invalid.length);
    });
    return { ok: false, reason: "needs_risk_confirm", count: 0, plan };
  }
  const res = commitIosPlanEntries(plan.ready, plan.invalid.length);
  return { ...res, reason: res.ok ? "ok" : "empty", plan };
}

const _iosBind = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
_iosBind("btnIosScan", "click", openIosScanModal);
_iosBind("iosClose", "click", closeIosScanModal);
_iosBind("iosCancelBtn", "click", closeIosScanModal);
_iosBind("iosScanModal", "click", e => {
  if (e.target.id === "iosScanModal") closeIosScanModal();
});
_iosBind("iosDropzone", "click", () => {
  const inp = document.getElementById("iosFileInput");
  if (!iosScanState.running && inp) inp.click();
});
_iosBind("iosDropzone", "dragover", e => {
  e.preventDefault();
  const dz = document.getElementById("iosDropzone");
  if (dz) dz.classList.add("dragover");
});
_iosBind("iosDropzone", "dragleave", () => {
  const dz = document.getElementById("iosDropzone");
  if (dz) dz.classList.remove("dragover");
});
_iosBind("iosDropzone", "drop", e => {
  e.preventDefault();
  const dz = document.getElementById("iosDropzone");
  if (dz) dz.classList.remove("dragover");
  if (e.dataTransfer && e.dataTransfer.files) iosScanFiles(e.dataTransfer.files);
});
_iosBind("iosFileInput", "change", e => {
  if (e.target.files && e.target.files.length) iosScanFiles(e.target.files);
  e.target.value = "";
});
_iosBind("iosAbortBtn", "click", () => { iosTriggerAbort(); });
_iosBind("iosCompactAddBtn", "click", () => { const fi = document.getElementById("iosFileInput"); if (fi) fi.click(); });
_iosBind("iosZoomOverlay", "click", () => { const ov = document.getElementById("iosZoomOverlay"); if (ov) ov.classList.remove("open"); });
_iosBind("iosZoomClose", "click", () => { const ov = document.getElementById("iosZoomOverlay"); if (ov) ov.classList.remove("open"); });
_iosBind("iosClearBtn", "click", () => {
  iosScanState.items = [];
  iosScanState.rawUnmatched = [];
  iosScanState.unmatchedMergeDupes = [];
  iosScanState.prunedDupes = [];
  iosScanState.overflowDupeCount = 0;
  iosScanState.ledger = null;
  if (iosScanState.restoredUids) iosScanState.restoredUids.clear();
  const pw = document.getElementById("iosProgressWrap");
  if (pw) pw.style.display = "none";
  renderIosScanResults();
});
_iosBind("iosExportJsonBtn", "click", () => {
  const checked = iosScanState.items.filter(x => x.checked && x.car);
  const plan = iosPlanImport(checked);
  if (plan.duplicates.length) {
    showToast(`存在 ${plan.duplicates.length} 组重复车型冲突，请先取消重复项再导出`, 3800);
    return;
  }
  const arr = plan.ready.map(e => {
    const o = { id: e.car.id, name: e.car.en, class: e.car.cls, maxRank: e.car.rank, owned: e.after.own, stars: e.after.st, key: e.after.key };
    if (e.after.nbp != null) o.nextBp = e.after.nbp;
    return o;
  });
  const blob = new Blob([JSON.stringify(arr, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `A9_iOS识图车库_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`已导出 ${arr.length} 辆车的标准导入 JSON`);
});
_iosBind("iosApplyBtn", "click", () => applyIosScanCheckedItems());
_iosBind("iosCheckAllShownBtn", "click", () => {
  const mainItems = iosScanState.items.filter(x => !iosIsLowQualityUnmatched(x));
  const shown = mainItems.filter(it => {
    if (iosScanState.filter === "promo") return Boolean(it.car && it.starSource === "rank_bp_estimated");
    if (iosScanState.filter === "review") return it.needsReview || !it.car || it.stars == null;
    return true;
  });
  let cnt = 0;
  for (const it of shown) {
    if (it.car && it.stars != null && !it.ambiguous && !it.checked) {
      it.checked = true;
      it.needsReview = false;
      if (!it.fieldConf) it.fieldConf = {};
      it.fieldConf.stars = "high";
      it.fieldConf.ownership = "high";
      if (it.starSource === "rank_bp_estimated") it.starNote = `已批量确认估算星级 ${it.stars}★`;
      cnt++;
    }
  }
  if (cnt > 0) {
    renderIosScanResults();
    showToast(`✅ 已一键勾选确认 ${cnt} 辆估算车辆`);
  }
});
document.querySelectorAll("[data-ios-filter]").forEach(btn => {
  btn.addEventListener("click", () => {
    iosScanState.filter = btn.dataset.iosFilter;
    renderIosScanResults();
  });
});

