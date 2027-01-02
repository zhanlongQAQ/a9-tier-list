// [Layer: Core Store] Garage state, preferences, theme, star rules, and localStorage persistence
const RAW_DATA = __DATA_JSON__;
const IS_SHARE = !!RAW_DATA.share_mode;
const STORAGE_KEY = IS_SHARE ? "a9_tier_garage_share_v1" : "a9_tier_garage_overrides_v1";
const UNDO_STORAGE_KEY = STORAGE_KEY + "_undo_v1";
const PREF_STORAGE_KEY = STORAGE_KEY + "_prefs_v1";
const BACKUP_APP_ID = "a9-tier-dashboard";
const BACKUP_SCHEMA_VERSION = 2;
const TIER_INFO = {
  T0: { label: "夯", sub: "人权神车", color: "var(--t0)", bg: "var(--t0-bg)" },
  T1: { label: "顶级", sub: "强力主力", color: "var(--t1)", bg: "var(--t1-bg)" },
  T2: { label: "人上人", sub: "优质之选", color: "var(--t2)", bg: "var(--t2-bg)" },
  T3: { label: "NPC", sub: "凑数路人", color: "var(--t3)", bg: "var(--t3-bg)" },
  T4: { label: "拉完了", sub: "版本答辩", color: "var(--t4)", bg: "var(--t4-bg)" },
};

// State
let overrides = {};
let storageWriteFailed = false;
try { overrides = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch {}

const PREF_KEYS = [
  "tab", "quickEdit", "plannerSub", "plannerScope", "wcClass", "wcIncludeKeyWait",
  "mpLeague", "mpView", "mpClass", "mpTier", "mpOwn", "mpSort",
  "clsActive", "clsView", "clsSort", "clsLeague", "clsTier", "clsOwn",
  "auditFilter", "auditClass", "gtSub", "gtZone", "gtMode", "gtPick", "gtType", "gtLoc", "gtOwn"
];

const state = {
  theme: "dark",
  tab: IS_SHARE ? "mp" : "planner",  // 分享版默认先看多人段位榜，个人版默认先看养车优先级
  quickEdit: false,        // 行内一键快捷改星模式
  plannerSub: "upgrade",   // upgrade | keywait | missing | wishlist
  plannerScope: "ALL",     // ALL | league name | class name
  wcClass: "C",            // D | C | B | A | S
  wcStar: "ALL",
  wcIncludeKeyWait: false,
  mpLeague: "钻石",         // ALL | league name
  mpView: "table",         // table | wall
  mpClass: "ALL",
  mpTier: "ALL",
  mpOwn: "ALL",
  mpSearch: "",
  mpSort: "score",         // score | rank | stars | cls
  clsActive: "A",          // R | S | A | B | C | D
  clsView: "table",        // table | wall
  clsSort: "power",        // power | mp_score | rank | stars
  clsLeague: "ALL",
  clsTier: "ALL",
  clsOwn: "ALL",
  clsSearch: "",
  auditFilter: "UNOWNED",  // UNOWNED | OWNED_UNMAX | MAXED | ALL
  auditClass: "ALL",       // ALL | R | S | A | B | C | D
  auditSearch: "",
  gtSub: "tracks",         // tracks | meta
  gtZone: "d5",            // d5 (五区) | d4 (四区)
  gtMode: "ex",            // ex (高手实战) | th (理论极限)
  gtPick: IS_SHARE ? "global" : "mine", // mine (按我车库推荐 Top 5) | global (全服最快 Top 5)
  gtType: "ALL",           // ALL | speed | accel | hybrid
  gtLoc: "ALL",            // ALL | location name
  gtOwn: "ALL",            // ALL | HAS_OWNED | NO_OWNED | HAS_TOP5
  gtSearch: "",
  gtExpanded: {},
  editingId: null,
};

function loadPreferences() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_STORAGE_KEY) || "null");
    if (!raw || typeof raw !== "object") return;
    if (raw.theme === "light" || raw.theme === "dark") state.theme = raw.theme;
    for (const k of PREF_KEYS) {
      if (raw[k] !== undefined && raw[k] !== null) state[k] = raw[k];
    }
  } catch {}
}

