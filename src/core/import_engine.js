// [Layer: Core Import] Strict validators, backup restore/merge, external JSON import & undo
function parseStrictBool(val, fieldName) {
  if (val === undefined || val === null || val === "") return { present: false, value: undefined };
  if (typeof val === "boolean") return { present: true, value: val };
  if (typeof val === "number") {
    if (val === 1) return { present: true, value: true };
    if (val === 0) return { present: true, value: false };
    return { present: true, error: `${fieldName} 不是合法布尔值(${val})` };
  }
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "1") return { present: true, value: true };
    if (s === "false" || s === "0") return { present: true, value: false };
    return { present: true, error: `${fieldName} 不是合法布尔值("${val}")` };
  }
  return { present: true, error: `${fieldName} 类型无效` };
}

function parseStrictInt(val, fieldName, min, max) {
  if (val === undefined || val === null || val === "") return { present: false, value: undefined };
  if (typeof val === "boolean" || typeof val === "object") {
    return { present: true, error: `${fieldName} 必须为整数` };
  }
  const s = typeof val === "string" ? val.trim() : String(val);
  if (!/^-?\d+$/.test(s)) {
    return { present: true, error: `${fieldName} 必须为整数(当前值: ${val})` };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    return { present: true, error: `${fieldName} 超出范围 ${min}~${max}(当前值: ${val})` };
  }
  return { present: true, value: n };
}

function firstPresent(obj, keys) {
  for (const k of keys) {
    if (k in obj && obj[k] !== undefined) return { key: k, val: obj[k] };
  }
  return { key: null, val: undefined };
}

function validateAndNormalizeCarRecord(car, rawItem, baseRecord, opts = {}) {
  const errors = [];
  const strict = opts.strict !== false;
  const legacyV1 = !!opts.legacyV1;
  const base = baseRecord || car.g;
  const maxS = getMaxStars(car);

  if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
    return { ok: false, errors: ["条目不是有效对象"] };
  }

  const ownRaw = firstPresent(rawItem, ["own", "owned", "unlocked", "isOwned", "hasCar"]);
  const goldRaw = firstPresent(rawItem, ["gold", "isGold", "golden", "isMaxedUpgrade"]);
  const maxRaw = firstPresent(rawItem, ["max", "maxed", "maxed_stars", "isMaxStar"]);
  const keyRaw = firstPresent(rawItem, ["key", "is_key", "isKey"]);
  const wishRaw = firstPresent(rawItem, ["wish", "wishlist"]);
  const stRaw = firstPresent(rawItem, ["st", "stars", "star", "currentStar", "current_star", "starLevel"]);
  const nbpRaw = firstPresent(rawItem, ["nbp", "next_bp", "nextBp", "needBp"]);
  const nstRaw = firstPresent(rawItem, ["nst", "next_star", "nextStar"]);

  const ownP = parseStrictBool(ownRaw.val, ownRaw.key || "owned");
  const goldP = parseStrictBool(goldRaw.val, goldRaw.key || "gold");
  const maxP = parseStrictBool(maxRaw.val, maxRaw.key || "max");
  const keyP = parseStrictBool(keyRaw.val, keyRaw.key || "key");
  const wishP = parseStrictBool(wishRaw.val, wishRaw.key || "wish");
  const stMaxAllow = legacyV1 ? 6 : maxS;
  const stP = parseStrictInt(stRaw.val, stRaw.key || "stars", 0, stMaxAllow);
  const nbpP = parseStrictInt(nbpRaw.val, nbpRaw.key || "nextBp", 0, 500);
  const nstP = parseStrictInt(nstRaw.val, nstRaw.key || "nextStar", 1, stMaxAllow);

  for (const p of [ownP, goldP, maxP, keyP, wishP, stP, nbpP, nstP]) {
    if (p.error) errors.push(p.error);
  }
  if (errors.length > 0) return { ok: false, errors };

  const key = keyP.present ? keyP.value : Boolean(base.key);
  let st = stP.present ? stP.value : Number(base.st || 0);
  if (legacyV1 && st > maxS) st = maxS;
  const gold = goldP.present ? goldP.value : (opts.isBackup ? false : Boolean(base.gold));
  let own;
  if (ownP.present) own = ownP.value;
  else if (goldP.present && gold) own = true;
  else if (stP.present && !opts.isBackup) own = st > 0;
  else own = Boolean(base.own);

  // 矛盾状态严格拦截
  if (ownP.present && !own && gold) {
    errors.push("矛盾数据：未拥有(owned=false)与金车(gold=true)冲突");
  }
  if (ownP.present && own && stP.present && st === 0) {
    errors.push("矛盾数据：已拥有(owned=true)车辆星级不能为 0");
  }
  if (gold && maxP.present && !maxP.value) {
    errors.push("矛盾数据：金车(gold=true)与未满星(max=false)冲突");
  }
  if (gold && stP.present && st < maxS) {
    errors.push(`矛盾数据：金车星级(${st}★)未达到该车最大星级(${maxS}★)`);
  }
  if (!own && st === 0 && maxP.present && maxP.value) {
    errors.push("矛盾数据：0★未拥有车辆不能标为已满星");
  }
  if (strict && own && maxP.present && maxP.value && stP.present && st < maxS) {
    errors.push(`矛盾数据：已标满星但星级(${st}★)小于最大星级(${maxS}★)`);
  }
  if (strict && own && maxP.present && !maxP.value && stP.present && st >= maxS) {
    errors.push(`矛盾数据：星级(${st}★)已满但标为未满星`);
  }
  if (errors.length > 0) return { ok: false, errors };

  if (gold) { own = true; st = maxS; }
  const max = own ? (gold || st >= maxS) : (st >= maxS && st > 0);
  const starChanged = (st !== Number(base.st || 0)) || (own !== Boolean(base.own));

  let nbp = null;
  let nst = null;
  if (own && !max && st > 0 && st < maxS) {
    if (nbpP.present) nbp = nbpP.value;
    else if (!starChanged) nbp = base.nbp ?? null;
    if (nstP.present && nstP.value <= maxS) nst = nstP.value;
    else nst = st + 1;
  }

  return {
    ok: true,
    record: {
      own,
      rec: Boolean(rawItem.rec ?? base.rec ?? false),
      st,
      max,
      gold: own ? gold : false,
      key,
      kunv: Boolean(rawItem.kunv ?? base.kunv ?? false),
      nbp,
      nst,
      wish: wishP.present ? wishP.value : Boolean(base.wish),
      note: rawItem.note !== undefined ? String(rawItem.note).slice(0, 120) : String(base.note || ""),
    },
  };
}

