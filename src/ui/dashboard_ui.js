// [Layer: Dashboard UI] Planner, Wildcard, Guide, MP, Class, Gauntlet, Audit, Edit Modal, Tutorial
function renderPlanner() {
  const cars = RAW_DATA.cars;
  const owned = cars.filter(c => getGarage(c).own);
  const maxed = owned.filter(c => isEffectivelyMaxed(c, getGarage(c)));
  const topMeta = cars.filter(c => c.mp_t === "T0" || c.mp_t === "T1");
  const topOwned = topMeta.filter(c => getGarage(c).own);
  const upgradeList = cars.filter(c => {
    const g = getGarage(c);
    return g.own && !isEffectivelyMaxed(c, g) && (c.mp_t === "T0" || c.mp_t === "T1" || c.s_t === "T0" || c.s_t === "T1");
  });
  const keyWaitList = cars.filter(c => {
    const g = getGarage(c);
    return !g.own && g.key && g.st >= 2;
  });
  const missingMeta = cars.filter(c => {
    const g = getGarage(c);
    return !g.own && (c.mp_t === "T0" || c.mp_t === "T1" || c.s_t === "T0" || c.s_t === "T1");
  });
  const wishList = cars.filter(c => getGarage(c).wish);

  // League readiness matrix
  const leagueCards = RAW_DATA.leagues.map(lg => {
    const lc = cars.filter(c => c.lg === lg);
    const lOwned = lc.filter(c => getGarage(c).own);
    const lTopOwned = lOwned.filter(c => c.mp_t === "T0" || c.mp_t === "T1");
    const lTopMaxed = lTopOwned.filter(c => isEffectivelyMaxed(c, getGarage(c)));
    const best = lOwned.slice().sort((a, b) => b.mp_s - a.mp_s)[0];

    let stCls = "st-low", stTxt = "缺 T0/T1 主力";
    if (lTopMaxed.length >= 2 || (lTopMaxed.length >= 1 && best && best.mp_t === "T0")) {
      stCls = "st-ok"; stTxt = "战力稳固";
    } else if (lTopOwned.length >= 1) {
      stCls = "st-mid"; stTxt = "建议补星";
    }

    const bestHtml = best
      ? `<span class="cls-badge cls-${best.cls}">${best.cls}</span>
         <span class="tier-badge tier-${best.mp_t}">${best.mp_t}</span>
         <span style="overflow:hidden;text-overflow:ellipsis;font-weight:700;">${esc(best.zh || best.en)}</span>
         <span class="num" style="margin-left:auto;color:#fbbf24;font-weight:700;">${getGarage(best).st}★</span>`
      : `<span style="color:var(--text-muted)">暂无已拥有车辆</span>`;

    return `<div class="mat-card" data-jump-mp="${lg}">
      <div class="mat-top">
        <span class="mat-name">${lg}段位 <span style="font-size:11px;color:var(--text-muted);font-weight:600">${lc.length}辆</span></span>
        <span class="status-pill ${stCls}">${stTxt}</span>
      </div>
      <div class="mat-meta num">已拥有 ${lOwned.length}/${lc.length} · 含 T0/T1 主力 ${lTopOwned.length} 辆</div>
      <div class="mat-best">${bestHtml}</div>
    </div>`;
  }).join("");

  // Class readiness matrix
  const classCards = RAW_DATA.classes.map(cls => {
    const cc = cars.filter(c => c.cls === cls);
    const cOwned = cc.filter(c => getGarage(c).own);
    const cMaxed = cOwned.filter(c => isEffectivelyMaxed(c, getGarage(c)));
    const best = cOwned.slice().sort((a, b) => a.cls_rk - b.cls_rk)[0];
    const hasTop = cOwned.some(c => c.cls_rk <= Math.max(3, Math.ceil(cc.length * 0.15)));
    const stCls = hasTop && cMaxed.length >= 2 ? "st-ok" : (cOwned.length > 0 ? "st-mid" : "st-low");
    const stTxt = hasTop ? (cMaxed.length >= 2 ? "主力充足" : "有尖子待升满") : "缺顶级主力";

    const bestHtml = best
      ? `<span class="num" style="font-weight:800;color:var(--accent)">#${best.cls_rk}</span>
         <span class="lg-chip">${best.lg}</span>
         <span style="overflow:hidden;text-overflow:ellipsis;font-weight:700;">${esc(best.zh || best.en)}</span>
         <span class="num" style="margin-left:auto;color:#fbbf24;font-weight:700;">${getGarage(best).st}★</span>`
      : `<span style="color:var(--text-muted)">暂无已拥有车辆</span>`;

    return `<div class="mat-card" data-jump-cls="${cls}">
      <div class="mat-top">
        <span class="mat-name"><span class="cls-badge cls-${cls}">${cls}</span> ${cls} 级车 <span style="font-size:11px;color:var(--text-muted);font-weight:600">${cc.length}辆</span></span>
        <span class="status-pill ${stCls}">${stTxt}</span>
      </div>
      <div class="mat-meta num">已拥有 ${cOwned.length}/${cc.length} · 已满星 ${cMaxed.length} 辆</div>
      <div class="mat-best">${bestHtml}</div>
    </div>`;
  }).join("");

  // Active Priority List
  let activeList = [];
  if (state.plannerSub === "upgrade") {
    activeList = upgradeList.slice().sort((a, b) => {
      const a0 = (a.mp_t === "T0" || a.s_t === "T0") ? 1 : 0;
      const b0 = (b.mp_t === "T0" || b.s_t === "T0") ? 1 : 0;
      if (b0 !== a0) return b0 - a0;
      if (b.mp_s !== a.mp_s) return b.mp_s - a.mp_s;
      return getGarage(b).st - getGarage(a).st;
    });
  } else if (state.plannerSub === "keywait") {
    activeList = keyWaitList.slice().sort((a, b) => {
      const stDiff = getGarage(b).st - getGarage(a).st;
      if (stDiff !== 0) return stDiff;
      return b.mp_s - a.mp_s;
    });
  } else if (state.plannerSub === "missing") {
    activeList = missingMeta.slice().sort((a, b) => {
      const a0 = (a.mp_t === "T0" || a.s_t === "T0") ? 1 : 0;
      const b0 = (b.mp_t === "T0" || b.s_t === "T0") ? 1 : 0;
      if (b0 !== a0) return b0 - a0;
      if (b.mp_s !== a.mp_s) return b.mp_s - a.mp_s;
      return a.lg_i - b.lg_i;
    });
  } else {
    activeList = wishList.slice().sort((a, b) => b.mp_s - a.mp_s);
  }

  if (state.plannerScope !== "ALL") {
    if (RAW_DATA.classes.includes(state.plannerScope)) {
      activeList = activeList.filter(c => c.cls === state.plannerScope);
    } else {
      activeList = activeList.filter(c => c.lg === state.plannerScope);
    }
  }

  window._currentExportRows = activeList;
  const pSubLabel = { upgrade: "优先升星/满改", keywait: "钥匙车高星盯防", missing: "T0/T1核心缺口", wishlist: "我的心愿单" }[state.plannerSub] || state.plannerSub;
  window._currentExportScope = `养车优先级 · ${pSubLabel}（${state.plannerScope === "ALL" ? "全部范围" : state.plannerScope}）`;

  const rowsHtml = activeList.length
    ? activeList.map((c, i) => {
        const g = getGarage(c);
        const adv = getAdvice(c, g);
        return `<tr>
          <td class="rank-num num ${i<3 ? 'rank-'+(i+1) : ''}">${i + 1}</td>
          <td>
            <div class="car-cell">
              <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
              <div>
                <div class="car-en"><span class="cls-badge cls-${c.cls}" style="width:19px;height:19px;font-size:11px;margin-right:5px;">${c.cls}</span>${esc(c.en)}${g.key ? '<span class="tag-mini tag-key">🔑钥匙</span>' : ''}</div>
                <div class="car-sub">${esc(c.zh || c.brand)} · 满改 <span class="num">${c.rank}</span>${c.tags.map(t=>`<span class="tag-mini">${t}</span>`).join("")}</div>
              </div>
            </div>
          </td>
          <td>
            <span class="lg-chip">${c.lg} #${c.lg_rk}</span>
            <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${TIER_INFO[c.mp_t].label}</span>
            ${c.s_t ? `<div style="margin-top:4px;font-size:11px;color:var(--text-sub)">S车榜: <b style="color:${scoreColor(c.s_s)}">${c.s_t} ${c.s_s.toFixed(2)}</b></div>` : ""}
          </td>
          <td>${renderScoreBar(c.mp_s, c.mp_v)}</td>
          <td><span class="num" style="font-weight:700">${c.cls}级 #${c.cls_rk}</span><span style="color:var(--text-muted);font-size:11px"> /${c.cls_n}</span></td>
          <td>${renderGarageCell(c)}</td>
          <td><span class="adv ${adv.cls}">${adv.txt}</span></td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--text-sub);">当前筛选条件下暂无车辆</td></tr>`;

  return `
    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">全车库收录</div>
        <div class="kpi-val num">${cars.length}</div>
        <div class="kpi-note">9 大多人段位 + S 车专项榜</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">我的车库 · 已拥有</div>
        <div class="kpi-val num" style="color:#4ade80">${owned.length} <span style="font-size:14px;color:var(--text-sub)">/ ${cars.length}</span></div>
        <div class="kpi-note">其中已满星 ${maxed.length} 辆 · 可点击任意车实时编辑</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">T0 / T1 核心主力拥有率</div>
        <div class="kpi-val num" style="color:var(--accent)">${Math.round((topOwned.length / Math.max(1, topMeta.length)) * 100)}%</div>
        <div class="kpi-note">已拥有 ${topOwned.length} / ${topMeta.length} 辆段位 T0/T1 强车</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">最值得优先升星（已拥有未满星）</div>
        <div class="kpi-val num" style="color:#fb923c">${upgradeList.length}</div>
        <div class="kpi-note">T0/T1 现役主力，升星收益最高</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">高星钥匙车盯防（未解锁）</div>
        <div class="kpi-val num" style="color:#c084fc">${keyWaitList.length}</div>
        <div class="kpi-note">已积攒 2★+ 只等钥匙复刻</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">🔥 个人养车优先级清单</h2>
          <div class="card-desc">直接基于「从夯到拉全服均分」+「你的车库星级与拥有状态」实时计算，点击任意车辆星级即可修改</div>
        </div>
        <select class="select" id="plannerScopeSel">
          <option value="ALL" ${state.plannerScope==="ALL"?"selected":""}>筛选范围：全部段位与等级</option>
          <optgroup label="按多人段位">
            ${RAW_DATA.leagues.map(l => `<option value="${l}" ${state.plannerScope===l?"selected":""}>${l}段位</option>`).join("")}
          </optgroup>
          <optgroup label="按车阶等级">
            ${RAW_DATA.classes.map(cl => `<option value="${cl}" ${state.plannerScope===cl?"selected":""}>${cl} 级车</option>`).join("")}
          </optgroup>
        </select>
      </div>

      <div class="pill-bar" style="margin-bottom:10px;">
        <span style="font-size:12px;color:var(--text-sub);font-weight:700;margin-right:4px;">按等级快筛：</span>
        <button class="pill ${state.plannerScope==="ALL"?"active":""}" data-pscope="ALL">全部等级</button>
        ${RAW_DATA.classes.map(cl => `<button class="pill ${state.plannerScope===cl?"active":""}" data-pscope="${cl}"><span class="cls-badge cls-${cl}" style="width:17px;height:17px;font-size:10px">${cl}</span> ${cl} 级</button>`).join("")}
      </div>

      <div class="prio-tabs">
        <button class="prio-tab ${state.plannerSub==="upgrade"?"active":""}" data-psub="upgrade">🔥 优先升星/满改 (${upgradeList.length})</button>
        <button class="prio-tab ${state.plannerSub==="keywait"?"active":""}" data-psub="keywait">🔑 钥匙车高星盯防 (${keyWaitList.length})</button>
        <button class="prio-tab ${state.plannerSub==="missing"?"active":""}" data-psub="missing">🎯 T0/T1 核心缺口 (${missingMeta.length})</button>
        <button class="prio-tab ${state.plannerSub==="wishlist"?"active":""}" data-psub="wishlist">⭐ 我的心愿单 (${wishList.length})</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>赛车</th>
              <th>多人段位 / 档位</th>
              <th>段内均分</th>
              <th>同级排名</th>
              <th>我的车库（点击编辑）</th>
              <th>养车建议</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">🏆 9 大多人段位 · 车库战力体检</h2>
          <div class="card-desc">点击任意段位卡片，直达该段位完整跨等级强度榜</div>
        </div>
      </div>
      <div class="matrix-grid">${leagueCards}</div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">🚗 6 大车阶（R / S / A / B / C / D）· 车库战力体检</h2>
          <div class="card-desc">点击任意车阶卡片，直达该等级完整排行榜</div>
        </div>
      </div>
      <div class="matrix-grid">${classCards}</div>
    </div>
  `;
}

// ---------------- VIEW 1.5: WILDCARD ADVISOR ----------------
function wildcardVerdict(car, g) {
  const tier = car.cls === "S" && car.s_t ? car.s_t : car.mp_t;
  const isHighTier = tier === "T0" || car.mp_t === "T0";
  const isGoodTier = tier === "T1" || car.mp_t === "T1";
  const isMidTier = tier === "T2" || car.mp_t === "T2";
  if (!g.own) {
    return { cls: "adv-key", txt: `🔑 需先拿钥匙(${g.st}★)`, tierScore: 2 };
  }
  if (isHighTier) return { cls: "adv-up", txt: "🔥 闭眼喂 · T0 人权", tierScore: 5 };
  if (isGoodTier) return { cls: "adv-up", txt: "👍 优先喂 · T1 主力", tierScore: 4 };
  if (isMidTier) return { cls: "adv-ready", txt: "⚖️ 酌情给 · T2 优质", tierScore: 3 };
  return { cls: "adv-skip", txt: "⏸ 别浪费 · 建议留卡", tierScore: 1 };
}

function wildcardPriorityScore(car, g) {
  // 同等级喂卡优先级：1) 档位 T0 > T1 > T2 > T3/T4；2) 同级综合排名靠前；3) 当前星级越高越接近毕业
  const tierRank = { T0: 500, T1: 380, T2: 240, T3: 100, T4: 20 };
  const primaryT = car.cls === "S" && car.s_t ? car.s_t : car.mp_t;
  let sc = Math.max(tierRank[car.mp_t] || 0, tierRank[primaryT] || 0);
  // 同级综合强度分加权（考虑所在多人段位高低）
  sc += (car.cls_pwr || car.mp_s) * 28;
  // 已拥有排在未拥有（缺钥匙）之前
  if (!g.own) sc -= 260;
  // 高星车微加权（4★/5★ 冲满星立竿见影）
  sc += (g.st || 0) * 6;
  return sc;
}

function renderWildcardView() {
  const all = RAW_DATA.cars;
  const wcOrder = ["D", "C", "B", "A", "S"]; // R 级车游戏内没有万能卡
  if (!wcOrder.includes(state.wcClass)) state.wcClass = "C";

  const clsPills = wcOrder.map(cl => {
    const cnt = all.filter(c => {
      const g = getGarage(c);
      return c.cls === cl && g.own && !isEffectivelyMaxed(c, g);
    }).length;
    return `<button class="pill ${state.wcClass===cl?"active":""}" data-wccls="${cl}">
      <span class="cls-badge cls-${cl}" style="width:18px;height:18px;font-size:10px">${cl}</span>
      ${cl} 级万能卡 <span class="cnt">${cnt}辆可喂</span>
    </button>`;
  }).join("");

  const clsAll = all.filter(c => c.cls === state.wcClass);
  const ownedUnmax = clsAll.filter(c => {
    const g = getGarage(c);
    return g.own && !isEffectivelyMaxed(c, g);
  });
  const ownedMaxed = clsAll.filter(c => isEffectivelyMaxed(c, getGarage(c)));
  const unownedTop = clsAll.filter(c => {
    const g = getGarage(c);
    return !g.own && (c.mp_t === "T0" || c.mp_t === "T1" || c.s_t === "T0" || c.s_t === "T1");
  }).sort((a, b) => a.cls_rk - b.cls_rk);

  // 候选池（国服万能卡不分星级，仅按车阶筛选已拥有且未满星的车）
  const candidates = clsAll.filter(c => {
    const g = getGarage(c);
    if (g.own && !isEffectivelyMaxed(c, g)) return true;
    if (state.wcIncludeKeyWait && !g.own && g.st >= 1 && g.st < expectedMaxStars(c, g)) return true;
    return false;
  });
  candidates.sort((a, b) => wildcardPriorityScore(b, getGarage(b)) - wildcardPriorityScore(a, getGarage(a)));

  window._currentExportRows = candidates;
  window._currentExportScope = `万能卡分配 · ${state.wcClass} 级候选车`;

  // 判断当前有没有真正值得喂的 T0/T1/T2 强车（T3/T4 绝不放进「首选/次选推荐」大卡！）
  const ownedCands = candidates.filter(c => getGarage(c).own);
  const worthCands = ownedCands.filter(c => wildcardVerdict(c, getGarage(c)).tierScore >= 3);
  const topWorth = ownedCands.filter(c => ["T0", "T1"].includes(c.mp_t) || ["T0", "T1"].includes(c.s_t));
  let warnHtml = "";
  if (ownedUnmax.length === 0) {
    warnHtml = `<div class="wc-banner-warn">🎉 你当前已拥有的 <b>${state.wcClass} 级车</b> 已经全部满星（共 ${ownedMaxed.length} 辆），没有可喂的车了！多余的 ${state.wcClass} 级万能卡可以直接留给后续新解锁的 T0/T1 强车，或溢出发红币。</div>`;
  } else if (worthCands.length === 0) {
    warnHtml = `<div class="wc-banner-warn">🛑 你当前未满星的 ${ownedCands.length} 辆 ${state.wcClass} 级车全是 <b>T3 / T4 冷门车</b>，<b>不建议浪费万能卡</b>！建议留着等后续解锁 T0/T1 强车，或快溢出时再随便消耗。</div>`;
  } else if (topWorth.length === 0) {
    warnHtml = `<div class="wc-banner-warn">⚠️ 你当前未满星的 ${state.wcClass} 级车里没有 T0/T1 人权车（最靠前的是 T2 的 <b>${esc(worthCands[0].zh || worthCands[0].en)}</b>）。万能卡未满上限建议先留着，快溢出时再给下方推荐车。</div>`;
  }

  // Top 3 Hero 推荐卡（仅展示 T0/T1/T2 值得喂的车，绝不把 T3/T4「别浪费」标成推荐！）
  const medals = [
    { icon: "🥇 首选喂卡", cls: "rank-gold", col: "#fbbf24" },
    { icon: "🥈 次选推荐", cls: "rank-silver", col: "#38bdf8" },
    { icon: "🥉 备选方案", cls: "rank-bronze", col: "#c084fc" },
  ];
  const heroCards = worthCands.slice(0, 3).map((c, idx) => {
    const g = getGarage(c);
    const v = wildcardVerdict(c, g);
    const m = medals[idx];
    const bpHint = g.nbp ? `升 ${g.nst}★ 需 ${g.nbp} 图` : `当前 ${g.st}★ 未满星`;
    const sExtra = c.s_t ? `，官方 S 车榜 ${c.s_t}(${c.s_s.toFixed(2)}分)` : "";
    const reason = `${c.lg}段位 ${c.mp_t} ${TIER_INFO[c.mp_t].label}（${c.mp_s.toFixed(2)}分）· ${c.cls}级综合 #${c.cls_rk}/${c.cls_n}${sExtra}；当前 ${g.st}★（${bpHint}）${g.key ? "，且为稀缺钥匙车" : ""}。`;
    return `<div class="wc-hero ${m.cls}">
      <div class="wc-medal">
        <span style="color:${m.col}">${m.icon}</span>
        <span class="adv ${v.cls}">${v.txt}</span>
      </div>
      <div class="car-cell" style="min-width:0;">
        <img class="car-thumb" src="${c.img}" alt="" />
        <div style="min-width:0;flex:1;">
          <div class="car-en" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.en)}</div>
          <div class="car-sub">${esc(c.zh || c.brand)} · 满改 <span class="num">${c.rank}</span>${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div>
          <span class="lg-chip">${c.lg} #${c.lg_rk}</span>
          <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${c.mp_s.toFixed(2)}</span>
        </div>
        ${renderGarageCell(c)}
      </div>
      <div class="wc-reason">${reason}</div>
    </div>`;
  }).join("");

  const tableRows = candidates.length
    ? candidates.map((c, i) => {
        const g = getGarage(c);
        const v = wildcardVerdict(c, g);
        return `<tr>
          <td class="rank-num num ${i<3?'rank-'+(i+1):''}">${i + 1}</td>
          <td>
            <div class="car-cell">
              <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
              <div>
                <div class="car-en"><span class="cls-badge cls-${c.cls}" style="width:19px;height:19px;font-size:11px;margin-right:5px;">${c.cls}</span>${esc(c.en)}${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
                <div class="car-sub">${esc(c.zh || c.brand)} · 满改 <span class="num">${c.rank}</span>${c.tags.map(t=>`<span class="tag-mini">${t}</span>`).join("")}</div>
              </div>
            </div>
          </td>
          <td class="num" style="font-weight:800;">${c.cls}级 #${c.cls_rk}<span style="color:var(--text-muted);font-weight:500"> /${c.cls_n}</span></td>
          <td>
            <span class="lg-chip">${c.lg} #${c.lg_rk}</span>
            <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${TIER_INFO[c.mp_t].label}</span>
            ${c.s_t ? `<div style="margin-top:3px;font-size:11px;color:var(--text-sub)">S榜 ${c.s_t} ${c.s_s.toFixed(2)}</div>` : ""}
          </td>
          <td>${renderScoreBar(c.mp_s, c.mp_v)}</td>
          <td>${renderGarageCell(c)}</td>
          <td><span class="adv ${v.cls}">${v.txt}</span></td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="7" style="text-align:center;padding:28px;color:var(--text-sub);">当前等级与星级下暂无可喂卡车辆</td></tr>`;

  const unownedHintHtml = unownedTop.length
    ? `<div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">🎯 顺便参考：你还没解锁的 ${state.wcClass} 级 T0/T1 强车（${unownedTop.length} 辆）</h2>
            <div class="card-desc">如果手头万能卡快溢出，或者近期活动能解锁以下神车，建议留卡等解锁后直接冲星</div>
          </div>
        </div>
        <div class="wall-cards">
          ${unownedTop.slice(0, 12).map(c => {
            const g = getGarage(c);
            return `<div class="w-card" data-edit="${c.id}">
              <div class="w-top">
                <img class="w-thumb" src="${c.img}" alt="" loading="lazy" />
                <div style="min-width:0;flex:1;">
                  <div class="w-title">#${c.cls_rk} ${esc(c.en)}</div>
                  <div style="font-size:11px;color:var(--text-sub);">${esc(c.zh || c.brand)} · ${c.lg} ${c.mp_t}</div>
                </div>
              </div>
              <div class="w-bot">
                <span class="num" style="font-weight:800;color:${scoreColor(c.mp_s)}">${c.mp_s.toFixed(2)}分</span>
                <span>${g.st > 0 ? `<b style="color:#c084fc">🔑${g.st}★缺钥匙</b>` : '<span style="color:#f87171">未解锁</span>'}</span>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>`
    : "";

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">🃏 通行证 / 活动万能卡分配助手</h2>
          <div class="card-desc">国服万能卡仅分车阶（D / C / B / A / S，不限星级），直接从你<b>已拥有且未满星</b>的同级车里排最优喂卡顺位</div>
        </div>
        <label style="font-size:12px;color:var(--text-sub);display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
          <input type="checkbox" id="wcKeyWaitChk" ${state.wcIncludeKeyWait?"checked":""} />
          顺便列出未解锁的高星钥匙车
        </label>
      </div>

      <div class="pill-bar">${clsPills}</div>
      ${warnHtml}
      ${heroCards ? `<div class="wc-grid">${heroCards}</div>` : ""}

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>喂卡顺位</th>
              <th>候选赛车（${state.wcClass} 级）</th>
              <th>${state.wcClass}级排名</th>
              <th>多人段位 / 档位</th>
              <th>段内均分</th>
              <th>当前星级 / 图纸（点击编辑）</th>
              <th>喂卡建议</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </div>
    ${unownedHintHtml}
  `;
}

// ---------------- VIEW 2: MULTIPLAYER LEAGUES ----------------
function renderMpView() {
  const all = RAW_DATA.cars;
  const leaguePills = [
    `<button class="pill ${state.mpLeague==="ALL"?"active":""}" data-mplg="ALL">全部 9 段 <span class="cnt">${all.length}</span></button>`,
    ...RAW_DATA.leagues.map(lg => {
      const n = all.filter(c => c.lg === lg).length;
      return `<button class="pill ${state.mpLeague===lg?"active":""}" data-mplg="${lg}">${lg} <span class="cnt">${n}</span></button>`;
    }),
  ].join("");

  let list = all.filter(c => {
    if (state.mpLeague !== "ALL" && c.lg !== state.mpLeague) return false;
    if (state.mpClass !== "ALL" && c.cls !== state.mpClass) return false;
    if (state.mpTier !== "ALL" && c.mp_t !== state.mpTier) return false;
    if (!matchOwnFilter(c, state.mpOwn)) return false;
    if (!matchSearch(c, state.mpSearch)) return false;
    return true;
  });

  if (state.mpSort === "score") {
    list.sort((a, b) => (state.mpLeague === "ALL" ? a.lg_i - b.lg_i : 0) || b.mp_s - a.mp_s || b.rank - a.rank);
  } else if (state.mpSort === "pure_score") {
    list.sort((a, b) => b.mp_s - a.mp_s || a.lg_i - b.lg_i);
  } else if (state.mpSort === "rank") {
    list.sort((a, b) => b.rank - a.rank);
  } else if (state.mpSort === "stars") {
    list.sort((a, b) => {
      const ga = getGarage(a), gb = getGarage(b);
      return (gb.own - ga.own) || (gb.st - ga.st) || (b.mp_s - a.mp_s);
    });
  }

  window._currentExportRows = list;
  window._currentExportScope = `多人段位榜 · ${state.mpLeague === "ALL" ? "全部9段" : state.mpLeague + "段位"}${state.mpSearch || state.mpClass !== "ALL" || state.mpTier !== "ALL" || state.mpOwn !== "ALL" ? "（当前筛选）" : ""}`;

  // Cross-class composition note for selected league
  let compHtml = "";
  if (state.mpLeague !== "ALL") {
    const lc = all.filter(c => c.lg === state.mpLeague);
    const counts = {};
    lc.forEach(c => counts[c.cls] = (counts[c.cls] || 0) + 1);
    const badges = RAW_DATA.classes.filter(k => counts[k]).map(k =>
      `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:8px;"><span class="cls-badge cls-${k}" style="width:18px;height:18px;font-size:10px">${k}</span><b>${counts[k]}辆</b></span>`
    ).join("");
    compHtml = `<div style="margin-bottom:10px;font-size:12px;color:var(--text-sub);display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
      <span><b>${state.mpLeague}段位</b> 跨等级构成：</span>${badges}
      <span style="margin-left:auto;">筛选命中 <b class="num">${list.length}</b> / ${lc.length} 辆</span>
    </div>`;
  }

  let bodyHtml = "";
  if (state.mpView === "wall") {
    bodyHtml = RAW_DATA.tiers.map(tk => {
      const tc = list.filter(c => c.mp_t === tk).sort((a, b) => b.mp_s - a.mp_s);
      if (!tc.length) return "";
      const ti = TIER_INFO[tk];
      return `<div class="wall-row">
        <div class="wall-label" style="background:${ti.bg};color:${ti.color};border:1px solid color-mix(in srgb, ${ti.color} 35%, transparent)">
          <div class="wl-big">${ti.label}</div>
          <div class="wl-sub">${tk} · ${ti.sub}</div>
          <div class="wl-cnt num">${tc.length} 辆</div>
        </div>
        <div class="wall-cards">
          ${tc.map(c => {
            const g = getGarage(c);
            const maxed = isEffectivelyMaxed(c, g);
            const cardCls = g.own ? (maxed ? "is-maxed" : "is-owned") : "";
            return `<div class="w-card ${cardCls}" data-edit="${c.id}">
              <div class="w-top">
                <img class="w-thumb" src="${c.img}" alt="" loading="lazy" />
                <div style="min-width:0;flex:1;">
                  <div class="w-title"><span class="cls-badge cls-${c.cls}" style="width:17px;height:17px;font-size:10px;margin-right:4px;">${c.cls}</span>${esc(c.en)}</div>
                  <div style="font-size:11px;color:var(--text-sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.zh || c.brand)} · ${c.rank}</div>
                </div>
              </div>
              <div class="w-bot">
                <span class="num" style="font-weight:800;color:${scoreColor(c.mp_s)}">${c.mp_s.toFixed(2)}分 <span style="color:var(--text-muted);font-weight:500">${c.mp_v?c.mp_v+'票':''}</span></span>
                <span>${g.own ? `<b style="color:${maxed?'#fbbf24':'#4ade80'}">${g.st}★${maxed?'满':''}</b>` : (g.st>0 ? `<b style="color:#c084fc">🔑${g.st}★</b>` : '<span style="color:var(--text-muted)">未拥有</span>')}</span>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>`;
    }).join("") || `<div class="card" style="text-align:center;color:var(--text-sub);">无匹配车辆</div>`;
  } else {
    bodyHtml = `<div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>段内排名</th>
            <th>赛车（跨等级）</th>
            <th>段位 / 梯队</th>
            <th>多人均分</th>
            <th>满改分</th>
            <th>同级排名</th>
            <th>我的车库（点击编辑）</th>
            <th>养车建议</th>
          </tr>
        </thead>
        <tbody>
          ${list.length ? list.map(c => {
            const g = getGarage(c);
            const adv = getAdvice(c, g);
            return `<tr>
              <td class="rank-num num ${c.lg_rk<=3?'rank-'+c.lg_rk:''}">#${c.lg_rk}</td>
              <td>
                <div class="car-cell">
                  <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
                  <div>
                    <div class="car-en"><span class="cls-badge cls-${c.cls}" style="width:20px;height:20px;font-size:11px;margin-right:6px;">${c.cls}</span>${esc(c.en)}${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
                    <div class="car-sub">${esc(c.zh || c.brand)}${c.brand && c.zh ? ' · '+esc(c.brand) : ''}${c.tags.map(t=>`<span class="tag-mini">${t}</span>`).join("")}</div>
                  </div>
                </div>
              </td>
              <td>
                <span class="lg-chip">${c.lg}</span>
                <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${TIER_INFO[c.mp_t].label}</span>
              </td>
              <td>${renderScoreBar(c.mp_s, c.mp_v)}</td>
              <td class="num" style="font-weight:700">${c.rank}</td>
              <td class="num">${c.cls}级 #${c.cls_rk}${c.s_t ? `<div style="font-size:11px;color:var(--text-sub)">S榜 ${c.s_t} ${c.s_s.toFixed(2)}</div>` : ""}</td>
              <td>${renderGarageCell(c)}</td>
              <td><span class="adv ${adv.cls}">${adv.txt}</span></td>
            </tr>`;
          }).join("") : `<tr><td colspan="8" style="text-align:center;padding:30px;color:var(--text-sub);">没有符合筛选条件的车辆</td></tr>`}
        </tbody>
      </table>
    </div>`;
  }

  return `
    <div class="pill-bar">${leaguePills}</div>
    <div class="filters">
      <input class="search-input" id="mpSearch" placeholder="搜车名、中文别名、品牌、满改分..." value="${esc(state.mpSearch)}" />
      <select class="select" id="mpClassSel">
        <option value="ALL">全部车阶</option>
        ${RAW_DATA.classes.map(k => `<option value="${k}" ${state.mpClass===k?"selected":""}>仅 ${k} 级车</option>`).join("")}
      </select>
      <select class="select" id="mpTierSel">
        <option value="ALL">全部 T 度</option>
        ${RAW_DATA.tiers.map(t => `<option value="${t}" ${state.mpTier===t?"selected":""}>${t} ${TIER_INFO[t].label}</option>`).join("")}
      </select>
      <select class="select" id="mpOwnSel">
        <option value="ALL" ${state.mpOwn==="ALL"?"selected":""}>全部车库状态</option>
        <option value="OWNED" ${state.mpOwn==="OWNED"?"selected":""}>✅ 仅看已拥有</option>
        <option value="OWNED_UNMAX" ${state.mpOwn==="OWNED_UNMAX"?"selected":""}>🔥 已拥有未满星</option>
        <option value="MAXED" ${state.mpOwn==="MAXED"?"selected":""}>⭐ 已满星/金车</option>
        <option value="UNOWNED" ${state.mpOwn==="UNOWNED"?"selected":""}>⬜ 仅看未拥有</option>
        <option value="KEY" ${state.mpOwn==="KEY"?"selected":""}>🔑 仅看钥匙车</option>
        <option value="WISH" ${state.mpOwn==="WISH"?"selected":""}>⭐ 我的心愿单</option>
      </select>
      <select class="select" id="mpSortSel">
        <option value="score" ${state.mpSort==="score"?"selected":""}>排序：段位+均分</option>
        <option value="pure_score" ${state.mpSort==="pure_score"?"selected":""}>排序：纯均分降序</option>
        <option value="rank" ${state.mpSort==="rank"?"selected":""}>排序：满改技术分</option>
        <option value="stars" ${state.mpSort==="stars"?"selected":""}>排序：我的星级</option>
      </select>
      <div class="view-switch">
        <button class="${state.mpView==="table"?"active":""}" data-mpview="table">📋 表格</button>
        <button class="${state.mpView==="wall"?"active":""}" data-mpview="wall">🧱 梯队墙</button>
      </div>
    </div>
    ${compHtml}
    ${bodyHtml}
  `;
}

// ---------------- VIEW 3: CLASS RANKINGS ----------------
function renderClassView() {
  const all = RAW_DATA.cars;
  const clsPills = RAW_DATA.classes.map(cl => {
    const n = all.filter(c => c.cls === cl).length;
    return `<button class="pill ${state.clsActive===cl?"active":""}" data-clsbtn="${cl}">
      <span class="cls-badge cls-${cl}" style="width:18px;height:18px;font-size:10px">${cl}</span> ${cl} 级车 <span class="cnt">${n}</span>
    </button>`;
  }).join("");

  const isS = state.clsActive === "S";
  const clsCars = all.filter(c => c.cls === state.clsActive);
  const lgSet = [...new Set(clsCars.map(c => c.lg))].sort((a, b) => RAW_DATA.leagues.indexOf(a) - RAW_DATA.leagues.indexOf(b));

  let list = clsCars.filter(c => {
    if (state.clsLeague !== "ALL" && c.lg !== state.clsLeague) return false;
    if (state.clsTier !== "ALL") {
      const tVal = isS && c.s_t ? c.s_t : c.mp_t;
      if (tVal !== state.clsTier) return false;
    }
    if (!matchOwnFilter(c, state.clsOwn)) return false;
    if (!matchSearch(c, state.clsSearch)) return false;
    return true;
  });

  if (state.clsSort === "power") {
    list.sort((a, b) => a.cls_rk - b.cls_rk);
  } else if (state.clsSort === "mp_score") {
    list.sort((a, b) => b.mp_s - a.mp_s || a.lg_i - b.lg_i);
  } else if (state.clsSort === "rank") {
    list.sort((a, b) => b.rank - a.rank);
  } else if (state.clsSort === "stars") {
    list.sort((a, b) => {
      const ga = getGarage(a), gb = getGarage(b);
      return (gb.own - ga.own) || (gb.st - ga.st) || (a.cls_rk - b.cls_rk);
    });
  }

  window._currentExportRows = list;
  window._currentExportScope = `各等级排行 · ${state.clsActive} 级车${state.clsSearch || state.clsLeague !== "ALL" || state.clsTier !== "ALL" || state.clsOwn !== "ALL" ? "（当前筛选）" : ""}`;

  const explain = isS
    ? `<b>S 级车（99 辆）</b>：默认直接采用小程序官方 <b>「S车从夯到拉」专项榜</b> 排序，同时展示每辆车在多人排位中的所在段位与段内评分。`
    : `<b>${state.clsActive} 级车（${clsCars.length} 辆）</b>：分布在 <b>${lgSet.join(" / ")}</b> 段位。默认按「<b>高段位优先 + 段内实战均分</b>」综合排同级强度（避免低段位强车虚高于高段位主力），也可随时切换按纯段内均分或满改分排序。`;

  let bodyHtml = "";
  if (state.clsView === "wall") {
    // S车按 s_t 分组；其他等级按「多人段位」分组，段位内按均分排序，直观看到同级车跨段位强弱！
    if (isS) {
      bodyHtml = RAW_DATA.tiers.map(tk => {
        const tc = list.filter(c => (c.s_t || c.mp_t) === tk);
        if (!tc.length) return "";
        const ti = TIER_INFO[tk];
        return `<div class="wall-row">
          <div class="wall-label" style="background:${ti.bg};color:${ti.color};border:1px solid color-mix(in srgb, ${ti.color} 35%, transparent)">
            <div class="wl-big">${ti.label}</div>
            <div class="wl-sub">S榜 ${tk}</div>
            <div class="wl-cnt num">${tc.length} 辆</div>
          </div>
          <div class="wall-cards">
            ${tc.map(c => {
              const g = getGarage(c);
              const maxed = isEffectivelyMaxed(c, g);
              const sc = c.s_s !== null ? c.s_s : c.mp_s;
              const cardCls = g.own ? (maxed ? "is-maxed" : "is-owned") : "";
              return `<div class="w-card ${cardCls}" data-edit="${c.id}">
                <div class="w-top">
                  <img class="w-thumb" src="${c.img}" alt="" loading="lazy" />
                  <div style="min-width:0;flex:1;">
                    <div class="w-title">#${c.cls_rk} ${esc(c.en)}</div>
                    <div style="font-size:11px;color:var(--text-sub);">${esc(c.zh || c.brand)} · ${c.lg} ${c.mp_t}</div>
                  </div>
                </div>
                <div class="w-bot">
                  <span class="num" style="font-weight:800;color:${scoreColor(sc)}">S榜 ${sc.toFixed(2)}分</span>
                  <span>${g.own ? `<b style="color:${maxed?'#fbbf24':'#4ade80'}">${g.st}★${maxed?'满':''}</b>` : (g.st>0 ? `<b style="color:#c084fc">🔑${g.st}★</b>` : '<span style="color:var(--text-muted)">未拥有</span>')}</span>
                </div>
              </div>`;
            }).join("")}
          </div>
        </div>`;
      }).join("");
    } else {
      bodyHtml = lgSet.map(lg => {
        const lc = list.filter(c => c.lg === lg);
        if (!lc.length) return "";
        return `<div class="wall-row">
          <div class="wall-label" style="background:var(--bg-elev);border:1px solid var(--border)">
            <div class="wl-big">${lg}</div>
            <div class="wl-sub">${state.clsActive} 级车</div>
            <div class="wl-cnt num">${lc.length} 辆</div>
          </div>
          <div class="wall-cards">
            ${lc.map(c => {
              const g = getGarage(c);
              const maxed = isEffectivelyMaxed(c, g);
              const cardCls = g.own ? (maxed ? "is-maxed" : "is-owned") : "";
              return `<div class="w-card ${cardCls}" data-edit="${c.id}">
                <div class="w-top">
                  <img class="w-thumb" src="${c.img}" alt="" loading="lazy" />
                  <div style="min-width:0;flex:1;">
                    <div class="w-title">#${c.cls_rk} ${esc(c.en)}</div>
                    <div style="font-size:11px;color:var(--text-sub);">${esc(c.zh || c.brand)} · ${c.rank}</div>
                  </div>
                </div>
                <div class="w-bot">
                  <span class="tier-badge tier-${c.mp_t}">${c.mp_t} ${c.mp_s.toFixed(2)}</span>
                  <span>${g.own ? `<b style="color:${maxed?'#fbbf24':'#4ade80'}">${g.st}★${maxed?'满':''}</b>` : (g.st>0 ? `<b style="color:#c084fc">🔑${g.st}★</b>` : '<span style="color:var(--text-muted)">未拥有</span>')}</span>
                </div>
              </div>`;
            }).join("")}
          </div>
        </div>`;
      }).join("");
    }
  } else {
    bodyHtml = `<div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>${state.clsActive}级排名</th>
            <th>赛车</th>
            ${isS ? '<th>S车专项榜（官方）</th>' : '<th>同级综合强度</th>'}
            <th>多人段位 / 段内表现</th>
            <th>满改分</th>
            <th>我的车库（点击编辑）</th>
            <th>养车建议</th>
          </tr>
        </thead>
        <tbody>
          ${list.length ? list.map(c => {
            const g = getGarage(c);
            const adv = getAdvice(c, g);
            const primaryCol = isS && c.s_s !== null
              ? `<div style="display:flex;align-items:center;gap:8px;">
                   <span class="tier-badge tier-${c.s_t}">${c.s_t} ${TIER_INFO[c.s_t].label}</span>
                   ${renderScoreBar(c.s_s, c.s_v)}
                 </div>`
              : `<div style="display:flex;align-items:center;gap:8px;">
                   <span class="tier-badge tier-${c.mp_t}">${c.mp_t} ${TIER_INFO[c.mp_t].label}</span>
                   ${renderScoreBar(c.mp_s, c.mp_v)}
                 </div>`;
            return `<tr>
              <td class="rank-num num ${c.cls_rk<=3?'rank-'+c.cls_rk:''}">#${c.cls_rk}</td>
              <td>
                <div class="car-cell">
                  <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
                  <div>
                    <div class="car-en"><span class="cls-badge cls-${c.cls}" style="width:20px;height:20px;font-size:11px;margin-right:6px;">${c.cls}</span>${esc(c.en)}${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
                    <div class="car-sub">${esc(c.zh || c.brand)}${c.brand && c.zh ? ' · '+esc(c.brand) : ''}${c.tags.map(t=>`<span class="tag-mini">${t}</span>`).join("")}</div>
                  </div>
                </div>
              </td>
              <td>${primaryCol}</td>
              <td>
                <span class="lg-chip">${c.lg} #${c.lg_rk}</span>
                <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${c.mp_s.toFixed(2)}分</span>
              </td>
              <td class="num" style="font-weight:700">${c.rank}</td>
              <td>${renderGarageCell(c)}</td>
              <td><span class="adv ${adv.cls}">${adv.txt}</span></td>
            </tr>`;
          }).join("") : `<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--text-sub);">没有符合筛选条件的车辆</td></tr>`}
        </tbody>
      </table>
    </div>`;
  }

  return `
    <div class="pill-bar">${clsPills}</div>
    <div style="font-size:12px;color:var(--text-sub);background:var(--bg-elev);border:1px solid var(--border);border-radius:9px;padding:9px 12px;margin-bottom:12px;">
      ${explain}
    </div>
    <div class="filters">
      <input class="search-input" id="clsSearch" placeholder="搜 ${state.clsActive} 级车名、别名、品牌..." value="${esc(state.clsSearch)}" />
      <select class="select" id="clsLgSel">
        <option value="ALL">全部所在段位</option>
        ${lgSet.map(l => `<option value="${l}" ${state.clsLeague===l?"selected":""}>${l}段位</option>`).join("")}
      </select>
      <select class="select" id="clsTierSel">
        <option value="ALL">全部 T 度</option>
        ${RAW_DATA.tiers.map(t => `<option value="${t}" ${state.clsTier===t?"selected":""}>${t} ${TIER_INFO[t].label}</option>`).join("")}
      </select>
      <select class="select" id="clsOwnSel">
        <option value="ALL" ${state.clsOwn==="ALL"?"selected":""}>全部车库状态</option>
        <option value="OWNED" ${state.clsOwn==="OWNED"?"selected":""}>✅ 仅看已拥有</option>
        <option value="OWNED_UNMAX" ${state.clsOwn==="OWNED_UNMAX"?"selected":""}>🔥 已拥有未满星</option>
        <option value="MAXED" ${state.clsOwn==="MAXED"?"selected":""}>⭐ 已满星/金车</option>
        <option value="UNOWNED" ${state.clsOwn==="UNOWNED"?"selected":""}>⬜ 仅看未拥有</option>
        <option value="KEY" ${state.clsOwn==="KEY"?"selected":""}>🔑 仅看钥匙车</option>
        <option value="WISH" ${state.clsOwn==="WISH"?"selected":""}>⭐ 我的心愿单</option>
      </select>
      <select class="select" id="clsSortSel">
        <option value="power" ${state.clsSort==="power"?"selected":""}>${isS ? "排序：官方 S 车专项榜" : "排序：同级综合强度(高段优先)"}</option>
        <option value="mp_score" ${state.clsSort==="mp_score"?"selected":""}>排序：多人段内均分</option>
        <option value="rank" ${state.clsSort==="rank"?"selected":""}>排序：满改技术分</option>
        <option value="stars" ${state.clsSort==="stars"?"selected":""}>排序：我的星级</option>
      </select>
      <div class="view-switch">
        <button class="${state.clsView==="table"?"active":""}" data-clsview="table">📋 表格</button>
        <button class="${state.clsView==="wall"?"active":""}" data-clsview="wall">🧱 分组墙</button>
      </div>
    </div>
    ${bodyHtml}
  `;
}

const GUIDE_DISMISS_KEY = STORAGE_KEY + "_guide_dismissed";
let guideDismissed = false;
try { guideDismissed = localStorage.getItem(GUIDE_DISMISS_KEY) === "1"; } catch {}

function renderWelcomeBanner() {
  if (!IS_SHARE || guideDismissed) return "";
  const ovCount = Object.keys(overrides).length;
  return `<div class="guide-banner">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
      <div style="font-weight:800;font-size:15px;">👋 欢迎使用 A9 国服强度榜 & 车库养车规划</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn btn-primary" id="wbIosScan">📱 录屏 / 截图自动识图</button>
        <button class="btn" id="wbImport">📂 导入车库 JSON</button>
        <button class="btn" id="wbQuick">⚡ 快捷改星</button>
        <button class="btn" id="wbMore">📖 完整教程</button>
        <button class="btn" id="wbDismiss">知道了，收起</button>
      </div>
    </div>
    <div class="guide-steps">
      <div class="guide-step"><b>① 数据只存本机，打开即用</b><br/>当前已记录 ${ovCount} 辆车，你可以直接查看全服 <b>9 大多人段位</b> & <b>6 大等级排行</b>，录入的车库仅保存在你自己浏览器里。</div>
      <div class="guide-step"><b>② 录屏识图 / JSON 一键录入</b><br/>iOS 与免 Root 手机直接点 <b>📱 录屏识图</b> 传入车库录屏/截图自动识别；安卓 Root 玩家可直接 <b>📂 导入 JSON</b> 同步全车库。</div>
      <div class="guide-step"><b>③ 也能 30 秒手动快填主力</b><br/>点 <b>⚡ 快捷改星</b> 直接在表格里点 1★~6★ / 满星；改完一处，<b>养车优先级</b>和<b>万能卡给谁</b>全站自动实时更新！</div>
    </div>
  </div>`;
}

// ---------------- VIEW 4: GARAGE AUDIT / UNOWNED CHECKLIST ----------------
function renderAuditView() {
  const all = RAW_DATA.cars;
  const unowned = all.filter(c => !getGarage(c).own);
  const keyUnv = all.filter(c => { const g = getGarage(c); return g.kunv && !overrides[c.id]; });
  const ownedUnmax = all.filter(c => { const g = getGarage(c); return g.own && !isEffectivelyMaxed(c, g); });
  const maxed = all.filter(c => isEffectivelyMaxed(c, getGarage(c)));
  const ownedTotal = all.length - unowned.length;

  let pool = all;
  if (state.auditFilter === "UNOWNED") pool = unowned;
  else if (state.auditFilter === "KEY_UNV") pool = keyUnv;
  else if (state.auditFilter === "OWNED_UNMAX") pool = ownedUnmax;
  else if (state.auditFilter === "MAXED") pool = maxed;

  const clsPills = [
    `<button class="pill ${state.auditClass==="ALL"?"active":""}" data-audcls="ALL">全部车阶 <span class="cnt">${pool.length}</span></button>`,
    ...RAW_DATA.classes.map(cl => {
      const n = pool.filter(c => c.cls === cl).length;
      return `<button class="pill ${state.auditClass===cl?"active":""}" data-audcls="${cl}"><span class="cls-badge cls-${cl}" style="width:17px;height:17px;font-size:10px">${cl}</span> ${cl} 级 <span class="cnt">${n}</span></button>`;
    }),
  ].join("");

  let list = pool.filter(c => {
    if (state.auditClass !== "ALL" && c.cls !== state.auditClass) return false;
    if (!matchSearch(c, state.auditSearch)) return false;
    return true;
  });

  // 严格按「游戏车库顺序」排序：车阶 R → S → A → B → C → D，同阶内按满改分降序！
  list.sort((a, b) => (RAW_DATA.classes.indexOf(a.cls) - RAW_DATA.classes.indexOf(b.cls)) || (b.rank - a.rank));
  window._currentExportRows = list;
  window._currentExportScope = `车库核对 · ${state.auditFilter === "UNOWNED" ? "仅看未拥有" : (state.auditFilter === "OWNED_UNMAX" ? "已拥有未满星" : (state.auditFilter === "MAXED" ? "已满星" : (state.auditFilter === "KEY_UNV" ? "待核对钥匙车" : "全部车辆")))}${state.auditClass !== "ALL" ? " · " + state.auditClass + "级" : ""}`;

  // 按车阶分组渲染，方便对照游戏内车库从上往下扫一眼勾完
  const groups = RAW_DATA.classes
    .map(cl => ({ cl, items: list.filter(c => c.cls === cl) }))
    .filter(g => g.items.length > 0);

  const groupsHtml = groups.length
    ? groups.map(grp => `
      <div class="card" style="padding:14px 16px;">
        <div class="card-head" style="margin-bottom:10px;">
          <h3 class="card-title">
            <span class="cls-badge cls-${grp.cl}">${grp.cl}</span>
            ${grp.cl} 级车（${grp.items.length} 辆）
          </h3>
          <span style="font-size:12px;color:var(--text-sub);">按满改评分降序 · 与游戏内车库顺序一致</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:72px">满改分</th>
                <th>赛车</th>
                <th>多人段位 / 档位</th>
                <th>一键修改星级（点完立刻同步全站）</th>
              </tr>
            </thead>
            <tbody>
              ${grp.items.map(c => {
                const g = getGarage(c);
                const maxS = expectedMaxStars(c, g);
                const isMx = isEffectivelyMaxed(c, g);
                const starBtns = [];
                for (let s = 1; s <= maxS; s++) {
                  const isCur = g.own && g.st === s && !isMx;
                  starBtns.push(`<button class="qbtn ${isCur?'on':''}" data-qset="${c.id}|${s}">${s}★</button>`);
                }
                return `<tr>
                  <td class="num" style="font-weight:800;font-size:14px;">${c.rank}</td>
                  <td>
                    <div class="car-cell">
                      <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
                      <div>
                        <div class="car-en">${esc(c.en)}${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
                        <div class="car-sub">${esc(c.zh || c.brand)}${c.brand && c.zh ? ' · '+esc(c.brand) : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="lg-chip">${c.lg} #${c.lg_rk}</span>
                    <span class="tier-badge tier-${c.mp_t}" style="margin-left:4px;">${c.mp_t} ${c.mp_s.toFixed(2)}</span>
                  </td>
                  <td>
                    <div class="qbar" style="max-width:none;">
                      <button class="qbtn ${!g.own?'on-none':''}" data-qset="${c.id}|0">未拥有</button>
                      ${starBtns.join("")}
                      <button class="qbtn ${isMx?'on-max':''}" data-qset="${c.id}|max">满星(${maxS}★)</button>
                      <button class="qbtn" data-edit="${c.id}" title="更多设置">⋯</button>
                    </div>
                  </td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `).join("")
    : `<div class="card" style="text-align:center;padding:32px;color:var(--text-sub);">当前筛选下没有车辆 🎉</div>`;

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">📋 车库快速核对清单（已拥有 <span class="num" style="color:#4ade80">${ownedTotal}</span> / ${all.length} 辆 · 未拥有 <span class="num" style="color:#fb923c">${unowned.length}</span> 辆）</h2>
          <div class="card-desc">车库数量多时直接看 <b>「仅看未拥有」</b>（按游戏内车阶+满改分顺序排列），扫一眼把你其实已经拥有的那几辆点一下星级或「满星」就立刻对齐！</div>
        </div>
        ${IS_SHARE && ownedTotal < 50 ? `<button class="btn" id="btnMarkAllOwned" title="老玩家如果已有 250+ 辆车，可先一键全标已拥有，再去把少数没解锁的点成未拥有">⚡ 老玩家反选：一键全标已拥有</button>` : ""}
      </div>

      <div class="prio-tabs">
        <button class="prio-tab ${state.auditFilter==="UNOWNED"?"active":""}" data-audf="UNOWNED">⬜ 仅看未拥有 (${unowned.length})</button>
        ${keyUnv.length ? `<button class="prio-tab ${state.auditFilter==="KEY_UNV"?"active":""}" data-audf="KEY_UNV">🔑 待核对钥匙车 (${keyUnv.length})</button>` : ""}
        <button class="prio-tab ${state.auditFilter==="OWNED_UNMAX"?"active":""}" data-audf="OWNED_UNMAX">🔥 已拥有未满星 (${ownedUnmax.length})</button>
        <button class="prio-tab ${state.auditFilter==="MAXED"?"active":""}" data-audf="MAXED">⭐ 已满星 (${maxed.length})</button>
        <button class="prio-tab ${state.auditFilter==="ALL"?"active":""}" data-audf="ALL">全部车辆 (${all.length})</button>
      </div>

      <div class="pill-bar">${clsPills}</div>
      <div class="filters" style="margin-bottom:0;">
        <input class="search-input" id="audSearch" placeholder="按车名、别名、品牌或满改分快速搜..." value="${esc(state.auditSearch)}" />
      </div>
    </div>
    ${groupsHtml}
  `;
}

// ---------------- VIEW 5: GAUNTLET (RACEPICK DIV 5 + DIV 4 + PERSONALIZED TOP 5) ----------------
const GT_TYPE_META = {
  speed:  { label: "🚀 极速直道图", cls: "gt-tp-speed", tip: "偏重高极速/长直道，优先上最高极速与高满改分的强车" },
  accel:  { label: "⚡ 加速弯道图", cls: "gt-tp-accel", tip: "短程/多弯道，优先上高加速、稳操控或蓝喷/紫喷强车" },
  hybrid: { label: "⚖️ 综合均衡图", cls: "gt-tp-hybrid", tip: "极速与加速兼顾，优先上综合均分高的 T0/T1 全能主力" },
};

function getGauntletFallbackCars(trackType, ownedPool, excludeIds, needCount) {
  if (needCount <= 0 || !ownedPool.length) return [];
  const tierW = { T0: 50, T1: 36, T2: 20, T3: 8, T4: 0 };
  const scored = ownedPool
    .filter(c => !excludeIds.has(c.id))
    .map(c => {
      const g = getGarage(c);
      const starRatio = (g.st || 1) / Math.max(1, expectedMaxStars(c, g));
      let sc = (tierW[c.mp_t] || 0) + c.mp_s * 6 + starRatio * 22 + (isEffectivelyMaxed(c, g) ? 10 : 0);
      if (trackType === "speed") {
        // 极速图看重高满改分 + 高段位（S/R 极速车优先）
        sc += (c.rank / 100) * 1.45 - c.lg_i * 5.5;
        if (c.cls === "R" || c.cls === "S") sc += 14;
      } else if (trackType === "accel") {
        // 加速弯道图看重高加速/紫喷蓝喷 + A/S/B 敏捷强车
        sc += (c.rank / 100) * 0.85 - c.lg_i * 2.5;
        if (c.tags.includes("紫喷") || c.tags.includes("蓝喷")) sc += 18;
        if (c.cls === "A" || c.cls === "S" || c.cls === "R") sc += 10;
      } else {
        sc += (c.rank / 100) * 1.15 - c.lg_i * 4.0;
      }
      return { car: c, sc };
    })
    .sort((a, b) => b.sc - a.sc);
  return scored.slice(0, needCount).map(x => x.car);
}

function renderGauntletView() {
  const gt = RAW_DATA.gauntlet;
  if (!gt || !gt.tracks || !gt.tracks.length) {
    return `<div class="card" style="text-align:center;padding:36px;color:var(--text-sub);">暂未加载擂台圈速数据</div>`;
  }
  const byId = new Map(RAW_DATA.cars.map(c => [c.id, c]));
  const nicks = gt.nicks || {};
  const zone = state.gtZone === "d4" ? "d4" : "d5";
  const mode = state.gtMode === "th" ? "th" : "ex";
  const fieldKey = `${zone}_${mode}`;
  const altZoneKey = `${zone === "d5" ? "d4" : "d5"}_${mode}`;
  const zoneName = zone === "d5" ? "五区" : "四区";
  const modeName = mode === "ex" ? "高手实战" : "理论极限";
  const ownedAll = RAW_DATA.cars.filter(c => getGarage(c).own);
  const pickMode = state.gtPick === "mine" ? "mine" : "global";

  // 计算每张图的原始实测列表（紧凑格式 [id, time, vid, fb]）与命中统计
  let coveredRealTracks = 0;
  let top5HitTracks = 0;
  let zeroRealTracks = 0;
  for (const tr of gt.tracks) {
    const arr = tr[fieldKey] || [];
    const anyOwned = arr.some(r => { const c = byId.get(r[0]); return c && getGarage(c).own; });
    const top5Owned = arr.slice(0, 5).some(r => { const c = byId.get(r[0]); return c && getGarage(c).own; });
    if (anyOwned) coveredRealTracks++;
    else zeroRealTracks++;
    if (top5Owned) top5HitTracks++;
  }

  let bodyHtml = "";
  if (state.gtSub === "meta") {
    const metaList = gt.meta_rank
      .map(s => {
        const arr = s[fieldKey] || [0, 0, 0];
        return { id: s.id, k1: arr[0], k3: arr[1], k5: arr[2], car: byId.get(s.id) };
      })
      .filter(s => s.car && s.k5 > 0)
      .sort((a, b) => (b.k1 - a.k1) || (b.k3 - a.k3) || (b.k5 - a.k5) || (b.car.rank - a.car.rank));

    window._currentExportRows = metaList.map(s => s.car);
    window._currentExportScope = `擂台通解神车总榜 · ${zoneName} ${modeName}`;

    bodyHtml = `<div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>擂台强车（${zoneName} · ${modeName}）</th>
            <th>#1 霸榜图数</th>
            <th>前 3 图数</th>
            <th>进 Top 5 图数</th>
            <th>我的车库（点击编辑）</th>
            <th>擂台养车建议</th>
            <th>适用赛道</th>
          </tr>
        </thead>
        <tbody>
          ${metaList.map((s, idx) => {
            const c = s.car;
            const g = getGarage(c);
            const maxed = isEffectivelyMaxed(c, g);
            let advCls = "adv-skip", advTxt = "👍 特定图特化";
            if (g.own && maxed) { advCls = "adv-ready"; advTxt = s.k5 >= 15 ? "✅ 擂台主力已毕业" : "✅ 已满星可用"; }
            else if (g.own) { advCls = s.k5 >= 15 ? "adv-up" : "adv-ready"; advTxt = s.k5 >= 15 ? "🔥 擂台神车 · 优先升满" : "⬆️ 擂台主力可补星"; }
            else if (s.k5 >= 15) { advCls = "adv-get"; advTxt = "🎯 擂台核心缺口"; }
            else if (s.k1 >= 2) { advCls = "adv-key"; advTxt = "📌 单图霸榜强车"; }
            return `<tr>
              <td class="rank-num num ${idx<3?'rank-'+(idx+1):''}">${idx + 1}</td>
              <td>
                <div class="car-cell">
                  <img class="car-thumb" src="${c.img}" alt="" loading="lazy" />
                  <div>
                    <div class="car-en"><span class="cls-badge cls-${c.cls}" style="width:19px;height:19px;font-size:11px;margin-right:5px;">${c.cls}</span>${esc(c.en)}${g.key?'<span class="tag-mini tag-key">🔑钥匙</span>':''}</div>
                    <div class="car-sub">${esc(nicks[c.id] || c.zh || c.brand)} · 满改 <span class="num">${c.rank}</span> · ${c.lg} ${c.mp_t}</div>
                  </div>
                </div>
              </td>
              <td class="num" style="font-weight:800;font-size:15px;color:${s.k1>0?'#fbbf24':'var(--text-muted)'}">${s.k1} <span style="font-size:11px;font-weight:500;color:var(--text-muted)">张</span></td>
              <td class="num" style="font-weight:700;color:#fb923c">${s.k3} <span style="font-size:11px;font-weight:500;color:var(--text-muted)">张</span></td>
              <td>
                <div class="score-box" style="min-width:95px;">
                  <div class="score-top">
                    <span class="score-val num" style="color:var(--accent)">${s.k5}</span>
                    <span class="score-votes num">/ ${gt.total_tracks}图 (${Math.round(s.k5*100/gt.total_tracks)}%)</span>
                  </div>
                  <div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, s.k5*100/gt.total_tracks)}%;background:var(--accent)"></div></div>
                </div>
              </td>
              <td>${renderGarageCell(c)}</td>
              <td><span class="adv ${advCls}">${advTxt}</span></td>
              <td><button class="btn" data-gtcar="${esc(nicks[c.id] || c.zh || c.en)}">查看适用图 →</button></td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
  } else {
    const q = (state.gtSearch || "").trim().toLowerCase();
    const filtered = gt.tracks.filter(tr => {
      if (state.gtLoc !== "ALL" && tr.loc !== state.gtLoc) return false;
      if (state.gtType !== "ALL" && tr.tp !== state.gtType) return false;
      const arr = tr[fieldKey] || [];
      const ownAllCnt = arr.filter(r => { const c = byId.get(r[0]); return c && getGarage(c).own; }).length;
      const ownTop5Cnt = arr.slice(0, 5).filter(r => { const c = byId.get(r[0]); return c && getGarage(c).own; }).length;
      if (state.gtOwn === "HAS_OWNED" && ownAllCnt === 0) return false;
      if (state.gtOwn === "NO_OWNED" && ownAllCnt > 0) return false;
      if (state.gtOwn === "HAS_TOP5" && ownTop5Cnt === 0) return false;
      if (q) {
        const hitTrack = tr.name.toLowerCase().includes(q) || tr.loc.toLowerCase().includes(q);
        const hitCar = arr.some(r => {
          const c = byId.get(r[0]);
          const nk = (nicks[r[0]] || "").toLowerCase();
          return nk.includes(q) || (c && (c.en.toLowerCase().includes(q) || (c.zh || "").toLowerCase().includes(q)));
        });
        if (!hitTrack && !hitCar) return false;
      }
      return true;
    });

    const uniqueCars = [];
    const seenIds = new Set();
    for (const tr of filtered) {
      for (const r of (tr[fieldKey] || []).slice(0, 5)) {
        if (r[0] && !seenIds.has(r[0]) && byId.has(r[0])) {
          seenIds.add(r[0]);
          uniqueCars.push(byId.get(r[0]));
        }
      }
    }
    window._currentExportRows = uniqueCars;
    window._currentExportScope = `擂台赛道实测车 · ${zoneName} ${modeName}（当前筛选 ${filtered.length} 张图）`;

    const emptyMineBanner = (pickMode === "mine" && ownedAll.length === 0)
      ? `<div class="wc-banner-warn">💡 你当前车库还没有录入已拥有车辆（0 辆），所以「按我车库推荐」暂时无法筛选。先去 <b>📋 车库核对</b> 或右上角 <b>📂 导入 JSON</b> 录几辆主力车，或者切回 <b>🌐 全服最快 Top 5</b> 查看！</div>`
      : "";

    const cardsHtml = filtered.length
      ? filtered.map(tr => {
          const trackKey = `${tr.loc}|${tr.name}`;
          const rawArr = tr[fieldKey] || [];
          const tpInfo = GT_TYPE_META[tr.tp] || GT_TYPE_META.hybrid;
          const isExp = !!state.gtExpanded[trackKey];

          // 构造展示条目：
          // - global 模式：展示全服实测最快 Top 5（若展开则展示该图全部实测记录，共 5~22 辆）
          // - mine 模式：先从该区全部实测车里挑你已拥有的（含排 #6~#22 的平民/中坚强车！）；不够 5 辆时再查跨区实测；仍不够 5 辆则按赛道特性从你车库里自动平替补齐到 5 辆！
          let displayRows = [];
          let realMineCount = 0;

          if (pickMode === "mine") {
            const seen = new Set();
            rawArr.forEach((r, i) => {
              const c = byId.get(r[0]);
              if (c && getGarage(c).own && !seen.has(c.id)) {
                seen.add(c.id);
                displayRows.push({ cid: c.id, t: r[1], vid: r[2], fb: r[3], origRk: i + 1, isAlt: false });
              }
            });
            // 若当前区该图实测较少导致个人车库命中不足 5 辆，也补充看看另一区已拥有的实测车（不设单车评分硬上限，仅标注跨区参考）
            if (displayRows.length < 5) {
              (tr[altZoneKey] || []).forEach(r => {
                const c = byId.get(r[0]);
                if (!c || !getGarage(c).own || seen.has(c.id)) return;
                seen.add(c.id);
                displayRows.push({ cid: c.id, t: r[1], vid: r[2], fb: 1, altZone: true, origRk: null, isAlt: false });
              });
            }
            realMineCount = displayRows.length;
            if (!isExp) displayRows = displayRows.slice(0, 5);
            if (displayRows.length < 5 && ownedAll.length > 0) {
              const alts = getGauntletFallbackCars(tr.tp, ownedAll, seen, 5 - displayRows.length);
              for (const ac of alts) {
                displayRows.push({ cid: ac.id, t: null, vid: 0, fb: 0, altZone: false, origRk: null, isAlt: true });
              }
            }
          } else {
            const sliceArr = isExp ? rawArr : rawArr.slice(0, 5);
            displayRows = sliceArr.map((r, i) => ({
              cid: r[0], t: r[1], vid: r[2], fb: r[3], origRk: i + 1, isAlt: false
            }));
            realMineCount = rawArr.filter(r => { const c = byId.get(r[0]); return c && getGarage(c).own; }).length;
          }

          const ownPill = pickMode === "mine"
            ? (realMineCount > 0
                ? `<span class="status-pill st-ok">车库实测命中 ${realMineCount} 辆</span>`
                : `<span class="status-pill st-mid">车库平替推荐</span>`)
            : (realMineCount > 0
                ? `<span class="status-pill st-ok">全表命中 ${realMineCount}/${rawArr.length}</span>`
                : `<span class="status-pill st-low">⚠️ 无实测车</span>`);

          const rowsHtml = displayRows.length
            ? displayRows.map((item, idx) => {
                const rk = idx + 1;
                const c = byId.get(item.cid);
                const g = c ? getGarage(c) : null;
                const maxed = c ? isEffectivelyMaxed(c, g) : false;
                const rowCls = g && g.own ? (maxed ? "is-maxed" : "is-owned") : "";
                const ownTxt = !g
                  ? ""
                  : (g.own
                      ? `<span style="color:${maxed?'#fbbf24':'#4ade80'}">${g.st}★${maxed?'满':''}</span>`
                      : (g.st > 0 ? `<span style="color:#c084fc">🔑${g.st}★</span>` : `<span style="color:var(--text-muted)">未拥有</span>`));
                const nk = nicks[item.cid] || (c && c.zh) || "";
                const origTag = (pickMode === "mine" && item.origRk)
                  ? ` · ${zoneName}#${item.origRk}`
                  : "";
                return `<div class="gt-row ${rowCls}" ${c ? `data-edit="${c.id}"` : ""} title="点击直接修改这辆车的车库星级">
                  <span class="gt-rk ${rk<=3?'rk'+rk:''}">${rk}</span>
                  ${c ? `<img class="gt-thumb" src="${c.img}" alt="" loading="lazy" />` : ""}
                  <div class="gt-name">
                    <div class="gt-name-main">
                      ${c ? `<span class="cls-badge cls-${c.cls}" style="width:17px;height:17px;font-size:10px;">${c.cls}</span>` : ""}
                      <span style="overflow:hidden;text-overflow:ellipsis;">${esc(c ? c.en : item.cid)}</span>
                      ${item.isAlt ? '<span class="gt-alt" title="RacePick 暂未收录此车实测，按赛道极速/加速特性从你车库推荐平替">车库平替</span>' : (item.altZone ? `<span class="gt-fb" title="当前分区实测不足 5 辆，补充展示${zone==='d4'?'五区':'四区'}实测成绩">${zone==='d4'?'五区参考':'四区参考'}</span>` : (item.fb ? '<span class="gt-fb" title="高手档暂缺，参考理论档实测">理论参考</span>' : ""))}
                    </div>
                    <div class="gt-name-sub">${esc(nk)}${origTag}${item.vid ? ' · 🎬视频' : (item.isAlt && c ? ` · ${c.lg} ${c.mp_t} (${c.mp_s.toFixed(2)}分)` : '')}</div>
                  </div>
                  <span class="gt-time num" style="${item.isAlt?'color:var(--text-muted);font-size:11px;font-weight:600;':''}">${item.t !== null ? item.t.toFixed(2) + 's' : '平替'}</span>
                  <span class="gt-own num">${ownTxt}</span>
                </div>`;
              }).join("")
            : `<div style="padding:16px;text-align:center;font-size:12px;color:var(--text-muted);">当前筛选下暂无实测记录</div>`;

          const totalAvailable = pickMode === "mine" ? realMineCount : rawArr.length;
          const expandBtn = totalAvailable > 5
            ? `<button class="gt-more-btn" data-gtexpand="${esc(trackKey)}">${isExp ? "▲ 收起至 Top 5" : `▼ 展开全部 ${totalAvailable} 辆有实测记录的车（含平民/中坚）`}</button>`
            : "";

          return `<div class="gt-card ${realMineCount===0 && pickMode==='global'?'gt-missing':''}">
            <div class="gt-hd">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="gt-tname">${esc(tr.name)}</span>
                <span class="lg-chip">${esc(tr.loc)}</span>
                <span class="gt-tp ${tpInfo.cls}" title="${tpInfo.tip}">${tpInfo.label}</span>
              </div>
              ${ownPill}
            </div>
            ${rowsHtml}
            ${expandBtn}
          </div>`;
        }).join("")
      : `<div class="card" style="text-align:center;padding:32px;color:var(--text-sub);">没有匹配的赛道或赛车</div>`;

    bodyHtml = `
      ${emptyMineBanner}
      <div class="filters">
        <input class="search-input" id="gtSearch" placeholder="搜赛道名（如 偏僻小道）、地点（如 罗马）、或车名（如 杰皇 / 9x8 / 万达 / 肥龙）..." value="${esc(state.gtSearch)}" />
        ${state.gtSearch ? `<button class="btn" id="gtClearSearch">✕ 清除搜索</button>` : ""}
        <select class="select" id="gtLocSel">
          <option value="ALL">全部 ${gt.locations.length} 个地点 (${gt.total_tracks}图)</option>
          ${gt.locations.map(l => `<option value="${l}" ${state.gtLoc===l?"selected":""}>${l}</option>`).join("")}
        </select>
        <select class="select" id="gtOwnSel">
          <option value="ALL" ${state.gtOwn==="ALL"?"selected":""}>全部赛道 (${gt.total_tracks})</option>
          <option value="NO_OWNED" ${state.gtOwn==="NO_OWNED"?"selected":""}>⚠️ 实测表一辆都没有 (${zeroRealTracks})</option>
          <option value="HAS_OWNED" ${state.gtOwn==="HAS_OWNED"?"selected":""}>✅ 我车库有实测车 (${coveredRealTracks})</option>
          <option value="HAS_TOP5" ${state.gtOwn==="HAS_TOP5"?"selected":""}>👑 拥有全服 Top 5 车 (${top5HitTracks})</option>
        </select>
        <span style="font-size:12px;color:var(--text-sub);margin-left:auto;">命中 <b class="num">${filtered.length}</b> / ${gt.total_tracks} 张图</span>
      </div>
      <div class="pill-bar">
        <span style="font-size:12px;color:var(--text-sub);font-weight:700;margin-right:2px;">赛道特性：</span>
        <button class="pill ${state.gtType==="ALL"?"active":""}" data-gttype="ALL">全部 (${gt.total_tracks})</button>
        <button class="pill ${state.gtType==="speed"?"active":""}" data-gttype="speed">🚀 极速直道图 (${gt.type_counts?.speed || 0})</button>
        <button class="pill ${state.gtType==="accel"?"active":""}" data-gttype="accel">⚡ 加速弯道图 (${gt.type_counts?.accel || 0})</button>
        <button class="pill ${state.gtType==="hybrid"?"active":""}" data-gttype="hybrid">⚖️ 综合均衡图 (${gt.type_counts?.hybrid || 0})</button>
      </div>
      <div class="gt-grid">${cardsHtml}</div>
    `;
  }

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">🏟️ 国服擂台选车 · 83 图实测圈速（五区 + 四区 · 车库个性化 Top 5）</h2>
          <div class="card-desc">完整收录 <b>RacePick</b> 五区 & 四区 <b>${gt.total_cars || 71} 辆车</b>全部实测圈速（注：游戏内擂台分区以<b>车库前 5 车总评分</b>划分，此处五区/四区对应 RacePick 实测车表分类）。开启 <b>「🏠 按我车库推荐 Top 5」</b> 直接挑你手头最快的 5 辆。</div>
        </div>
        <a class="btn" href="${esc(gt.source_url || 'https://racepick.cn')}" target="_blank" rel="noopener" style="text-decoration:none;">🔗 去 RacePick 看跑法视频 / 5图智能配车 ↗</a>
      </div>

      <div class="kpi-grid" style="margin-bottom:14px;">
        <div class="kpi">
          <div class="kpi-label">当前分区 / 口径</div>
          <div class="kpi-val num" style="font-size:21px;">${zoneName} · ${modeName}</div>
          <div class="kpi-note">共覆盖 ${gt.total_tracks} 图 · 71 辆五区/四区实测强车</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">我车库有实测车覆盖率</div>
          <div class="kpi-val num" style="color:#4ade80">${Math.round(coveredRealTracks*100/gt.total_tracks)}% <span style="font-size:14px;color:var(--text-sub)">(${coveredRealTracks}/${gt.total_tracks})</span></div>
          <div class="kpi-note">在 ${zoneName} 全部实测车中命中至少 1 辆</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">拥有全服 Top 5 赛道</div>
          <div class="kpi-val num" style="color:#fbbf24">${top5HitTracks} <span style="font-size:14px;color:var(--text-sub)">/ ${gt.total_tracks}</span></div>
          <div class="kpi-note">手握该图 ${zoneName} 绝对前五梯队</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">实测表暂无拥有（需平替/补强）</div>
          <div class="kpi-val num" style="color:${zeroRealTracks>0?'#f87171':'#4ade80'}">${zeroRealTracks}</div>
          <div class="kpi-note">${zeroRealTracks>0 ? '开启「按我车库推荐」已自动提供平替车' : '全 83 张图你都有实测上榜车！'}</div>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div class="prio-tabs" style="margin-bottom:0;">
          <button class="prio-tab ${state.gtSub==="tracks"?"active":""}" data-gtsub="tracks">🗺️ 83 张赛道选车</button>
          <button class="prio-tab ${state.gtSub==="meta"?"active":""}" data-gtsub="meta">🔥 ${zoneName}通解神车总榜</button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${state.gtSub==="tracks" ? `
          <div class="view-switch">
            <button class="${pickMode==="mine"?"active":""}" data-gtpick="mine">🏠 按我车库推荐 Top 5</button>
            <button class="${pickMode==="global"?"active":""}" data-gtpick="global">🌐 全服最快 Top 5</button>
          </div>` : ""}
          <div class="view-switch">
            <button class="${zone==="d5"?"active":""}" data-gtzone="d5">🏆 五区</button>
            <button class="${zone==="d4"?"active":""}" data-gtzone="d4">🛡️ 四区(更亲民)</button>
          </div>
          <div class="view-switch">
            <button class="${mode==="ex"?"active":""}" data-gtmode="ex">🎯 高手实战</button>
            <button class="${mode==="th"?"active":""}" data-gtmode="th">⚡ 理论极限</button>
          </div>
        </div>
      </div>
    </div>
    ${bodyHtml}
  `;
}

// ---------------- VIEW 6: STRATEGY / PROGRESSION GUIDE ----------------
function renderStrategyView() {
  const cars = RAW_DATA.cars;
  const owned = cars.filter(c => getGarage(c).own);
  const unmaxTop = owned.filter(c => !isEffectivelyMaxed(c, getGarage(c)) && (c.mp_t === "T0" || c.mp_t === "T1" || c.s_t === "T0" || c.s_t === "T1"));
  window._currentExportRows = unmaxTop.length ? unmaxTop : cars;
  window._currentExportScope = unmaxTop.length ? "养成攻略 · 待升星 T0/T1 主力" : "养成攻略 · 全车库 353 辆";

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">💡 A9 国服强度党 · 资源规划与养成攻略</h2>
          <div class="card-desc">不花冤枉钱、不走弯路：按实战收益排序，把有限的活动币、通行证、蓝币与金币全部砸在刀刃上。</div>
        </div>
      </div>

      <div class="prio-chain">
        <span style="font-size:12px;font-weight:800;color:var(--text-sub);margin-right:4px;">强度党资源兑换铁律：</span>
        <span class="pc-step p1">🥇 1. 主力车金卡（史诗零件）</span>
        <span style="color:var(--text-muted)">▶</span>
        <span class="pc-step p2">🥈 2. T0/T1 主力图纸 & 钥匙</span>
        <span style="color:var(--text-muted)">▶</span>
        <span class="pc-step p3">🥉 3. 万能卡 & 蓝币（代币）</span>
        <span style="color:var(--text-muted)">▶</span>
        <span class="pc-step p4">✖ 车贴 / 弹效 / 轮毂（纯外观可跳过）</span>
      </div>

      <div class="strat-grid">
        <div class="strat-card hot">
          <div class="strat-hd">
            <div class="strat-title"><span class="strat-num">1</span> 死磕金卡：虽要 16 张，但最稀缺！</div>
            <span class="status-pill st-mid">最高优先级</span>
          </div>
          <div class="strat-body">
            <ul>
              <li>一辆高阶 S / R 车满金通常需要 <b>12～16 张金卡（史诗零件）</b>，很多玩家觉得门槛太高就干脆放弃先换别的——这反而是最大的坑。</li>
              <li><b>图纸、金币、蓝币以后都能慢慢刷或返场补，但金卡的获取途径极度稀缺</b>（基本只在特定活动商店、限时排名赛或极少数礼包出现），一旦错过常常半年凑不齐。</li>
              <li><b>实操建议</b>：活动商店/兑换池只要刷出 <b>T0 / T1 现役主力车或高频擂台神车的金卡</b>，一律优先搬空，哪怕这车目前还没满星也可以先囤着等毕业。</li>
            </ul>
          </div>
          <div class="strat-tip">💡 口诀：能用活动币换到主力金卡时，永远先把金卡拿满，再考虑其他奖励。</div>
        </div>

        <div class="strat-card warn">
          <div class="strat-hd">
            <div class="strat-title"><span class="strat-num">2</span> 强度党铁律：车贴、弹效全部可以不要</div>
            <span class="status-pill st-low">零属性加成</span>
          </div>
          <div class="strat-body">
            <ul>
              <li>如果你是冲段位、打擂台、追圈速的<b>强度党</b>，<b>车贴、氮气/弹效、轮毂、尾翼套件</b>等全部属于纯外观装饰，对极速/加速/操控/氮气<b>没有任何数值加成</b>。</li>
              <li>活动商店、通行证兑换或代币礼包里，外观往往标价不低；跳过这些装饰省下来的资源，足够多换好几张关键金卡或主力车图纸。</li>
            </ul>
          </div>
          <div class="strat-tip">🛑 避坑：除非你已经是全主力毕业的外观收集党，否则所有纯外观道具一律放最后甚至直接跳过。</div>
        </div>

        <div class="strat-card">
          <div class="strat-hd">
            <div class="strat-title"><span class="strat-num">3</span> 万能卡规划：靠通行证稳拿，绝不乱喂</div>
            <span class="status-pill st-ok">最稳性价比</span>
          </div>
          <div class="strat-body">
            <ul>
              <li>日常想稳定拿 <b>D / C / B / A / S 级万能卡</b>，性价比最高、最稳定的渠道就是<b>充赛季通行证</b>（加上部分活动零散赠送）。</li>
              <li>国服万能卡<b>只分车阶、不分星级</b>（且 <b>R 级没有万能卡</b>）。拿到手后直接点本站 <b>「🃏 万能卡分配」</b>，系统会从你已拥有未满星的同级车里自动排最优顺位。</li>
              <li>如果当前某等级未满星的全是 <b>T3 / T4 冷门车</b>，只要没到仓库上限，<b>宁可留卡等以后解锁 T0/T1 新车，也别手痒乱喂</b>。</li>
            </ul>
          </div>
          <div class="strat-tip">🃏 配合工具：每次通行证领完万能卡，切到「🃏 万能卡分配」看一眼再喂，零失误。</div>
        </div>

        <div class="strat-card">
          <div class="strat-hd">
            <div class="strat-title"><span class="strat-num">4</span> 蓝币（代币）& 金币：集中砸主力</div>
            <span class="status-pill st-ok">拒绝雨露均沾</span>
          </div>
          <div class="strat-body">
            <ul>
              <li><b>蓝币（代币）</b>：平时忍住手痒别抽普通单包或过渡车；集中囤着等 <b>版本 T0 人权车包 / 高频擂台神车 / 钥匙包</b>，一口气拉到能上场的高星。</li>
              <li><b>金币</b>：高阶车满改一辆动辄三四千万金币，千万不要每辆新车都升几级「雨露均沾」；优先集中升满<b>当前多人段位主力</b>和<b>擂台高频图主力</b>，其余凑数车只在赛事卡评分时按需微调。</li>
            </ul>
          </div>
          <div class="strat-tip">💰 原则：满改 1 辆 T0 人权车的实战体验，远胜过半吊子养 5 辆 T2/T3 车。</div>
        </div>
      </div>

      <div class="card-head" style="margin-top:4px;">
        <div>
          <h3 class="card-title">🚦 新手过渡 vs 老手补强 · 养车节奏参考</h3>
          <div class="card-desc">不同阶段目标完全不同，不必一上来就硬追传奇 R 车</div>
        </div>
      </div>

      <div class="stage-grid" style="margin-bottom:16px;">
        <div class="stage-box">
          <h3>🌱 新手 / 过渡期：先把「每级一辆能打的」凑齐</h3>
          <div class="strat-body">
            <ul>
              <li><b>周赛 & 每日赛事</b>：先保证 <b>D / C / B / A / S 每个级别至少有 1 辆 T0 或 T1 强车</b>，就能稳稳吃满每周基础奖励。</li>
              <li><b>多人排位</b>：优先把 <b>青铜 → 白金 / 翡翠</b> 前半程段位的主力养出来，保证每赛季稳定爬分；<b>传奇 / 宗师</b>的高门槛神车先暂置，等车库滚起来再追。</li>
              <li><b>擂台模式</b>：别盯着五区顶级 R 车焦虑，在 <b>「🏟️ 擂台选车」</b> 里切到 <b>🛡️ 四区</b> + <b>🏠 按我车库推荐 Top 5</b>，直接用你手头最快的车按「极速图 / 加速弯道图」对症下药即可。</li>
            </ul>
          </div>
        </div>

        <div class="stage-box">
          <h3>🔥 老手 / 进阶期：补短板段位 + 死磕金卡与擂台</h3>
          <div class="strat-body">
            <ul>
              <li><b>补齐段位缺口</b>：在 <b>「🎯 养车优先级」</b> 里扫一眼 9 大段位战力体检，优先补齐还显示「缺 T0/T1 主力」或「建议补星」的段位。</li>
              <li><b>高星钥匙车盯防</b>：已经攒到 3★～6★ 只缺钥匙的强车，重点盯紧返场活动直接提车毕业。</li>
              <li><b>擂台提分</b>：在 <b>「🏟️ 擂台选车」</b> 里筛出「实测表暂无拥有」的短板图，优先补强同时覆盖 <b>极速长图</b> 与 <b>短程加速图</b> 的核心通解神车，并死磕它们的金卡。</li>
            </ul>
          </div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding-top:6px;border-top:1px solid var(--border);">
        <span style="font-size:12px;font-weight:700;color:var(--text-sub);margin-right:4px;">⚡ 结合你当前车库（已拥有 ${owned.length} 辆）直接去操作：</span>
        <button class="btn btn-primary" data-jump-tab="planner">🎯 看待升星 T0/T1 主力 (${unmaxTop.length}辆) →</button>
        <button class="btn" data-jump-tab="wildcard">🃏 去规划万能卡喂谁 →</button>
        <button class="btn" data-jump-tab="gauntlet">🏟️ 看我的擂台选车推荐 →</button>
        <button class="btn" data-jump-tab="audit">📋 核对/更新车库星级 →</button>
      </div>
    </div>
  `;
}

// ---------------- RENDER & EVENTS ----------------
function render() {
  document.querySelectorAll("#mainNav .nav-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === state.tab);
  });
  const ovCount = Object.keys(overrides).length;
  const undoBtn = document.getElementById("btnUndoImport");
  if (undoBtn) {
    undoBtn.style.display = lastImportUndo ? "inline-flex" : "none";
    if (lastImportUndo) {
      const extra = lastImportUndo.editedAfter > 0 ? `(含后续${lastImportUndo.editedAfter}处修改)` : "";
      undoBtn.textContent = `↩️ 撤销${lastImportUndo.label}${extra}`;
    }
  }
  const resetBtn = document.getElementById("btnResetAll");
  if (resetBtn) {
    resetBtn.style.display = ovCount > 0 ? "inline-flex" : "none";
    resetBtn.textContent = IS_SHARE ? `🗑️ 清空车库(${ovCount})` : `🔄 恢复扫描值(${ovCount})`;
  }
  const qBtn = document.getElementById("btnQuickEdit");
  if (qBtn) {
    qBtn.classList.toggle("active-toggle", state.quickEdit);
    qBtn.textContent = state.quickEdit ? "⚡ 快捷改星: 开" : "⚡ 快捷改星: 关";
  }
  document.getElementById("metaSub").textContent = IS_SHARE
    ? `全车库 ${RAW_DATA.cars.length} 辆 · 9 段位 + 6 等级 · 榜单 ${RAW_DATA.updated_tiers || "-"}${ovCount > 0 ? ` · 已记录 ${ovCount} 辆` : ""}`
    : `全车库 ${RAW_DATA.cars.length} 辆 · 9 段位 + 6 等级 · 车库快照 ${RAW_DATA.updated_garage || "-"}${ovCount > 0 ? ` · 已实时修改 ${ovCount} 辆` : ""}`;
  const app = document.getElementById("app");
  const storageBanner = storageWriteFailed
    ? `<div class="wc-banner-warn" style="border-color:rgba(239,68,68,0.55);background:rgba(239,68,68,0.12);color:#f87171;">⚠️ 检测到浏览器本地存储（localStorage）写入失败！你刚才的修改仅在当前页面内存中保留，刷新页面后会丢失。请立即点击右上角 <b>「💾 备份」</b> 导出 JSON 防止数据丢失。</div>`
    : "";
  const banner = storageBanner + renderWelcomeBanner();
  if (state.tab === "planner") app.innerHTML = banner + renderPlanner();
  else if (state.tab === "wildcard") app.innerHTML = banner + renderWildcardView();
  else if (state.tab === "guide") app.innerHTML = banner + renderStrategyView();
  else if (state.tab === "mp") app.innerHTML = banner + renderMpView();
  else if (state.tab === "gauntlet") app.innerHTML = banner + renderGauntletView();
  else if (state.tab === "audit") app.innerHTML = banner + renderAuditView();
  else app.innerHTML = banner + renderClassView();
  const csvBtn = document.getElementById("btnExportCsv");
  if (csvBtn) {
    const sc = window._currentExportScope || "当前列表";
    const cnt = (window._currentExportRows || RAW_DATA.cars).length;
    csvBtn.title = `导出当前范围【${sc}】共 ${cnt} 辆车为 Excel 可打开的 CSV`;
  }
  savePreferences();
  bindDynamicEvents();
}

function quickSetGarage(carId, val) {
  const car = RAW_DATA.cars.find(c => c.id === carId);
  if (!car) return;
  const prev = getGarage(car);
  const g = { ...prev };
  const maxS = getMaxStars(car);
  if (val === "0") {
    g.own = false; g.st = 0; g.max = false; g.gold = false; g.nbp = null; g.nst = null;
  } else if (val === "max") {
    g.own = true; g.st = maxS; g.max = true; g.nbp = null; g.nst = null;
  } else {
    const s = Math.max(1, Math.min(maxS, Number(val)));
    g.own = true; g.st = s; g.max = (s >= maxS); g.gold = false;
    if (g.max) {
      g.nbp = null; g.nst = null;
    } else if (prev.st !== s || !prev.own) {
      g.nbp = null;
      g.nst = s < maxS ? s + 1 : null;
    }
  }
  overrides[carId] = g;
  recordPostImportEdit(carId);
  saveOverrides();
  const scrollY = window.scrollY;
  render();
  window.scrollTo(0, scrollY);
  notifySaveResult(`已实时更新 ${car.zh || car.en} → ${val === "0" ? "未拥有" : (val === "max" ? maxS + "★ 满星" : g.st + "★")}（全站榜单/万能卡已同步）`);
}

function bindSearchInput(id, stateKey) {
  const el = document.getElementById(id);
  if (!el) return;
  let composing = false;
  const apply = () => {
    const pos = el.selectionStart != null ? el.selectionStart : el.value.length;
    state[stateKey] = el.value;
    render();
    const next = document.getElementById(id);
    if (next) {
      next.focus();
      const p = Math.min(pos, next.value.length);
      try { next.setSelectionRange(p, p); } catch {}
    }
  };
  el.addEventListener("compositionstart", () => { composing = true; });
  el.addEventListener("compositionend", () => { composing = false; apply(); });
  el.addEventListener("input", e => {
    if (composing || e.isComposing) return;
    apply();
  });
}

function bindDynamicEvents() {
  const wbS = document.getElementById("wbIosScan");
  if (wbS) wbS.onclick = () => openIosScanModal();
  const wbQ = document.getElementById("wbQuick");
  if (wbQ) wbQ.onclick = () => { state.quickEdit = true; render(); showToast("已开启快捷改星：直接点行内星级按钮即可录入！"); };
  const wbI = document.getElementById("wbImport");
  if (wbI) wbI.onclick = () => document.getElementById("fileImport").click();
  const wbM = document.getElementById("wbMore");
  if (wbM) wbM.onclick = () => document.getElementById("guideModal").classList.add("open");
  const wbD = document.getElementById("wbDismiss");
  if (wbD) wbD.onclick = () => { guideDismissed = true; try { localStorage.setItem(GUIDE_DISMISS_KEY, "1"); } catch {} render(); };

  document.querySelectorAll("[data-edit]").forEach(el => {
    el.addEventListener("click", () => openEditModal(el.dataset.edit));
  });
  document.querySelectorAll("[data-qset]").forEach(el => {
    el.addEventListener("click", e => {
      e.stopPropagation();
      const [cid, val] = el.dataset.qset.split("|");
      quickSetGarage(cid, val);
    });
  });
  document.querySelectorAll("[data-jump-mp]").forEach(el => {
    el.addEventListener("click", () => {
      state.tab = "mp"; state.mpLeague = el.dataset.jumpMp; render(); window.scrollTo({top:0,behavior:"smooth"});
    });
  });
  document.querySelectorAll("[data-jump-cls]").forEach(el => {
    el.addEventListener("click", () => {
      state.tab = "cls"; state.clsActive = el.dataset.jumpCls; state.clsLeague = "ALL"; render(); window.scrollTo({top:0,behavior:"smooth"});
    });
  });
  document.querySelectorAll("[data-psub]").forEach(el => {
    el.addEventListener("click", () => { state.plannerSub = el.dataset.psub; render(); });
  });
  document.querySelectorAll("[data-pscope]").forEach(el => {
    el.addEventListener("click", () => { state.plannerScope = el.dataset.pscope; render(); });
  });
  const ps = document.getElementById("plannerScopeSel");
  if (ps) ps.addEventListener("change", e => { state.plannerScope = e.target.value; render(); });

  // Wildcard controls
  document.querySelectorAll("[data-wccls]").forEach(el => {
    el.addEventListener("click", () => { state.wcClass = el.dataset.wccls; state.wcStar = "ALL"; render(); });
  });
  document.querySelectorAll("[data-wcstar]").forEach(el => {
    el.addEventListener("click", () => { state.wcStar = el.dataset.wcstar; render(); });
  });
  const wcK = document.getElementById("wcKeyWaitChk");
  if (wcK) wcK.addEventListener("change", e => { state.wcIncludeKeyWait = e.target.checked; render(); });

  // MP controls
  document.querySelectorAll("[data-mplg]").forEach(el => {
    el.addEventListener("click", () => { state.mpLeague = el.dataset.mplg; render(); });
  });
  document.querySelectorAll("[data-mpview]").forEach(el => {
    el.addEventListener("click", () => { state.mpView = el.dataset.mpview; render(); });
  });
  bindSearchInput("mpSearch", "mpSearch");
  const mpC = document.getElementById("mpClassSel");
  if (mpC) mpC.addEventListener("change", e => { state.mpClass = e.target.value; render(); });
  const mpT = document.getElementById("mpTierSel");
  if (mpT) mpT.addEventListener("change", e => { state.mpTier = e.target.value; render(); });
  const mpO = document.getElementById("mpOwnSel");
  if (mpO) mpO.addEventListener("change", e => { state.mpOwn = e.target.value; render(); });
  const mpSo = document.getElementById("mpSortSel");
  if (mpSo) mpSo.addEventListener("change", e => { state.mpSort = e.target.value; render(); });

  // Class controls
  document.querySelectorAll("[data-clsbtn]").forEach(el => {
    el.addEventListener("click", () => { state.clsActive = el.dataset.clsbtn; state.clsLeague = "ALL"; render(); });
  });
  document.querySelectorAll("[data-clsview]").forEach(el => {
    el.addEventListener("click", () => { state.clsView = el.dataset.clsview; render(); });
  });
  bindSearchInput("clsSearch", "clsSearch");
  const cL = document.getElementById("clsLgSel");
  if (cL) cL.addEventListener("change", e => { state.clsLeague = e.target.value; render(); });
  const cT = document.getElementById("clsTierSel");
  if (cT) cT.addEventListener("change", e => { state.clsTier = e.target.value; render(); });
  const cO = document.getElementById("clsOwnSel");
  if (cO) cO.addEventListener("change", e => { state.clsOwn = e.target.value; render(); });
  const cSo = document.getElementById("clsSortSel");
  if (cSo) cSo.addEventListener("change", e => { state.clsSort = e.target.value; render(); });

  // Strategy quick jumps
  document.querySelectorAll("[data-jump-tab]").forEach(el => {
    el.addEventListener("click", () => {
      state.tab = el.dataset.jumpTab;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  // Gauntlet controls
  document.querySelectorAll("[data-gtzone]").forEach(el => {
    el.addEventListener("click", () => { state.gtZone = el.dataset.gtzone; state.gtExpanded = {}; render(); });
  });
  document.querySelectorAll("[data-gtpick]").forEach(el => {
    el.addEventListener("click", () => { state.gtPick = el.dataset.gtpick; state.gtExpanded = {}; render(); });
  });
  document.querySelectorAll("[data-gttype]").forEach(el => {
    el.addEventListener("click", () => { state.gtType = el.dataset.gttype; render(); });
  });
  document.querySelectorAll("[data-gtmode]").forEach(el => {
    el.addEventListener("click", () => { state.gtMode = el.dataset.gtmode; render(); });
  });
  document.querySelectorAll("[data-gtsub]").forEach(el => {
    el.addEventListener("click", () => { state.gtSub = el.dataset.gtsub; render(); });
  });
  document.querySelectorAll("[data-gtexpand]").forEach(el => {
    el.addEventListener("click", () => {
      const k = el.dataset.gtexpand;
      state.gtExpanded[k] = !state.gtExpanded[k];
      const y = window.scrollY;
      render();
      window.scrollTo(0, y);
    });
  });
  document.querySelectorAll("[data-gtcar]").forEach(el => {
    el.addEventListener("click", () => {
      state.gtSub = "tracks";
      state.gtPick = "global";
      state.gtLoc = "ALL";
      state.gtType = "ALL";
      state.gtOwn = "ALL";
      state.gtSearch = el.dataset.gtcar;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
  bindSearchInput("gtSearch", "gtSearch");
  const gtClr = document.getElementById("gtClearSearch");
  if (gtClr) gtClr.addEventListener("click", () => { state.gtSearch = ""; render(); });
  const gtL = document.getElementById("gtLocSel");
  if (gtL) gtL.addEventListener("change", e => { state.gtLoc = e.target.value; render(); });
  const gtO = document.getElementById("gtOwnSel");
  if (gtO) gtO.addEventListener("change", e => { state.gtOwn = e.target.value; render(); });

  // Audit controls
  document.querySelectorAll("[data-audf]").forEach(el => {
    el.addEventListener("click", () => { state.auditFilter = el.dataset.audf; render(); });
  });
  document.querySelectorAll("[data-audcls]").forEach(el => {
    el.addEventListener("click", () => { state.auditClass = el.dataset.audcls; render(); });
  });
  bindSearchInput("audSearch", "auditSearch");
  const btnAll = document.getElementById("btnMarkAllOwned");
  if (btnAll) btnAll.addEventListener("click", () => {
    openConfirmModal(
      "老玩家反选：一键全标已拥有",
      "将全部 353 辆车先设为「已拥有(满星)」，之后你只需在「全部车辆」里把少数没有的车点成「未拥有」或改星级即可。确认吗？",
      () => {
        for (const c of RAW_DATA.cars) {
          const g = getGarage(c);
          const maxS = getMaxStars(c);
          overrides[c.id] = { ...g, own: true, st: maxS, max: true, nbp: null, nst: null };
        }
        recordPostImportEdit("__all__");
        saveOverrides();
        state.auditFilter = "ALL";
        render();
        notifySaveResult("已全部设为已拥有满星！现在把少数没解锁的改一下就行");
      }
    );
  });
}

// ---------------- EDIT MODAL ----------------
let modalDraft = {};
function openEditModal(carId) {
  const car = RAW_DATA.cars.find(c => c.id === carId);
  if (!car) return;
  state.editingId = carId;
  const g = getGarage(car);
  modalDraft = { ...g };

  document.getElementById("mThumb").src = car.img;
  document.getElementById("mTitle").textContent = `[${car.cls}] ${car.en}`;
  document.getElementById("mSub").textContent = `${car.zh ? car.zh + " · " : ""}${car.lg}段位 ${car.mp_t}(${car.mp_s.toFixed(2)}分) · 满改 ${car.rank}`;

  const maxS = expectedMaxStars(car, g);
  const starBox = document.getElementById("mStarPicker");
  starBox.innerHTML = Array.from({ length: maxS + 1 }, (_, n) => n).map(n =>
    `<button class="sp-btn ${modalDraft.st===n?"active":""}" data-sp="${n}">${n===0?"0★":n+"★"}${n===maxS?"(满)":""}</button>`
  ).join("");
  starBox.querySelectorAll("[data-sp]").forEach(b => {
    b.addEventListener("click", () => {
      modalDraft.st = Number(b.dataset.sp);
      if (modalDraft.st > 0 && !modalDraft.own && !modalDraft.key) modalDraft.own = true;
      // 选到该车满星上限时自动勾选「已满星」，降星时自动取消「已满星」
      const reachedMax = modalDraft.own && modalDraft.st >= maxS;
      modalDraft.max = reachedMax;
      document.getElementById("mMaxed").checked = reachedMax;
      if (!reachedMax) {
        modalDraft.gold = false;
        document.getElementById("mGold").checked = false;
      }
      syncModalUI();
    });
  });

  document.querySelectorAll("#mOwnPicker [data-own]").forEach(b => {
    b.onclick = () => {
      const v = b.dataset.own;
      if (v === "owned") {
        modalDraft.own = true;
        if (modalDraft.st === 0) modalDraft.st = 1;
      } else if (v === "keywait") {
        modalDraft.own = false;
        modalDraft.key = true;
        modalDraft.gold = false;
        if (modalDraft.st === 0) modalDraft.st = 1;
      } else {
        modalDraft.own = false;
        modalDraft.st = 0;
        modalDraft.max = false;
        modalDraft.gold = false;
      }
      syncModalUI();
    };
  });

  document.getElementById("mMaxed").onchange = e => {
    modalDraft.max = e.target.checked;
    if (modalDraft.max) {
      modalDraft.st = maxS;
      if (!modalDraft.own && !modalDraft.key) modalDraft.own = true;
    } else {
      modalDraft.gold = false;
      if (modalDraft.st >= maxS) modalDraft.st = Math.max(1, maxS - 1);
    }
    syncModalUI();
  };
  document.getElementById("mGold").onchange = e => {
    modalDraft.gold = e.target.checked;
    if (modalDraft.gold) {
      modalDraft.own = true;
      modalDraft.max = true;
      modalDraft.st = maxS;
    }
    syncModalUI();
  };
  document.getElementById("mKey").onchange = e => { modalDraft.key = e.target.checked; };
  document.getElementById("mWish").onchange = e => { modalDraft.wish = e.target.checked; };

  document.getElementById("mNote").value = modalDraft.note || "";

  syncModalUI();
  document.getElementById("editModal").classList.add("open");
}

function syncModalUI() {
  const mode = modalDraft.own ? "owned" : (modalDraft.st > 0 ? "keywait" : "none");
  document.querySelectorAll("#mOwnPicker [data-own]").forEach(b => b.classList.toggle("active", b.dataset.own === mode));
  document.querySelectorAll("#mStarPicker [data-sp]").forEach(b => b.classList.toggle("active", Number(b.dataset.sp) === modalDraft.st));
  document.getElementById("mMaxed").checked = !!modalDraft.max;
  document.getElementById("mGold").checked = !!modalDraft.gold;
  document.getElementById("mKey").checked = !!modalDraft.key;
  document.getElementById("mWish").checked = !!modalDraft.wish;
}

function closeEditModal() {
  document.getElementById("editModal").classList.remove("open");
  state.editingId = null;
}

document.getElementById("mClose").addEventListener("click", closeEditModal);
document.getElementById("editModal").addEventListener("click", e => { if (e.target.id === "editModal") closeEditModal(); });
document.getElementById("mSave").addEventListener("click", () => {
  if (!state.editingId) return;
  const car = RAW_DATA.cars.find(c => c.id === state.editingId);
  if (!car) return;
  const prev = getGarage(car);
  const maxS = getMaxStars(car);
  modalDraft.max = document.getElementById("mMaxed").checked;
  modalDraft.gold = document.getElementById("mGold").checked;
  if (modalDraft.gold) {
    modalDraft.own = true;
    modalDraft.max = true;
    modalDraft.st = maxS;
  } else if (!modalDraft.own) {
    modalDraft.gold = false;
    if (modalDraft.st === 0) modalDraft.max = false;
    else modalDraft.max = modalDraft.st >= maxS;
  } else {
    modalDraft.st = Math.max(1, Math.min(maxS, Number(modalDraft.st || 1)));
    modalDraft.max = modalDraft.st >= maxS;
  }
  // 升降星或满星/未拥有变化时自动清理过期的下一星所需图纸
  if (!modalDraft.own || modalDraft.max || modalDraft.st >= maxS) {
    modalDraft.nbp = null;
    modalDraft.nst = null;
  } else if (prev.st !== modalDraft.st || prev.own !== modalDraft.own) {
    modalDraft.nbp = null;
    modalDraft.nst = modalDraft.st < maxS ? modalDraft.st + 1 : null;
  }
  modalDraft.key = document.getElementById("mKey").checked;
  modalDraft.wish = document.getElementById("mWish").checked;
  modalDraft.note = document.getElementById("mNote").value.trim();
  const editedId = state.editingId;
  overrides[editedId] = modalDraft;
  recordPostImportEdit(editedId);
  saveOverrides();
  closeEditModal();
  render();
  notifySaveResult("已保存车辆进度（自动持久化到本机浏览器）");
});
document.getElementById("mResetOne").addEventListener("click", () => {
  if (!state.editingId) return;
  const editedId = state.editingId;
  delete overrides[editedId];
  recordPostImportEdit(editedId);
  saveOverrides();
  closeEditModal();
  render();
  notifySaveResult("已恢复为初始快照值");
});

// ---------------- TOP ACTIONS ----------------
document.querySelectorAll("#mainNav .nav-tab").forEach(btn => {
  btn.addEventListener("click", () => { state.tab = btn.dataset.tab; render(); });
});

document.getElementById("btnGuide").addEventListener("click", () => {
  document.getElementById("guideModal").classList.add("open");
});
document.getElementById("gClose").addEventListener("click", () => {
  document.getElementById("guideModal").classList.remove("open");
});
document.getElementById("guideModal").addEventListener("click", e => {
  if (e.target.id === "guideModal") document.getElementById("guideModal").classList.remove("open");
});
document.getElementById("gOpenImport").addEventListener("click", () => {
  document.getElementById("guideModal").classList.remove("open");
  document.getElementById("fileImport").click();
});
const _gIos = document.getElementById("gOpenIosScan");
if (_gIos) _gIos.addEventListener("click", () => {
  document.getElementById("guideModal").classList.remove("open");
  openIosScanModal();
});
document.getElementById("gEnableQuick").addEventListener("click", () => {
  document.getElementById("guideModal").classList.remove("open");
  state.quickEdit = true;
  render();
  showToast("已开启快捷改星：直接点行内 1★~6★/满星 按钮即可录入！");
});

document.getElementById("btnQuickEdit").addEventListener("click", () => {
  state.quickEdit = !state.quickEdit;
  render();
  showToast(state.quickEdit ? "已开启快捷改星：直接点行内 1★~6★/满星 即可实时更新全站！" : "已关闭快捷改星模式");
});

let _confirmAction = null;
function openConfirmModal(title, body, onOk) {
  document.getElementById("cmTitle").textContent = title;
  document.getElementById("cmBody").textContent = body;
  _confirmAction = onOk;
  document.getElementById("confirmModal").classList.add("open");
}
function closeConfirmModal() {
  document.getElementById("confirmModal").classList.remove("open");
  _confirmAction = null;
}
document.getElementById("cmClose").addEventListener("click", closeConfirmModal);
document.getElementById("cmCancel").addEventListener("click", closeConfirmModal);
document.getElementById("confirmModal").addEventListener("click", e => { if (e.target.id === "confirmModal") closeConfirmModal(); });
document.getElementById("cmOk").addEventListener("click", () => {
  const fn = _confirmAction;
  closeConfirmModal();
  if (fn) fn();
});

document.getElementById("btnResetAll").addEventListener("click", () => {
  openConfirmModal(
    IS_SHARE ? "清空本地车库记录" : "恢复初始车库快照",
    IS_SHARE
      ? "确定清空你在本机浏览器录入的全部车库进度，恢复为从零开始吗？"
      : "确定清空你在网页里手动改过的进度，恢复为最新一次保存的 301 辆车库快照吗？",
    () => {
      const prev = cloneOverrides(overrides);
      const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
      overrides = {};
      setUndoState(prev, prevOwned, "重置");
      saveOverrides();
      render();
      notifySaveResult(IS_SHARE ? "已清空车库记录（可点顶部撤销）" : "已恢复为最新车库快照（可点顶部撤销）");
    }
  );
});

document.getElementById("btnTheme").addEventListener("click", () => {
  const nxt = state.theme === "dark" ? "light" : "dark";
  applyTheme(nxt);
  savePreferences();
});

document.getElementById("btnExportCsv").addEventListener("click", () => {
  const rows = window._currentExportRows || RAW_DATA.cars;
  const scope = window._currentExportScope || "当前列表";
  const header = ["车阶","同级排名","英文名","中文别名","品牌","满改评分","多人段位","段内排名","段内档位","多人均分","票数","S车专项档位","S车专项均分","是否拥有","当前星级","最大星级","已满星","已金车","钥匙车","养车建议","备注"];
  const lines = [header.join(",")];
  for (const c of rows) {
    const g = getGarage(c);
    const adv = getAdvice(c, g);
    const maxed = isEffectivelyMaxed(c, g);
    const vals = [
      c.cls, c.cls_rk, c.en, c.zh, c.brand, c.rank,
      c.lg, c.lg_rk, c.mp_t, c.mp_s.toFixed(2), c.mp_v || "",
      c.s_t || "", c.s_s !== null ? c.s_s.toFixed(2) : "",
      g.own ? "已拥有" : (g.st > 0 ? "未拥有(有星)" : "未拥有"),
      g.st, getMaxStars(c), maxed ? "是" : "否", g.gold ? "是" : "否", g.key ? "是" : "否", adv.txt, g.note || ""
    ].map(v => `"${String(v).replace(/"/g, '""')}"`);
    lines.push(vals.join(","));
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `A9_强度排行_${state.tab}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  showToast(`✅ 已导出【${scope}】共 ${rows.length} 辆车到 CSV（仅含当前筛选范围）`, 3400);
});

document.getElementById("btnBackup").addEventListener("click", () => {
  const fullGarage = {};
  for (const c of RAW_DATA.cars) fullGarage[c.id] = getGarage(c);
  const payload = {
    app: BACKUP_APP_ID,
    schema_version: BACKUP_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    car_count: RAW_DATA.cars.length,
    overrides,
    fullGarage,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `A9_我的车库备份_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  showToast("已导出车库 JSON 备份（v2 完整快照）");
});

let lastImportUndo = null;
let pendingImportState = null; // { kind: "backup"|"external", obj, check, plan }
let startupMigrationReport = null;

function cloneOverrides(src) {
  return JSON.parse(JSON.stringify(src || {}));
}

function sanitizeStoredRecord(car, raw) {
  const maxS = getMaxStars(car);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const parseLooseBool = (v, fb) => {
    const p = parseStrictBool(v, "b");
    return p.present && !p.error ? p.value : fb;
  };
  let stNum = Number(raw.st ?? raw.stars ?? 0);
  if (!Number.isFinite(stNum)) stNum = 0;
  let st = Math.max(0, Math.min(maxS, Math.round(stNum)));
  let gold = parseLooseBool(raw.gold, false);
  let own = parseLooseBool(raw.own, st > 0);
  if (gold) { own = true; st = maxS; }
  if (own && st === 0) { own = false; gold = false; }
  if (!own) gold = false;
  const max = own ? (gold || st >= maxS) : (st >= maxS && st > 0);
  const key = parseLooseBool(raw.key, Boolean(car.g.key));
  const wish = parseLooseBool(raw.wish, false);
  const nbpP = parseStrictInt(raw.nbp, "nbp", 0, 500);
  const nstP = parseStrictInt(raw.nst, "nst", 1, maxS);
  let nbp = null;
  let nst = null;
  if (own && !max && st > 0 && st < maxS) {
    nbp = nbpP.present && !nbpP.error ? nbpP.value : null;
    nst = nstP.present && !nstP.error ? nstP.value : (st + 1);
  }
  return {
    own,
    rec: Boolean(raw.rec ?? car.g.rec ?? false),
    st,
    max,
    gold,
    key,
    kunv: Boolean(raw.kunv ?? car.g.kunv ?? false),
    nbp,
    nst,
    wish,
    note: raw.note !== undefined && raw.note !== null ? String(raw.note).slice(0, 120) : "",
  };
}

function sanitizeOverridesMap(mapObj) {
  const carById = new Map(RAW_DATA.cars.map(c => [c.id, c]));
  const cleaned = {};
  let fixedCount = 0;
  let droppedCount = 0;
  if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj)) {
    return { cleaned: {}, fixedCount: 0, droppedCount: mapObj ? 1 : 0, changed: !!mapObj };
  }
  for (const [cid, rawRec] of Object.entries(mapObj)) {
    const car = carById.get(cid);
    if (!car) {
      droppedCount++;
      continue;
    }
    const san = sanitizeStoredRecord(car, rawRec);
    if (!san) {
      droppedCount++;
      continue;
    }
    const exactSame =
      typeof rawRec.own === "boolean" && rawRec.own === san.own &&
      typeof rawRec.st === "number" && Number.isInteger(rawRec.st) && rawRec.st === san.st &&
      typeof rawRec.max === "boolean" && rawRec.max === san.max &&
      typeof rawRec.gold === "boolean" && rawRec.gold === san.gold &&
      typeof rawRec.key === "boolean" && rawRec.key === san.key &&
      (rawRec.nbp ?? null) === san.nbp &&
      (rawRec.nst ?? null) === san.nst &&
      typeof rawRec.wish === "boolean" && rawRec.wish === san.wish &&
      String(rawRec.note ?? "") === san.note;
    if (!exactSame) fixedCount++;
    if (!garageRecordEqual(san, car.g)) {
      cleaned[cid] = san;
    } else if (exactSame) {
      // 冗余但值相同，精简掉不计异常修复
    }
  }
  return { cleaned, fixedCount, droppedCount, changed: fixedCount > 0 || droppedCount > 0 };
}

function migrateStoredOverrides() {
  const res = sanitizeOverridesMap(overrides);
  overrides = res.cleaned;
  startupMigrationReport = res;
  if (res.changed) {
    saveOverrides();
  }
  return res;
}

function loadUndoState() {
  try {
    const raw = JSON.parse(localStorage.getItem(UNDO_STORAGE_KEY) || "null");
    if (raw && typeof raw === "object" && raw.prevOverrides && typeof raw.prevOverrides === "object") {
      const san = sanitizeOverridesMap(raw.prevOverrides);
      lastImportUndo = {
        label: String(raw.label || "导入"),
        savedAt: String(raw.savedAt || ""),
        prevOverrides: san.cleaned,
        prevOwned: Number(raw.prevOwned || 0),
        editedAfter: Number(raw.editedAfter || 0),
        editedIds: Array.isArray(raw.editedIds) ? raw.editedIds : [],
      };
      if (san.changed) persistUndoState();
    }
  } catch {}
}

function persistUndoState() {
  try {
    if (!lastImportUndo) localStorage.removeItem(UNDO_STORAGE_KEY);
    else localStorage.setItem(UNDO_STORAGE_KEY, JSON.stringify(lastImportUndo));
    return true;
  } catch {
    return false;
  }
}

function setUndoState(prevOverrides, prevOwned, label) {
  lastImportUndo = {
    label,
    savedAt: new Date().toISOString(),
    prevOverrides: cloneOverrides(prevOverrides),
    prevOwned,
    editedAfter: 0,
    editedIds: [],
  };
  persistUndoState();
}

function recordPostImportEdit(carId) {
  if (!lastImportUndo) return;
  if (!lastImportUndo.editedIds.includes(carId)) {
    lastImportUndo.editedIds.push(carId);
  }
  lastImportUndo.editedAfter = lastImportUndo.editedIds.length;
  persistUndoState();
}