function savePreferences() {
  const out = { theme: state.theme };
  for (const k of PREF_KEYS) out[k] = state[k];
  try { localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(out)); return true; } catch { return false; }
}

function applyTheme(t) {
  state.theme = t === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", state.theme);
  const btn = document.getElementById("btnTheme");
  if (btn) btn.textContent = state.theme === "dark" ? "🌙" : "☀️";
}

function getGarage(car) {
  const ov = overrides[car.id];
  return ov ? { ...car.g, ...ov } : car.g;
}

function saveOverrides() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
    storageWriteFailed = false;
    return true;
  } catch {
    storageWriteFailed = true;
    return false;
  }
}

function notifySaveResult(okMsg) {
  if (storageWriteFailed) {
    showToast("⚠️ 本地存储写入失败（空间不足或浏览器禁用存储），本次修改刷新后会丢失，请尽快点「💾 备份」！", 4200);
    return false;
  }
  showToast(okMsg);
  return true;
}

function showToast(msg, duration = 2600) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), duration);
}

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, m => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
}

function renderStars(st, maxSlots = 6) {
  let html = "";
  const total = Math.max(st, maxSlots);
  for (let i = 1; i <= total; i++) {
    html += i <= st ? "★" : '<span class="dim">★</span>';
  }
  return html;
}

function getMaxStars(car) {
  if (car && Number.isInteger(car.ms) && car.ms >= 3 && car.ms <= 6) return car.ms;
  if (!car) return 6;
  if (car.cls === "R" || car.cls === "S") return 6;
  if (car.cls === "A") return car.rank >= 4000 ? 6 : 5;
  if (car.cls === "B") return car.rank >= 3850 ? 6 : (car.rank >= 3250 ? 5 : 4);
  if (car.cls === "C") return car.rank >= 4050 ? 6 : (car.rank >= 3000 ? 5 : (car.rank >= 2300 ? 4 : 3));
  return car.rank >= 2800 ? 5 : (car.rank >= 1980 ? 4 : 3);
}

function expectedMaxStars(car) {
  return getMaxStars(car);
}

function isEffectivelyMaxed(car, g) {
  if (!g || !g.own) return false;
  if (g.gold) return true;
  const maxS = getMaxStars(car);
  return Number(g.st || 0) >= maxS;
}

function getAdvice(car, g) {
  const isTop = car.mp_t === "T0" || car.mp_t === "T1" || car.s_t === "T0" || car.s_t === "T1";
  const isMid = car.mp_t === "T2" || car.s_t === "T2";
  if (g.own) {
    if (g.gold) return { cls: "adv-ready", txt: "🏆 已金车毕业", prio: 10 };
    if (isEffectivelyMaxed(car, g)) return { cls: "adv-ready", txt: isTop ? "✅ 满星主力" : "✅ 已满星", prio: 20 };
    if (car.mp_t === "T0" || car.s_t === "T0") return { cls: "adv-up", txt: "🔥 必升满 · T0人权", prio: 100 };
    if (car.mp_t === "T1" || car.s_t === "T1") return { cls: "adv-up", txt: "⬆️ 优先升星 · T1主力", prio: 85 };
    if (isMid) return { cls: "adv-skip", txt: "👍 酌情补星", prio: 40 };
    return { cls: "adv-skip", txt: "⏸ 暂不投入", prio: 15 };
  } else {
    if (g.key && g.st >= 3 && isTop) return { cls: "adv-key", txt: `🔑 蹲钥匙(${g.st}★就绪)`, prio: 95 };
    if (g.key && g.st >= 3) return { cls: "adv-key", txt: `🔑 已${g.st}★缺钥匙`, prio: 65 };
    if (car.mp_t === "T0" || car.s_t === "T0") return { cls: "adv-get", txt: "🎯 核心缺口 · 优先解锁", prio: 90 };
    if (car.mp_t === "T1" || car.s_t === "T1") return { cls: "adv-get", txt: "📌 强力补强目标", prio: 70 };
    return { cls: "adv-skip", txt: "— 跳过/随缘", prio: 5 };
  }
}