function garageRecordEqual(a, b) {
  return (
    Boolean(a.own) === Boolean(b.own) &&
    Number(a.st || 0) === Number(b.st || 0) &&
    Boolean(a.max) === Boolean(b.max) &&
    Boolean(a.gold) === Boolean(b.gold) &&
    Boolean(a.key) === Boolean(b.key) &&
    (a.nbp ?? null) === (b.nbp ?? null) &&
    (a.nst ?? null) === (b.nst ?? null) &&
    Boolean(a.wish) === Boolean(b.wish) &&
    String(a.note || "") === String(b.note || "")
  );
}

function isToolBackupObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (obj.app === BACKUP_APP_ID) return true;
  const hasFull = obj.fullGarage && typeof obj.fullGarage === "object" && !Array.isArray(obj.fullGarage);
  const hasOv = obj.overrides && typeof obj.overrides === "object" && !Array.isArray(obj.overrides);
  return !!(hasFull || hasOv);
}

function validateBackupObject(obj) {
  const carById = new Map(RAW_DATA.cars.map(c => [c.id, c]));
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, reason: "备份文件不是有效 JSON 对象", errors: [] };
  }
  if (obj.app !== undefined && obj.app !== BACKUP_APP_ID) {
    return { ok: false, reason: `备份来源不匹配（app="${obj.app}"），拒绝导入`, errors: [] };
  }
  const hasSchema = obj.schema_version !== undefined;
  if (hasSchema && (!Number.isInteger(obj.schema_version) || obj.schema_version < 1 || obj.schema_version > BACKUP_SCHEMA_VERSION)) {
    return { ok: false, reason: `不支持的备份版本号（schema_version=${obj.schema_version}）`, errors: [] };
  }
  const isLegacyV1 = !hasSchema || obj.schema_version === 1;

  const hasFull = obj.fullGarage && typeof obj.fullGarage === "object" && !Array.isArray(obj.fullGarage);
  const hasOv = obj.overrides && typeof obj.overrides === "object" && !Array.isArray(obj.overrides);
  if (!hasFull && !hasOv) {
    return { ok: false, reason: "备份文件缺少 fullGarage 或 overrides 字段", errors: [] };
  }

  const errors = [];
  const unknownIds = [];
  const normalizedFull = {};
  let knownCount = 0;
  let ownedCount = 0;

  if (hasFull) {
    const fullKeys = Object.keys(obj.fullGarage);
    // v2 标准备份严格校验 car_count 与实际快照条目数一致
    if (!isLegacyV1 && obj.car_count !== undefined) {
      if (!Number.isInteger(obj.car_count) || obj.car_count !== fullKeys.length) {
        return {
          ok: false,
          reason: `v2 备份损坏：声明车辆数 car_count(${obj.car_count}) 与快照实际条目数(${fullKeys.length}) 不一致，已拒绝恢复`,
          errors: [`car_count=${obj.car_count}, 实际条目=${fullKeys.length}`],
        };
      }
    }

    for (const [cid, rawRec] of Object.entries(obj.fullGarage)) {
      const c = carById.get(cid);
      if (!c) {
        unknownIds.push(cid);
        continue;
      }
      knownCount++;
      const emptyBase = { ...c.g, own: false, st: 0, max: false, gold: false, nbp: null, nst: null, wish: false, note: "" };
      const res = validateAndNormalizeCarRecord(c, rawRec, emptyBase, { strict: false, legacyV1: isLegacyV1, isBackup: true });
      if (!res.ok) {
        errors.push(`${c.en}(${cid}): ${res.errors.join("；")}`);
      } else {
        normalizedFull[cid] = res.record;
        if (res.record.own) ownedCount++;
      }
    }
    const missingCars = RAW_DATA.cars.filter(c => !(c.id in normalizedFull));
    const missingIds = missingCars.map(c => c.id);
    const minRequired = Math.floor(RAW_DATA.cars.length * 0.9);
    if (knownCount === 0) {
      return {
        ok: false,
        reason: `备份快照无效：未匹配到任何车库车辆（含 ${unknownIds.length} 个未知 ID），已拒绝覆盖当前车库`,
        errors: unknownIds.slice(0, 10).map(id => `未知车辆 ID: ${id}`),
      };
    }
    if (!isLegacyV1 && unknownIds.length > 0) {
      return {
        ok: false,
        reason: `v2 备份含 ${unknownIds.length} 个未知车辆 ID，疑似文件损坏或不兼容，已拒绝恢复`,
        errors: unknownIds.slice(0, 10).map(id => `未知车辆 ID: ${id}`),
      };
    }
    if (!isLegacyV1 && missingIds.length > 0) {
      return {
        ok: false,
        reason: `v2 备份快照不完整：缺少 ${missingIds.length} 辆车记录（有效 ${knownCount}/${RAW_DATA.cars.length}），已拒绝恢复`,
        errors: missingCars.slice(0, 10).map(c => `缺失车辆: ${c.en} (${c.id})`),
      };
    }
    if (knownCount < minRequired) {
      return {
        ok: false,
        reason: `备份快照不完整：仅包含 ${knownCount}/${RAW_DATA.cars.length} 辆有效车（至少需 ${minRequired} 辆），已拒绝覆盖当前车库`,
        errors,
      };
    }
    if (errors.length > 0) {
      return {
        ok: false,
        reason: `备份文件包含 ${errors.length} 条损坏或矛盾的车辆记录，已拒绝恢复`,
        errors,
      };
    }
    return { ok: true, mode: "full", isLegacyV1, knownCount, ownedCount, unknownIds, missingIds, normalizedFull, errors: [] };
  }

  // 仅含 overrides 的旧格式备份：也需校验每条键都合法
  const normalizedOv = {};
  for (const [cid, rawRec] of Object.entries(obj.overrides)) {
    const c = carById.get(cid);
    if (!c) {
      unknownIds.push(cid);
      continue;
    }
    knownCount++;
    const res = validateAndNormalizeCarRecord(c, rawRec, c.g, { strict: false, legacyV1: true, isBackup: true });
    if (!res.ok) errors.push(`${c.en}(${cid}): ${res.errors.join("；")}`);
    else {
      normalizedOv[cid] = res.record;
      if (res.record.own) ownedCount++;
    }
  }
  if (unknownIds.length > 0 && knownCount === 0) {
    return { ok: false, reason: `备份 overrides 全为未知 ID（${unknownIds.length} 条），已拒绝恢复`, errors: unknownIds.map(id => `未知车辆 ID: ${id}`) };
  }
  if (errors.length > 0) {
    return { ok: false, reason: `备份 overrides 含 ${errors.length} 条无效记录，已拒绝恢复`, errors };
  }
  return { ok: true, mode: "overrides", isLegacyV1: true, knownCount, ownedCount, unknownIds, normalizedOv, errors: [] };
}

