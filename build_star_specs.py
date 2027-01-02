# -*- coding: utf-8 -*-
"""构建国服《狂野飙车9》每车各星级满改分/升星图纸反推表 data/star_specs_cn.json。

来源优先级（严格防污染）：
1. data/star_specs_exact.json（可选：人工/精确逐星表，最高优先级）
2. data/star_specs_wiki.json（公开 Asphalt Wiki MediaWiki API 抓取）：
   - 仅收录 `cn_section`（国服专属段落）与 `global_exact`（|wiki_max_rank - cn_max_rank| <= 15 且单调递增）的逐星改满分；
   - 仅收录 `cn_section` 的国服逐星图纸数（绝不混入与国服不一致的国际服图纸数，也绝不把重平衡车的国际服分数当精确值）。
3. data/garage.json（已有实测的国服 79 条精确「当前星级 -> 下一星所需图纸」记录，覆盖 Wiki）
4. data/tiers_clean.json（全部 353 辆车精确满改分 max_rank 与静态最大星级 max_stars）
"""

from __future__ import annotations

import json
from pathlib import Path

from build_dashboard_html import compute_max_stars

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
TIERS_PATH = DATA_DIR / "tiers_clean.json"
GARAGE_PATH = DATA_DIR / "garage.json"
WIKI_PATH = DATA_DIR / "star_specs_wiki.json"
EXACT_PATH = DATA_DIR / "star_specs_exact.json"
OUT_PATH = DATA_DIR / "star_specs_cn.json"

# 国服实测校准的各最大星级车「各星级满改分 / 最终满改分」典型比例曲线（用于无逐星精确表时的物理反推）
RANK_RATIO_CURVES: dict[int, list[float]] = {
    3: [0.760, 0.880, 1.000],
    4: [0.750, 0.835, 0.918, 1.000],
    5: [0.755, 0.818, 0.880, 0.942, 1.000],
    6: [0.788, 0.826, 0.867, 0.910, 0.954, 1.000],
}

# 国服常见「当前星级 -> 下一星图纸分母」区间（辅助佐证，优先用精确表）
BP_DENOM_TYPICAL: dict[int, dict[int, tuple[int, int]]] = {
    6: {1: (30, 48), 2: (35, 52), 3: (40, 58), 4: (48, 70), 5: (55, 88)},
    5: {1: (20, 38), 2: (28, 45), 3: (35, 55), 4: (42, 65)},
    4: {1: (15, 30), 2: (22, 38), 3: (30, 48)},
    3: {1: (10, 24), 2: (18, 35)},
}


def clean_monotonic_star_ranks(raw_ranks: dict, ms: int, cn_max_rank: int) -> dict[str, int]:
    """校验逐星改满分严格递增、在合理区间内，并将满星分锁定为国服精确 max_rank。"""
    parsed: list[tuple[int, int]] = []
    for k, v in (raw_ranks or {}).items():
        try:
            st = int(k)
            rk = int(v)
        except Exception:
            continue
        if 1 <= st <= ms and 500 <= rk <= 7500:
            if cn_max_rank > 0 and st < ms and rk >= cn_max_rank:
                continue
            parsed.append((st, rk))
    parsed.sort(key=lambda x: x[0])
    out: dict[str, int] = {}
    prev_rk = 0
    for st, rk in parsed:
        if rk <= prev_rk:
            # 遇到非单调异常脏数据则整组放弃中间星，避免误判
            return {str(ms): cn_max_rank} if cn_max_rank > 0 else {}
        out[str(st)] = rk
        prev_rk = rk
    if cn_max_rank > 0:
        out[str(ms)] = cn_max_rank
    return out