function renderGarageCell(car) {
  const g = getGarage(car);
  const maxS = expectedMaxStars(car, g);
  const maxed = isEffectivelyMaxed(car, g);
  if (state.quickEdit) {
    const starBtns = [];
    for (let s = 1; s <= maxS; s++) {
      const isCur = g.own && g.st === s && !maxed;
      starBtns.push(`<button class="qbtn ${isCur?'on':''}" data-qset="${car.id}|${s}">${s}★</button>`);
    }
    return `<div class="qbar">
      <button class="qbtn ${!g.own?'on-none':''}" data-qset="${car.id}|0" title="设为未拥有">未</button>
      ${starBtns.join("")}
      <button class="qbtn ${maxed?'on-max':''}" data-qset="${car.id}|max" title="设为已拥有且满星">满星</button>
      <button class="qbtn" data-edit="${car.id}" title="更多设置(钥匙车/心愿单/备注)">⋯</button>
    </div>`;
  }
  let cls = "g-btn";
  let sub = "";
  if (g.own) {
    cls += maxed ? " maxed" : " owned";
    if (g.gold) sub = "已满改(金车)";
    else if (maxed) sub = `${g.st}★ · 已满星`;
    else if (g.nbp) sub = `${g.st}★ · 升${g.nst}★需${g.nbp}图`;
    else sub = `${g.st}★ · 已拥有`;
  } else if (g.st > 0) {
    cls += " key-wait";
    sub = g.key ? `${g.st}★ · 缺钥匙未解锁` : `${g.st}★ · 未拥有`;
  } else {
    sub = g.key ? "未拥有 · 钥匙车" : "未拥有（点击记录）";
  }
  if (g.wish) sub = "⭐ " + sub;
  if (g.note) sub += " · " + g.note;

  return `<button class="${cls}" data-edit="${car.id}" title="点击修改车库星级/状态（修改后全站实时联动）">
    <div class="stars-row">${g.own || g.st > 0 ? renderStars(g.st, maxS) : '<span class="dim">☆☆☆☆☆</span>'}</div>
    <div class="g-sub">${esc(sub)}</div>
  </button>`;
}

function scoreColor(s) {
  if (s >= 4.4) return "var(--t0)";
  if (s >= 3.6) return "var(--t1)";
  if (s >= 2.8) return "var(--t2)";
  if (s >= 2.0) return "var(--t3)";
  return "var(--t4)";
}

function renderScoreBar(score, votes) {
  const pct = Math.max(0, Math.min(100, (score / 5) * 100));
  const col = scoreColor(score);
  return `<div class="score-box">
    <div class="score-top">
      <span class="score-val num" style="color:${col}">${score.toFixed(2)}</span>
      ${votes ? `<span class="score-votes num">${votes}票</span>` : ""}
    </div>
    <div class="bar-bg"><div class="bar-fill" style="width:${pct}%;background:${col}"></div></div>
  </div>`;
}

function matchOwnFilter(car, ownFilter) {
  const g = getGarage(car);
  if (ownFilter === "ALL") return true;
  if (ownFilter === "OWNED") return g.own;
  if (ownFilter === "OWNED_UNMAX") return g.own && !isEffectivelyMaxed(car, g);
  if (ownFilter === "MAXED") return isEffectivelyMaxed(car, g);
  if (ownFilter === "UNOWNED") return !g.own;
  if (ownFilter === "KEY") return g.key;
  if (ownFilter === "WISH") return g.wish;
  return true;
}

function matchSearch(car, q) {
  if (!q) return true;
  const s = q.trim().toLowerCase();
  return (
    car.en.toLowerCase().includes(s) ||
    car.zh.toLowerCase().includes(s) ||
    car.brand.toLowerCase().includes(s) ||
    car.lg.includes(s) ||
    String(car.rank).includes(s)
  );
}

// ---------------- VIEW 1: PLANNER ----------------