function restoreFromBackupObject(obj) {
  const check = validateBackupObject(obj);
  if (!check.ok) {
    return { ok: false, mode: "restore", total: 0, owned: 0, reason: check.reason, errors: check.errors || [] };
  }
  const nextOverrides = {};
  let ownedCount = 0;

  if (check.mode === "full") {
    let preservedMissing = 0;
    for (const c of RAW_DATA.cars) {
      let target;
      if (c.id in check.normalizedFull) {
        target = check.normalizedFull[c.id];
      } else {
        // 旧版备份缺少新车型时：明确保留当前未覆盖记录，绝不静默清空
        target = getGarage(c);
        preservedMissing++;
      }
      if (target.own) ownedCount++;
      if (!garageRecordEqual(target, c.g)) nextOverrides[c.id] = target;
    }
    overrides = nextOverrides;
    return { ok: true, mode: "restore", total: RAW_DATA.cars.length, owned: ownedCount, unknownCount: check.unknownIds.length, preservedMissing };
  }

  for (const [cid, target] of Object.entries(check.normalizedOv)) {
    const c = RAW_DATA.cars.find(x => x.id === cid);
    if (c && !garageRecordEqual(target, c.g)) nextOverrides[cid] = target;
  }
  overrides = nextOverrides;
  ownedCount = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  return { ok: true, mode: "restore", total: RAW_DATA.cars.length, owned: ownedCount, unknownCount: check.unknownIds.length };
}

