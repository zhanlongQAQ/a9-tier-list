# -*- coding: utf-8 -*-
"""构建《狂野飙车9》国服全量强度排行榜 + 个人车库养车规划 单文件离线 HTML 看板。

架构（源码分层 + 单文件离线编译）：
  - 数据输入：data/tiers_clean.json、data/garage.json、data/gauntlet_racepick.json、
             data/star_specs_cn.json、data/a9_digit_templates.json、data/thumbs/*.png
  - 数据清洗：src/data/name_fixes.json（集中清洗数据库原始 OCR 错字）
  - 前端源码：src/template/shell.html + src/styles/app.css + 按单向依赖顺序装配的 src/**/*.js
  - 交付产物：dist/a9_tier_dashboard.html、dist/a9_tier_dashboard_share.html、dist/gh-pages/index.html
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path

from PIL import Image

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
SRC_DIR = BASE_DIR / "src"

TIERS_CLEAN_PATH = DATA_DIR / "tiers_clean.json"
GARAGE_PATH = DATA_DIR / "garage.json"
GAUNTLET_PATH = DATA_DIR / "gauntlet_racepick.json"
STAR_SPECS_PATH = DATA_DIR / "star_specs_cn.json"
DIGIT_TMPL_PATH = DATA_DIR / "a9_digit_templates.json"
NAME_FIXES_PATH = SRC_DIR / "data" / "name_fixes.json"

OUT_HTML = BASE_DIR / "dist" / "a9_tier_dashboard.html"
OUT_SHARE_HTML = BASE_DIR / "dist" / "a9_tier_dashboard_share.html"
OUT_GH_DIR = BASE_DIR / "dist" / "gh-pages"

# 严格单向分层装配顺序（Core -> Dashboard UI -> Scanner L2/L3/L4/L1/L5 -> Bootstrap）
JS_MODULE_ORDER = [
    "core/garage_store.js",
    "ui/dashboard_ui.js",
    "core/import_engine.js",
    "scanner/vision_extractor.js",
    "scanner/matcher_engine.js",
    "scanner/result_reducer.js",
    "scanner/media_decoder.js",
    "scanner/scanner_ui.js",
    "ui/bootstrap.js",
]

GH_README = """# A9 国服强度排行榜 & 个人车库养车规划（静态工具）

本项目为纯前端静态页面，仅用于个人数据整理学习与玩家交流参考。

## 功能简介

- **多人排位 9 大段位榜**：按传奇 → 青铜 9 个段位跨等级对比实战梯队与综合均分。
- **全 6 级车阶排行榜**：补齐 R / S / A / B / C / D 各等级独立排行（S 级含专项榜）。
- **擂台 83 图实测圈速 & 按车库推荐**：整合 RacePick 国服五区 + 四区 71 辆车全量实测圈速，支持「全服最快 Top 5 / 按我车库推荐 Top 5」切换、赛道极速/加速分类与平民车库平替兜底。
- **强度党养成攻略 & 万能卡分配**：梳理金卡优先级、跳过纯外观、通行证万能卡与新手/老手节奏；车库默认从零开始，支持手动快填、JSON 导入或截屏/录屏纯本地识图，数据仅保存在本地浏览器 `localStorage`。

## 免责声明