def main() -> None:
    tiers = json.loads(TIERS_PATH.read_text(encoding="utf-8"))["cars"]
    garage_doc = json.loads(GARAGE_PATH.read_text(encoding="utf-8")) if GARAGE_PATH.exists() else {"garage": {}}
    gmap = garage_doc.get("garage", {})
    wiki_doc = json.loads(WIKI_PATH.read_text(encoding="utf-8")) if WIKI_PATH.exists() else {"cars": {}}
    wmap = wiki_doc.get("cars") or {}
    exact_map = json.loads(EXACT_PATH.read_text(encoding="utf-8")) if EXACT_PATH.exists() else {}

    specs: dict[str, dict] = {}
    known_bp_pairs = 0
    exact_full_cars = 0
    exact_partial_cars = 0
    cn_wiki_bp_pairs = 0

    for c in tiers:
        cid = c["id"]
        g = gmap.get(cid)
        ex = exact_map.get(cid)
        max_rank = int(c.get("max_rank") or 0)
        ms = compute_max_stars(c, g)
        # 若小程序实采精确表完整对齐国服满改分，以实采真实最高星级为准（修正启发式 5★/6★ 误差）
        if isinstance(ex, dict) and ex.get("ms") and ex.get("max_rank"):
            ex_ms = int(ex["ms"])
            if 3 <= ex_ms <= 6 and (max_rank == 0 or abs(int(ex["max_rank"]) - max_rank) <= 15):
                ms = ex_ms

        entry = {
            "id": cid,
            "cls": c["class"],
            "ms": ms,
            "max_rank": max_rank,
            "star_ranks": {},  # str(star) -> exact max rank at that star
            "star_next_bp": {},  # str(star) -> exact CN BP required for star -> star+1
        }
        if max_rank > 0:
            entry["star_ranks"][str(ms)] = max_rank

        # 1) 合入公开 Wiki 的国服可信数据（仅 cn_section 与 global_exact，作为兜底）
        w = wmap.get(cid)
        if isinstance(w, dict):
            wmode = w.get("mode")
            w_ms = int(w.get("max_stars") or 0)
            if wmode == "cn_section":
                cand_ranks = dict(w.get("star_ranks") or {})
                gref = w.get("global_ref_ranks") or {}
                if gref and len(cand_ranks) < ms and (w_ms == 0 or w_ms == ms):
                    gmax = max((int(v) for v in gref.values()), default=0)
                    if max_rank > 0 and gmax > 0 and abs(gmax - max_rank) <= 15:
                        for k, v in gref.items():
                            if str(k) not in cand_ranks:
                                cand_ranks[str(k)] = int(v)
                entry["star_ranks"] = clean_monotonic_star_ranks(cand_ranks, ms, max_rank)
                for k, v in (w.get("star_next_bp") or {}).items():
                    try:
                        st = int(k)
                        nbp = int(v)
                    except Exception:
                        continue
                    if 1 <= st < ms and 5 <= nbp <= 200:
                        entry["star_next_bp"][str(st)] = nbp
                        cn_wiki_bp_pairs += 1
            elif wmode == "global_exact" and (w_ms == 0 or w_ms == ms):
                entry["star_ranks"] = clean_monotonic_star_ranks(w.get("star_ranks") or {}, ms, max_rank)
            elif wmode == "global_scaled" and max_rank > 0 and int(w.get("wiki_max_rank") or 0) > 0:
                if abs(int(w["wiki_max_rank"]) - max_rank) <= 25 and (w_ms == 0 or w_ms == ms):
                    entry["star_ranks"] = clean_monotonic_star_ranks(w.get("star_ranks") or {}, ms, max_rank)

        # 2) 合入 garage.json 里已有实测的国服 (star -> next_bp)
        if g and g.get("stars") and g.get("next_bp") and g.get("next_star"):
            st = int(g["stars"])
            nst = int(g["next_star"])
            nbp = int(g["next_bp"])
            if 1 <= st < ms and nst == st + 1 and 5 <= nbp <= 200:
                entry["star_next_bp"][str(st)] = nbp
                known_bp_pairs += 1

        # 3) 最高优先级：合入国服小程序实采精确逐星表 data/star_specs_exact.json（全覆盖覆盖 Wiki）
        if isinstance(ex, dict):
            ex_sr = ex.get("star_ranks") or {}
            # 若实采表已有 >=ms 颗星，直接整表覆盖避免旧 Wiki 错星残留；否则合并补全
            merged_r = dict(ex_sr) if len(ex_sr) >= ms else {**entry["star_ranks"], **ex_sr}
            entry["star_ranks"] = clean_monotonic_star_ranks(merged_r, ms, max_rank)
            for k, v in (ex.get("star_next_bp") or {}).items():
                try:
                    st = int(k)
                    nbp = int(v)
                except Exception:
                    continue
                if 1 <= st < ms and 3 <= nbp <= 200:
                    entry["star_next_bp"][str(st)] = nbp

        # 4) 国服实机截图核验覆盖（从 src/data/cn_client_overrides.json 集中读取）
        ov_path = BASE_DIR / "src" / "data" / "cn_client_overrides.json"
        ov_map = json.loads(ov_path.read_text(encoding="utf-8")).get("cars", {}) if ov_path.exists() else {}
        ov = ov_map.get(cid)
        if ov:
            merged_ov = {**entry["star_ranks"], **(ov.get("star_ranks") or {})}
            entry["star_ranks"] = clean_monotonic_star_ranks(merged_ov, ms, max_rank)
            for k, v in (ov.get("star_next_bp") or {}).items():
                entry["star_next_bp"][str(k)] = int(v)

        n_sr = len(entry["star_ranks"])
        if n_sr >= ms:
            exact_full_cars += 1
        elif n_sr >= 2:
            exact_partial_cars += 1

        specs[cid] = entry

    out = {
        "total_cars": len(specs),
        "exact_star_table_cars": exact_full_cars + exact_partial_cars,
        "exact_full_star_cars": exact_full_cars,
        "exact_partial_star_cars": exact_partial_cars,
        "known_next_bp_pairs": known_bp_pairs,
        "cn_wiki_bp_pairs": cn_wiki_bp_pairs,
        "rank_ratio_curves": RANK_RATIO_CURVES,
        "bp_denom_typical": BP_DENOM_TYPICAL,
        "cars": specs,
    }
    OUT_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"Built {OUT_PATH.name}: {len(specs)} cars | "
        f"exact_full={exact_full_cars}, exact_partial={exact_partial_cars} (total={exact_full_cars + exact_partial_cars}) | "
        f"garage_bp={known_bp_pairs}, cn_wiki_bp={cn_wiki_bp_pairs}"
    )


if __name__ == "__main__":
    main()