function mergeFromBackupObject(obj) {
  const check = validateBackupObject(obj);
  if (!check.ok) return { ok: false, count: 0, reason: check.reason, errors: check.errors || [] };
  let cnt = 0;
  if (obj.overrides && typeof obj.overrides === "object" && Object.keys(obj.overrides).length > 0) {
    const carById = new Map(RAW_DATA.cars.map(c => [c.id, c]));
    for (const [cid, rawRec] of Object.entries(obj.overrides)) {
      const c = carById.get(cid);
      if (!c) continue;
      const res = validateAndNormalizeCarRecord(c, rawRec, getGarage(c), { strict: false, legacyV1: check.isLegacyV1, isBackup: true });
      if (res.ok) { overrides[cid] = res.record; cnt++; }
    }
    return { ok: true, count: cnt };
  }
  if (check.mode === "full") {
    for (const [cid, rec] of Object.entries(check.normalizedFull)) {
      if (rec.own || rec.st > 0 || rec.wish || rec.note) {
        overrides[cid] = rec;
        cnt++;
      }
    }
    return { ok: true, count: cnt };
  }
  return { ok: true, count: 0 };
}

function normKey(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");
}

function buildSearchIndexes() {
  const carById = new Map();
  const byEn = new Map();
  const byZh = new Map();
  const byRank = new Map();
  const push = (map, k, car) => {
    if (!k) return;
    if (!map.has(k)) map.set(k, []);
    const arr = map.get(k);
    if (!arr.includes(car)) arr.push(car);
  };
  for (const c of RAW_DATA.cars) {
    carById.set(c.id, c);
    push(byEn, normKey(c.en), c);
    if (c.zh) {
      push(byZh, normKey(c.zh), c);
      for (const part of String(c.zh).split(/[\/、，,\s]+/)) {
        const pk = normKey(part);
        if (pk && pk.length >= 2) push(byZh, pk, c);
      }
    }
    if (c.rank) push(byRank, c.rank, c);
  }
  return { carById, byEn, byZh, byRank };
}

function extractExternalCarList(obj) {
  if (Array.isArray(obj)) return obj;
  if (!obj || typeof obj !== "object") return [];
  // 兼容 { garage: { car_id: {...} } }
  if (obj.garage && typeof obj.garage === "object" && !Array.isArray(obj.garage)) {
    return Object.entries(obj.garage).map(([k, v]) => (v && typeof v === "object" ? { id: v.id || k, _key: k, ...v } : { _key: k, _raw: v }));
  }
  for (const k of ["cars", "garage", "vehicles", "data", "list", "items"]) {
    if (Array.isArray(obj[k])) return obj[k];
  }
  // 兼容单辆车对象 JSON（如 {"name":"超光速","maxRank":5355,"stars":2}）
  const singleCarKeys = ["id", "carId", "car_id", "en_name", "enName", "en", "name", "carName", "car_name", "model", "title", "zh_name", "zhName", "cnName", "stars", "st", "owned", "own"];
  if (singleCarKeys.some(k => k in obj)) {
    return [obj];
  }
  // 兼容字典形式 {"Bugatti Bolide": {stars: 4}, ...}
  const entries = Object.entries(obj).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v));
  if (entries.length >= 1) {
    return entries.map(([k, v]) => ({ _key: k, ...v }));
  }
  return [];
}