1. **非商业与自用声明**：本项目完全免费、无广告或商业盈利行为，仅作静态前端展示与玩家交流使用。
2. **纯本地运行**：所有计算与车库记录均在用户本地浏览器内完成，不连接任何游戏服务器，不收集或上传任何用户数据。
3. **版权与联系下架**：涉及的车型名称与公开资料版权归原汽车制造商、游戏发行方及原资料作者所有。如权利方认为存在不当，请通过 GitHub Issue 联系，本人将在收到通知后第一时间处理下线。
"""

GH_ROBOTS = "User-agent: *\nDisallow: /\n"

LEAGUE_ORDER = ["传奇", "宗师", "精英", "钻石", "翡翠", "白金", "黄金", "白银", "青铜"]
CLASS_ORDER = ["R", "S", "A", "B", "C", "D"]
TIER_ORDER = ["T0", "T1", "T2", "T3", "T4"]


def _load_name_fixes() -> tuple[dict[str, str], dict[str, str]]:
    if NAME_FIXES_PATH.exists():
        doc = json.loads(NAME_FIXES_PATH.read_text(encoding="utf-8"))
        return dict(doc.get("en_fixes") or {}), dict(doc.get("zh_fixes") or {})
    return {}, {}


EN_FIXES, ZH_FIXES = _load_name_fixes()


def clean_en_name(s: str) -> str:
    s = (s or "").strip()
    if s in EN_FIXES:
        return EN_FIXES[s]
    for k, v in EN_FIXES.items():
        if s.lower() == k.lower():
            return v
    return s


def clean_zh_name(zh: str, db_zh: str) -> str:
    s = (zh or "").strip()
    if s in ZH_FIXES:
        s = ZH_FIXES[s]
    if s.startswith("．") or "大师工具车" in s or "大师车" in s:
        s = ""
    if not s and db_zh:
        d = db_zh.strip()
        if not (d.startswith("．") or "大师工具车" in d or "大师车" in d):
            s = ZH_FIXES.get(d, d)
    return s


# 精准每车最大星级覆盖表（兜底/校准游戏内特殊星级车，避免由当前星级反推最大星级）
MAX_STARS_OVERRIDES: dict[str, int] = {
    "ford_mustang_mach_e1400_3097": 5,
    "icona_vulcano_titanium_kill_3957": 5,
    "w_motors_lykan_hypersport_4083": 5,
    "glickenhaus_003s_003s_3534": 4,
    "exotic_rides_w70_w70_2633": 3,
    "lamborghini_autentica_autentica_3884": 5,
    "formula_e_gen_evo_fe_gen3_4082": 5,
    "lego_technic_aston_martin_3920": 5,
    "lego_technic_mclaren_senna_3846": 5,
    "lego_technic_ferrari_xx_k_3522": 5,
    "acura_nsx_gt3_evo_3585": 5,
    "renault_r_s_01_3571": 5,
    "ferrari_599xx_evo_3433": 5,
    "mclaren_gt_3432": 5,
    "porsche_718_cayman_gt4_718gt4_3415": 5,
    "brabham_bt62_bt62_3489": 5,
    "kepler_motion_3393": 5,
    "ats_automobili_corsa_rrturbo_rrturb0_3389": 5,
    "porsche_911_turbo_50_years_911_turbo_3495": 5,
    "bmw_m4_gt3_gt3_3665": 5,
    "aston_martin_db12_db12_3580": 5,
    "nissan_r390_gi_3627": 5,
    "lamborghini_huracan_sto_sto_3236": 5,
    "ford_gt_mkii_3198": 4,
    "aston_martin_valour_valour_3178": 5,
    "bentley_continental_gt_3330": 5,
    "ferrari_daytona_sp3_4073": 6,
    "de_tomaso_p900_3937": 6,
    "ferrari_296_gtb_296gtb_4009": 5,
    "lamborghini_huracan_3995": 5,
    "maserati_mc20_gt2_mc20gt2_3832": 5,
    "mercedes_benz_c_63_amg_dtm_c63_3773": 5,
    "art_machines_by_jannarelly_3749": 5,
    "audi_r8_coupe_vio_performan_kr8_3627": 5,
    "lexus_lfa_nurburgring_lfa_3612": 5,
    "porsche_911_gt_r_rennsport_911gt3_3546": 5,
    "mercedes_benz_mercedes_amg_3513": 5,
    "ares_sl_3377": 5,
    "arash_af8_falcon_edition_af8_3289": 5,
    "jaguar_xe_sv_project_8_project8_3289": 5,
    "toyota_gr_supr_2023_supra2023_3258": 5,
    "jaguar_xjr_15_xjr_15_3244": 5,
    "porsche_missiol_mission_r_3229": 5,
    "arash_afio_3109": 5,
    "maserati_mc12_mc12_3100": 5,
    "mercedes_benz_clk_gtr_clk_gtr_3083": 5,
    "donkervoort_d8_gto_individual_fifi_jl_2991": 5,
    "ferrari_f50_f50_2838": 5,
    "citroen_ds_survolt_ds_survolt_2796": 4,
    "renault_trezor_trezor_2757": 4,
    "jaguar_xkr_s_xkr_2700": 4,
    "mazda_rx_7_spirit_r_2689": 4,
}


def compute_max_stars(c: dict, g: dict | None) -> int:
    """为每辆车生成独立、静态的最大星级（3~6），不依赖运行时的当前星级反推。"""
    cid = c["id"]
    if cid in MAX_STARS_OVERRIDES:
        return MAX_STARS_OVERRIDES[cid]
    if g and g.get("maxed_stars") and g.get("stars") in (3, 4, 5, 6):
        return int(g["stars"])
    cls = c["class"]
    rank = int(c.get("max_rank") or 0)
    if cls in ("R", "S"):
        ms = 6
    elif cls == "A":
        ms = 6 if rank >= 4000 else 5
    elif cls == "B":
        ms = 6 if rank >= 3850 else (5 if rank >= 3250 else 4)
    elif cls == "C":
        ms = 6 if rank >= 4050 else (5 if rank >= 3000 else (4 if rank >= 2300 else 3))
    else:
        ms = 5 if rank >= 2800 else (4 if rank >= 1980 else 3)
    if g:
        ms = max(ms, int(g.get("stars") or 0), int(g.get("next_star") or 0))
    return min(6, max(3, ms))


def encode_thumb_webp(thumb_rel: str) -> str:
    """将车辆卡片缩略图压缩为轻量 WebP base64（约 1.8~2.5 KB/张）。"""
    if not thumb_rel:
        return ""
    p = DATA_DIR / thumb_rel
    if not p.exists():
        return ""
    try:
        im = Image.open(p).convert("RGB")
        im = im.resize((104, 60), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="WEBP", quality=76, method=4)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return "data:image/webp;base64," + b64
    except Exception:
        return ""


def build_payload(share_mode: bool = False) -> dict:
    tiers_data = json.loads(TIERS_CLEAN_PATH.read_text(encoding="utf-8"))
    garage_data = (
        json.loads(GARAGE_PATH.read_text(encoding="utf-8"))
        if GARAGE_PATH.exists()
        else {"garage": {}, "updated_at": ""}
    )
    gmap = garage_data.get("garage", {})
    sp_cars_raw = (
        (json.loads(STAR_SPECS_PATH.read_text(encoding="utf-8")).get("cars") or {})
        if STAR_SPECS_PATH.exists()
        else {}
    )

    cars_out = []
    for c in tiers_data["cars"]:
        cid = c["id"]
        en = clean_en_name(c["en_name"])
        zh = clean_zh_name(c.get("zh_name", ""), c.get("db_zh_name", ""))
        g = gmap.get(cid)

        raw_tags = []
        db_zh = c.get("db_zh_name") or ""
        if "大师车" in db_zh:
            raw_tags.append("大师车")
        if "大师工具车" in db_zh:
            raw_tags.append("工具车")
        if "紫喷" in db_zh:
            raw_tags.append("紫喷")
        elif "蓝喷" in db_zh:
            raw_tags.append("蓝喷")

        sp_c = sp_cars_raw.get(cid)
        ms = int(sp_c["ms"]) if (isinstance(sp_c, dict) and sp_c.get("ms") and 3 <= int(sp_c["ms"]) <= 6) else compute_max_stars(c, g)
        g_st = min(ms, int(g["stars"])) if g else 0
        g_max = bool((g["maxed_stars"] or g_st >= ms) and g["owned"]) if g else False

        rec = {
            "id": cid,
            "cls": c["class"],
            "brand": c.get("brand") or "",
            "country": c.get("country") or "",
            "en": en,
            "zh": zh,
            "rank": int(c.get("max_rank") or 0),
            "ms": ms,
            "lg": c["mp_league"],
            "lg_i": int(c["mp_league_idx"]),
            "mp_t": c["mp_tier"],
            "mp_s": float(c["mp_score"]) if c.get("mp_score") is not None else 0.0,
            "mp_v": int(c["mp_votes"]) if c.get("mp_votes") is not None else 0,
            "s_t": c.get("s_tier") or "",
            "s_s": float(c["s_score"]) if c.get("s_score") is not None else None,
            "s_v": int(c["s_votes"]) if c.get("s_votes") is not None else None,
            "tags": raw_tags,
            "img": encode_thumb_webp(c.get("thumb", "")),
            "g": (
                {
                    "own": False,
                    "rec": False,
                    "st": 0,
                    "max": False,
                    "gold": False,
                    "key": bool(g["is_key"]) if g else False,
                    "kunv": False,
                    "nbp": None,
                    "nst": None,
                    "wish": False,
                    "note": "",
                }
                if share_mode
                else {
                    "own": bool(g["owned"]) if g else False,
                    "rec": bool(g is not None),
                    "st": g_st,
                    "max": g_max,
                    "gold": False,
                    "key": bool(g["is_key"]) if g else False,
                    "kunv": bool(g.get("key_unverified")) if g else False,
                    "nbp": None if g_max else (g.get("next_bp") if g else None),
                    "nst": None if g_max else (g.get("next_star") if g else None),
                    "wish": False,
                    "note": "",
                }
            ),
        }
        cars_out.append(rec)

    by_lg: dict[str, list[dict]] = {}
    for c in cars_out:
        by_lg.setdefault(c["lg"], []).append(c)
    for lg, arr in by_lg.items():
        arr.sort(key=lambda x: (-x["mp_s"], -x["mp_v"], -x["rank"]))
        for i, c in enumerate(arr, 1):
            c["lg_rk"] = i
            c["lg_n"] = len(arr)

    by_cls: dict[str, list[dict]] = {}
    for c in cars_out:
        by_cls.setdefault(c["cls"], []).append(c)

    for cls, arr in by_cls.items():
        if cls == "S":
            arr.sort(key=lambda x: (-(x["s_s"] if x["s_s"] is not None else x["mp_s"]), -(x["s_v"] or 0), -x["rank"]))
            for i, c in enumerate(arr, 1):
                c["cls_rk"] = i
                c["cls_n"] = len(arr)
                c["cls_pwr"] = round(c["s_s"] if c["s_s"] is not None else c["mp_s"], 2)
        else:
            min_lg = min(c["lg_i"] for c in arr)
            for c in arr:
                lg_gap = c["lg_i"] - min_lg
                c["cls_pwr"] = round(c["mp_s"] - lg_gap * 1.35, 2)
            arr.sort(key=lambda x: (-x["cls_pwr"], -x["mp_s"], -x["rank"]))
            for i, c in enumerate(arr, 1):
                c["cls_rk"] = i
                c["cls_n"] = len(arr)

    seen_en: dict[str, str] = {}
    for c in cars_out:
        k = c["en"].lower()
        if k in seen_en:
            raise ValueError(f"Duplicate en name detected: {c['en']} ({seen_en[k]} vs {c['id']})")
        seen_en[k] = c["id"]

    gauntlet_data = (
        json.loads(GAUNTLET_PATH.read_text(encoding="utf-8"))
        if GAUNTLET_PATH.exists()
        else None
    )
    star_specs_compact = None
    if STAR_SPECS_PATH.exists():
        raw_sp = json.loads(STAR_SPECS_PATH.read_text(encoding="utf-8"))
        cars_sp = {}
        for cid, sp in (raw_sp.get("cars") or {}).items():
            sr = sp.get("star_ranks") or {}
            sb = sp.get("star_next_bp") or {}
            if sr or sb:
                entry = {}
                if sr:
                    entry["r"] = sr
                if sb:
                    entry["b"] = sb
                cars_sp[cid] = entry
        star_specs_compact = {
            "curves": raw_sp.get("rank_ratio_curves") or {},
            "bp_typ": raw_sp.get("bp_denom_typical") or {},
            "cars": cars_sp,
        }
    digit_tmpls = (
        json.loads(DIGIT_TMPL_PATH.read_text(encoding="utf-8"))
        if DIGIT_TMPL_PATH.exists()
        else None
    )

    return {
        "share_mode": share_mode,
        "updated_tiers": tiers_data.get("updated_at") or "",
        "updated_garage": "" if share_mode else (garage_data.get("updated_at") or ""),
        "leagues": LEAGUE_ORDER,
        "classes": CLASS_ORDER,
        "tiers": TIER_ORDER,
        "cars": cars_out,
        "gauntlet": gauntlet_data,
        "star_specs": star_specs_compact,
        "digit_tmpls": digit_tmpls,
    }


def assemble_html_template() -> str:
    """从分层 src/ 目录装配单文件离线 HTML 模板。"""
    shell = (SRC_DIR / "template" / "shell.html").read_text(encoding="utf-8")
    css = (SRC_DIR / "styles" / "app.css").read_text(encoding="utf-8")
    js_parts: list[str] = []
    for rel in JS_MODULE_ORDER:
        mod_path = SRC_DIR / rel
        if not mod_path.exists():
            raise FileNotFoundError(f"Missing JS module: {mod_path}")
        js_parts.append(f"// ===== MODULE: {rel} =====\n" + mod_path.read_text(encoding="utf-8"))
    app_js = "\n".join(js_parts)
    return shell.replace("__STYLE_CSS__", css).replace("__APP_JS__", app_js)


def main() -> None:
    OUT_HTML.parent.mkdir(parents=True, exist_ok=True)
    OUT_GH_DIR.mkdir(parents=True, exist_ok=True)
    template = assemble_html_template()
    for share_mode, out_path in [(False, OUT_HTML), (True, OUT_SHARE_HTML)]:
        payload = build_payload(share_mode=share_mode)
        data_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        html = template.replace("__DATA_JSON__", data_json)
        out_path.write_text(html, encoding="utf-8")
        kb = out_path.stat().st_size / 1024.0
        tag = "share" if share_mode else "personal"
        print(f"Built {tag:8s} dashboard -> {out_path} ({kb:.1f} KB, {len(payload['cars'])} cars)")
        if share_mode:
            (OUT_GH_DIR / "index.html").write_text(html, encoding="utf-8")
            (OUT_GH_DIR / ".nojekyll").write_text("", encoding="utf-8")
            (OUT_GH_DIR / "robots.txt").write_text(GH_ROBOTS, encoding="utf-8")
            (OUT_GH_DIR / "README.md").write_text(GH_README, encoding="utf-8")
            print(f"Built gh-pages bundle   -> {OUT_GH_DIR} (index.html, .nojekyll, robots.txt, README.md)")


if __name__ == "__main__":
    main()