function analyzeExternalImport(obj) {
  const idx = buildSearchIndexes();
  const list = extractExternalCarList(obj);
  const ready = [];      // { car, record, label, index }
  const conflicts = [];  // { index, rawLabel, candidates, item, reason }
  const duplicates = []; // { car, entries: [{ index, label, record }] }
  const skipped = [];    // { index, rawLabel, reason }

  if (!list.length) {
    return { listLen: 0, ready, conflicts, duplicates, skipped: [{ index: 0, rawLabel: "根对象", reason: "未找到可导入的车辆列表或单车字段" }] };
  }

  const readyById = new Map(); // carId -> { readyItem, dupGroup }

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      skipped.push({ index: i + 1, rawLabel: `第 ${i + 1} 项`, reason: "条目不是有效对象" });
      continue;
    }

    const rawId = item.id || item.carId || item.car_id;
    const nameCandidates = [
      item.en_name, item.enName, item.en, item.name, item.carName, item.car_name,
      item.model, item.title, item._key, item.zh_name, item.zhName, item.cnName
    ].filter(v => v !== undefined && v !== null && String(v).trim() !== "").map(v => String(v).trim());
    const rawLabel = nameCandidates[0] || String(rawId || `第 ${i + 1} 项`);

    // 解析用于联合消歧与一致性校验的辅助字段：maxRank / class / brand
    const rkRaw = firstPresent(item, ["max_rank", "maxRank", "rankMax", "rank"]);
    const rkP = parseStrictInt(rkRaw.val, rkRaw.key || "maxRank", 500, 10000);
    if (rkP.error) {
      skipped.push({ index: i + 1, rawLabel, reason: rkP.error });
      continue;
    }
    const rk = rkP.present ? rkP.value : null;
    const clsRaw = firstPresent(item, ["cls", "class", "carClass"]);
    const cls = clsRaw.val ? String(clsRaw.val).trim().toUpperCase() : "";
    const brandRaw = normKey(item.brand);

    let candidates = [];
    if (rawId && idx.carById.has(String(rawId))) {
      candidates = [idx.carById.get(String(rawId))];
    } else {
      const addAll = arr => {
        for (const c of (arr || [])) if (!candidates.includes(c)) candidates.push(c);
      };
      // 1) 精确英文名候选集合
      for (const nm of nameCandidates) addAll(idx.byEn.get(normKey(nm)));
      // 2) 精确中文别名候选集合（合并所有重名候选，不覆盖！）
      if (!candidates.length) {
        for (const nm of nameCandidates) addAll(idx.byZh.get(normKey(nm)));
      }
      // 3) 子串匹配候选集合（仅英文名长度>=6）
      if (!candidates.length) {
        for (const nm of nameCandidates) {
          const nk = normKey(nm);
          if (nk.length < 6) continue;
          for (const c of RAW_DATA.cars) {
            const cen = normKey(c.en);
            if (cen.includes(nk) || nk.includes(cen)) addAll([c]);
          }
        }
      }
      // 4) 仅在未提供任何名称时，才允许按唯一满改分反查
      if (!candidates.length && !nameCandidates.length && rk !== null) {
        addAll(idx.byRank.get(rk));
      }

      // 联合消歧：maxRank -> class -> brand
      if (candidates.length > 1 && rk !== null) {
        const byRk = candidates.filter(c => c.rank === rk);
        if (byRk.length >= 1) candidates = byRk;
      }
      if (candidates.length > 1 && cls) {
        const byCls = candidates.filter(c => c.cls === cls);
        if (byCls.length >= 1) candidates = byCls;
      }
      if (candidates.length > 1 && brandRaw) {
        const byBr = candidates.filter(c => normKey(c.brand) === brandRaw);
        if (byBr.length >= 1) candidates = byBr;
      }
    }

    if (candidates.length === 0) {
      skipped.push({ index: i + 1, rawLabel, reason: "未匹配到车库中任何车型" });
      continue;
    }

    if (candidates.length > 1) {
      const sampleRes = validateAndNormalizeCarRecord(candidates[0], item, getGarage(candidates[0]), { strict: true });
      const nonRangeErrs = sampleRes.ok ? [] : sampleRes.errors.filter(e => !e.includes("超出范围"));
      if (nonRangeErrs.length > 0) {
        skipped.push({ index: i + 1, rawLabel, reason: nonRangeErrs.join("；") });
      } else {
        conflicts.push({ index: i + 1, rawLabel, candidates, item, reason: "存在多个重名候选车型" });
      }
      continue;
    }

    const car = candidates[0];
    // 唯一匹配时也要校验辅助字段是否矛盾（如 Porsche Carrera GT + maxRank:4019）
    const mismatchParts = [];
    if (rk !== null && car.rank !== rk) mismatchParts.push(`满改分 ${rk} ≠ ${car.rank}`);
    if (cls && car.cls !== cls) mismatchParts.push(`车阶 ${cls} ≠ ${car.cls}`);
    if (brandRaw && car.brand && normKey(car.brand) !== brandRaw) mismatchParts.push(`品牌 "${item.brand}" ≠ "${car.brand}"`);

    if (mismatchParts.length > 0) {
      const altCands = [car];
      if (rk !== null) {
        for (const rc of (idx.byRank.get(rk) || [])) {
          if (!altCands.includes(rc)) altCands.push(rc);
        }
      }
      const vCheck = validateAndNormalizeCarRecord(car, item, getGarage(car), { strict: true });
      const nonRangeErrs = vCheck.ok ? [] : vCheck.errors.filter(e => !e.includes("超出范围"));
      if (nonRangeErrs.length > 0) {
        skipped.push({ index: i + 1, rawLabel, reason: `辅助字段矛盾(${mismatchParts.join("，")})且数值无效：${nonRangeErrs.join("；")}` });
      } else {
        conflicts.push({
          index: i + 1,
          rawLabel,
          candidates: altCands,
          item,
          reason: `辅助字段矛盾（${mismatchParts.join("，")}），请人工确认目标车型`,
        });
      }
      continue;
    }

    const vRes = validateAndNormalizeCarRecord(car, item, getGarage(car), { strict: true });
    if (!vRes.ok) {
      skipped.push({ index: i + 1, rawLabel: `${rawLabel} → ${car.en}`, reason: vRes.errors.join("；") });
      continue;
    }

    // 同一导入文件内重复车辆 ID 检测：完全一致则去重不重复计数；内容不同则移入重复冲突确认列表，绝不静默覆盖！
    const prevSlot = readyById.get(car.id);
    if (!prevSlot) {
      const entry = { car, record: vRes.record, label: rawLabel, index: i + 1 };
      ready.push(entry);
      readyById.set(car.id, { readyItem: entry, dupGroup: null });
    } else if (prevSlot.dupGroup) {
      prevSlot.dupGroup.entries.push({ index: i + 1, label: rawLabel, record: vRes.record });
    } else if (garageRecordEqual(prevSlot.readyItem.record, vRes.record)) {
      skipped.push({ index: i + 1, rawLabel: `${rawLabel} → ${car.en}`, reason: `与第 ${prevSlot.readyItem.index} 项完全重复，已自动去重` });
    } else {
      const rmIdx = ready.indexOf(prevSlot.readyItem);
      if (rmIdx >= 0) ready.splice(rmIdx, 1);
      const grp = {
        car,
        entries: [
          { index: prevSlot.readyItem.index, label: prevSlot.readyItem.label, record: prevSlot.readyItem.record },
          { index: i + 1, label: rawLabel, record: vRes.record },
        ],
      };
      duplicates.push(grp);
      prevSlot.readyItem = null;
      prevSlot.dupGroup = grp;
    }
  }

  return { listLen: list.length, ready, conflicts, duplicates, skipped };
}

function smartImportExternalJson(obj) {
  // 供编程/直接无冲突导入调用：仅写入严格校验通过且无重名歧义的条目（冲突与异常条目绝不静默写入）
  if (isToolBackupObject(obj)) {
    const res = mergeFromBackupObject(obj);
    return res.ok ? res.count : 0;
  }
  const plan = analyzeExternalImport(obj);
  for (const r of plan.ready) {
    overrides[r.car.id] = r.record;
  }
  return plan.ready.length;
}

function closeImportModal() {
  document.getElementById("importModal").classList.remove("open");
  pendingImportState = null;
}

function openBackupImportModal(obj, check) {
  pendingImportState = { kind: "backup", obj, check };
  document.getElementById("imTitle").textContent = check.ok ? "📂 检测到本工具车库备份" : "🛑 备份文件校验未通过";
  document.getElementById("imConfirmExternal").style.display = "none";

  if (!check.ok) {
    document.getElementById("imRestore").style.display = "none";
    document.getElementById("imMerge").style.display = "none";
    const errList = (check.errors || []).slice(0, 12).map(e => `<li>${esc(e)}</li>`).join("");
    document.getElementById("imBody").innerHTML = `
      <div class="wc-banner-warn" style="margin-bottom:10px;border-color:rgba(239,68,68,0.5);background:rgba(239,68,68,0.12);color:#f87171;">
        ${esc(check.reason)}
      </div>
      ${errList ? `<div style="font-size:12px;"><b>错误明细：</b><ul style="margin:6px 0 0 18px;padding:0;">${errList}</ul></div>` : ""}
      <div style="margin-top:8px;font-size:12px;color:var(--text-sub);">当前车库数据未受任何影响。</div>
    `;
    document.getElementById("importModal").classList.add("open");
    return;
  }

  document.getElementById("imRestore").style.display = "inline-flex";
  document.getElementById("imMerge").style.display = "inline-flex";
  const curOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  const expTime = obj.exported_at ? new Date(obj.exported_at).toLocaleString() : "未知时间";
  const verTag = check.isLegacyV1 ? "旧版兼容格式(v1)" : `标准快照(v${obj.schema_version})`;
  const unkNote = check.unknownIds.length ? `<div style="color:#fbbf24;margin-top:4px;font-size:12px;">提示：忽略了 ${check.unknownIds.length} 个旧/未知 ID。</div>` : "";
  const missNote = (check.missingIds && check.missingIds.length)
    ? `<div style="color:#38bdf8;margin-top:4px;font-size:12px;">提示：旧版备份缺少 <b>${check.missingIds.length}</b> 辆新车型，恢复时将<b>保留你当前对这些车的原有记录</b>，不会清空。</div>`
    : "";
  document.getElementById("imBody").innerHTML = `
    <div style="margin-bottom:8px;">
      格式：<b>${verTag}</b> · 导出时间：<b>${esc(expTime)}</b><br/>
      校验通过：有效车辆 <b>${check.knownCount}</b> / ${RAW_DATA.cars.length} 辆 · 备份已拥有 <b>${check.ownedCount}</b> 辆（当前页面 <b>${curOwned}</b> 辆）。
      ${unkNote}${missNote}
    </div>
    <ul style="margin:6px 0 0 18px;padding:0;">
      <li style="margin-bottom:6px;"><b>🔄 覆盖恢复备份</b>：按备份里的完整快照（含空车库备份）<b>完全还原旧状态</b>；已持久化保留撤销快照，刷新页面后也能在顶部撤销。</li>
      <li><b>➕ 仅合并导入</b>：只合入备份里已拥有/修改过的车，<b>保留</b>你当前已解锁的其他车辆。</li>
    </ul>
  `;
  document.getElementById("importModal").classList.add("open");
}

function openExternalImportModal(plan) {
  pendingImportState = { kind: "external", plan };
  document.getElementById("imTitle").textContent = "📂 导入预览与校验报告";
  document.getElementById("imRestore").style.display = "none";
  document.getElementById("imMerge").style.display = "none";
  const dups = plan.duplicates || [];
  const canConfirm = plan.ready.length > 0 || plan.conflicts.length > 0 || dups.length > 0;
  document.getElementById("imConfirmExternal").style.display = canConfirm ? "inline-flex" : "none";

  const conflictHtml = plan.conflicts.length
    ? `<div style="margin-top:10px;">
        <div style="font-weight:700;color:#fbbf24;margin-bottom:6px;">⚠️ 发现 ${plan.conflicts.length} 条重名或属性矛盾条目，请手动确认（默认跳过，不静默猜测）：</div>
        ${plan.conflicts.map((cf, i) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--bg-elev);flex-wrap:wrap;">
            <div style="font-size:12px;">
              <b>${esc(cf.rawLabel)}</b> <span style="color:var(--text-muted)">(第${cf.index}项)</span>
              ${cf.reason ? `<div style="font-size:11px;color:#fbbf24;margin-top:2px;">${esc(cf.reason)}</div>` : ""}
            </div>
            <select class="select" data-conflict-idx="${i}">
              <option value="">— 跳过此条（不导入）—</option>
              ${cf.candidates.map(c => `<option value="${c.id}">[${c.cls}] ${esc(c.en)} (${c.rank} · ${esc(c.zh || c.brand)})</option>`).join("")}
            </select>
          </div>
        `).join("")}
      </div>`
    : "";

  const dupHtml = dups.length
    ? `<div style="margin-top:10px;">
        <div style="font-weight:700;color:#fbbf24;margin-bottom:6px;">🔁 发现 ${dups.length} 辆车在文件内重复出现且数值不同，请选择要保留哪一条（默认跳过）：</div>
        ${dups.map((dp, i) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--bg-elev);flex-wrap:wrap;">
            <div style="font-size:12px;"><b>[${dp.car.cls}] ${esc(dp.car.en)}</b> <span style="color:var(--text-muted)">(重复 ${dp.entries.length} 次)</span></div>
            <select class="select" data-dup-idx="${i}">
              <option value="">— 跳过此车（不导入）—</option>
              ${dp.entries.map((en, j) => `<option value="${j}">保留第 ${en.index} 项：${en.record.own ? `${en.record.st}★${en.record.gold?'(金)':(en.record.max?'(满)':'')}` : `未拥有(${en.record.st}★)`}</option>`).join("")}
            </select>
          </div>
        `).join("")}
      </div>`
    : "";

  const skippedHtml = plan.skipped.length
    ? `<div style="margin-top:10px;">
        <div style="font-weight:700;color:#f87171;margin-bottom:4px;">❌ 已跳过/校验失败 ${plan.skipped.length} 条：</div>
        <ul style="margin:4px 0 0 18px;padding:0;max-height:170px;overflow-y:auto;font-size:12px;">
          ${plan.skipped.slice(0, 30).map(s => `<li style="margin-bottom:3px;"><b>${esc(s.rawLabel)}</b>：${esc(s.reason)}</li>`).join("")}
          ${plan.skipped.length > 30 ? `<li>…其余 ${plan.skipped.length - 30} 条已省略</li>` : ""}
        </ul>
      </div>`
    : "";

  document.getElementById("imBody").innerHTML = `
    <div>共读取 <b>${plan.listLen}</b> 条：可直接导入 <b style="color:#4ade80">${plan.ready.length}</b> 辆 · 冲突/矛盾需确认 <b style="color:#fbbf24">${plan.conflicts.length + dups.length}</b> 项 · 校验失败/跳过 <b style="color:#f87171">${plan.skipped.length}</b> 条。</div>
    ${conflictHtml}
    ${dupHtml}
    ${skippedHtml}
  `;
  document.getElementById("importModal").classList.add("open");
}

function undoLastImport() {
  if (!lastImportUndo) return;
  const info = lastImportUndo;
  const timeTxt = info.savedAt ? new Date(info.savedAt).toLocaleString() : "最近";
  const warnText = info.editedAfter > 0
    ? `⚠️ 注意：你在上次${info.label}之后又手动修改了 ${info.editedAfter} 辆车！\n执行撤销会把车库完整回滚到操作前的状态（已拥有 ${info.prevOwned} 辆），并一并回滚这 ${info.editedAfter} 辆车的后续修改。确认继续吗？`
    : `将撤销最近一次${info.label}（${timeTxt}），车库将恢复到操作前的状态（已拥有 ${info.prevOwned} 辆）。确认吗？`;
  openConfirmModal(`撤销上次${info.label}`, warnText, () => {
    const label = info.label;
    overrides = cloneOverrides(info.prevOverrides);
    lastImportUndo = null;
    persistUndoState();
    saveOverrides();
    render();
    notifySaveResult(`已撤销上次${label}，车库已回到操作前状态`);
  });
}

document.getElementById("btnUndoImport").addEventListener("click", undoLastImport);
document.getElementById("imClose").addEventListener("click", closeImportModal);
document.getElementById("imCancel").addEventListener("click", closeImportModal);
document.getElementById("importModal").addEventListener("click", e => { if (e.target.id === "importModal") closeImportModal(); });
document.getElementById("imRestore").addEventListener("click", () => {
  if (!pendingImportState || pendingImportState.kind !== "backup") return;
  const obj = pendingImportState.obj;
  closeImportModal();
  const prev = cloneOverrides(overrides);
  const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  const res = restoreFromBackupObject(obj);
  if (res.ok) {
    setUndoState(prev, prevOwned, "恢复");
    saveOverrides();
    render();
    const missTip = res.preservedMissing > 0 ? `（旧版缺失的 ${res.preservedMissing} 辆新车型已保留原记录）` : "";
    notifySaveResult(`✅ 已按备份完整恢复车库（当前已拥有 ${res.owned} / ${res.total} 辆）${missTip}，可随时点顶部「↩️ 撤销恢复」`);
  } else {
    showToast(`恢复失败：${res.reason || "备份文件校验未通过"}`, 3800);
  }
});
document.getElementById("imMerge").addEventListener("click", () => {
  if (!pendingImportState || pendingImportState.kind !== "backup") return;
  const obj = pendingImportState.obj;
  closeImportModal();
  const prev = cloneOverrides(overrides);
  const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  const res = mergeFromBackupObject(obj);
  if (res.ok && res.count > 0) {
    setUndoState(prev, prevOwned, "合并");
    saveOverrides();
    render();
    notifySaveResult(`✅ 已合并导入 ${res.count} 辆车（原有其他车保留），可点顶部「↩️ 撤销合并」`);
  } else if (res.ok) {
    showToast("该备份为空车库或无可合并的新增车；如需还原空车库，请重新导入并选择「🔄 覆盖恢复备份」", 3600);
  } else {
    showToast(`合并失败：${res.reason || "校验未通过"}`, 3600);
  }
});
document.getElementById("imConfirmExternal").addEventListener("click", () => {
  if (!pendingImportState || pendingImportState.kind !== "external") return;
  const plan = pendingImportState.plan;
  const carById = new Map(RAW_DATA.cars.map(c => [c.id, c]));
  const extraReady = [];
  const extraFailed = [];
  document.querySelectorAll("#imBody [data-conflict-idx]").forEach(sel => {
    const idx = Number(sel.dataset.conflictIdx);
    const chosenId = sel.value;
    if (!chosenId) return;
    const cf = plan.conflicts[idx];
    const car = carById.get(chosenId);
    if (!cf || !car) return;
    const vRes = validateAndNormalizeCarRecord(car, cf.item, getGarage(car), { strict: true });
    if (vRes.ok) extraReady.push({ car, record: vRes.record });
    else extraFailed.push(`${car.en}: ${vRes.errors.join("；")}`);
  });
  const dups = plan.duplicates || [];
  document.querySelectorAll("#imBody [data-dup-idx]").forEach(sel => {
    const idx = Number(sel.dataset.dupIdx);
    const choice = sel.value;
    if (choice === "") return;
    const dp = dups[idx];
    const chosen = dp && dp.entries[Number(choice)];
    if (dp && chosen) extraReady.push({ car: dp.car, record: chosen.record });
  });
  closeImportModal();
  const allToApply = [...plan.ready, ...extraReady];
  if (!allToApply.length) {
    showToast(extraFailed.length ? `未导入：${extraFailed[0]}` : "未选择任何可导入车辆", 3400);
    return;
  }
  const prev = cloneOverrides(overrides);
  const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
  for (const r of allToApply) overrides[r.car.id] = r.record;
  setUndoState(prev, prevOwned, "导入");
  saveOverrides();
  render();
  const failCnt = plan.skipped.length + extraFailed.length;
  notifySaveResult(`✅ 已导入 ${allToApply.length} 辆车${failCnt > 0 ? `（跳过 ${failCnt} 条异常/未选条目）` : ""}`);
});

document.getElementById("btnImport").addEventListener("click", () => document.getElementById("fileImport").click());
document.getElementById("fileImport").addEventListener("change", e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const obj = JSON.parse(r.result);
      if (isToolBackupObject(obj)) {
        const check = validateBackupObject(obj);
        openBackupImportModal(obj, check);
        return;
      }
      const plan = analyzeExternalImport(obj);
      if (plan.conflicts.length > 0 || (plan.duplicates && plan.duplicates.length > 0) || plan.skipped.length > 0 || plan.ready.length === 0) {
        openExternalImportModal(plan);
        return;
      }
      const prev = cloneOverrides(overrides);
      const prevOwned = RAW_DATA.cars.filter(c => getGarage(c).own).length;
      for (const item of plan.ready) overrides[item.car.id] = item.record;
      setUndoState(prev, prevOwned, "导入");
      saveOverrides();
      render();
      notifySaveResult(`✅ 成功合并导入并校验通过 ${plan.ready.length} 辆车（全站已实时更新）！`);
    } catch {
      showToast("导入失败：JSON 文件格式无效");
    }
  };
  r.readAsText(f, "utf-8");
  e.target.value = "";
});

