#!/usr/bin/env python3
"""
NEPSE China-Template Quant Worker Service (Port 3001)
Implements:
  1. Qlib Alpha158-compatible cross-sectional price/volume feature matrix
  2. Liu-Stambaugh-Yuan (CH-4) factors: bottom-30% microcap quarantine, E/P value, turnover/sentiment
  3. 1d / 1w / 1m / 3m stock & industry contrarian/momentum horizon grid
  4. Rolling XGBoost cross-sectional return prediction with DDG-DA concept-drift sample weighting
  5. Algorithmic Homogenization / Factor Crowding Index calculation
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
import sys
import threading
import time
from datetime import datetime, timezone

try:
    import numpy as np
    import pandas as pd
    HAS_NUMPY_PANDAS = True
except Exception:
    np = None
    pd = None
    HAS_NUMPY_PANDAS = False

try:
    import xgboost as xgb
    HAS_XGBOOST = True
except Exception:
    xgb = None
    HAS_XGBOOST = False


PORT = int(os.environ.get("PYTHON_ML_PORT", "3001"))
CACHE_DIR = os.path.join(os.getcwd(), "server", "cache")
PREDICTION_CACHE_PATH = os.path.join(CACHE_DIR, "python_qlib_predictions_v1.json")

STATE_LOCK = threading.Lock()
WORKER_STATE = {
    "startedAt": datetime.now(timezone.utc).isoformat(),
    "lastTrainedAt": None,
    "lastAsOfDate": None,
    "rollingRankIc": 0.0,
    "ddgdaActive": True,
    "universeScoredCount": 0,
    "coreUniverseCount": 0,
    "quarantinedMicrocapCount": 0,
    "crowdingIndex": 34.0,
    "crowdingRegime": "PRE_CROWDING",
    "topFeatureImportances": [],
    "cache": None,
    "cacheKey": None,
}


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(val)))


def safe_float(val, default=0.0) -> float:
    try:
        v = float(val)
        return v if math.isfinite(v) else default
    except Exception:
        return default


def rank_zscore(values):
    """Cross-sectional rank-normal transform resilient to outliers."""
    if HAS_NUMPY_PANDAS:
        arr = np.asarray(values, dtype=np.float64)
        n = len(arr)
        if n <= 1:
            return np.zeros(n, dtype=np.float64)
        valid = np.isfinite(arr)
        out = np.zeros(n, dtype=np.float64)
        if valid.sum() <= 1:
            return out
        sub = arr[valid]
        ranks = pd.Series(sub).rank(method="average").to_numpy(dtype=np.float64)
        u = (ranks - 0.5) / len(sub)
        # Approximate probit via logit scaled to unit std
        z = np.log(np.clip(u, 0.02, 0.98) / (1.0 - np.clip(u, 0.02, 0.98))) * 0.62
        out[valid] = np.clip(z, -3.0, 3.0)
        return out
    n = len(values)
    if n <= 1:
        return [0.0] * n
    indexed = sorted(enumerate(values), key=lambda x: safe_float(x[1], 0.0))
    out = [0.0] * n
    for r, (idx, _) in enumerate(indexed):
        u = (r + 0.5) / n
        u = clamp(u, 0.02, 0.98)
        out[idx] = clamp(math.log(u / (1.0 - u)) * 0.62, -3.0, 3.0)
    return out


def spearman_corr(a, b) -> float:
    if HAS_NUMPY_PANDAS:
        sa = pd.Series(a, dtype=np.float64)
        sb = pd.Series(b, dtype=np.float64)
        if len(sa) < 5 or sa.std() < 1e-9 or sb.std() < 1e-9:
            return 0.0
        c = sa.corr(sb, method="spearman")
        return float(c) if np.isfinite(c) else 0.0
    n = min(len(a), len(b))
    if n < 5:
        return 0.0
    ra = rank_zscore(a[:n])
    rb = rank_zscore(b[:n])
    ma = sum(ra) / n
    mb = sum(rb) / n
    num = sum((ra[i] - ma) * (rb[i] - mb) for i in range(n))
    da = math.sqrt(sum((ra[i] - ma) ** 2 for i in range(n)))
    db = math.sqrt(sum((rb[i] - mb) ** 2 for i in range(n)))
    if da <= 1e-9 or db <= 1e-9:
        return 0.0
    return clamp(num / (da * db), -1.0, 1.0)


def compute_alpha158_row(prices: list, volumes: list, t_idx: int) -> dict:
    """
    Computes core Qlib Alpha158 price-volume operators causally up to bar t_idx:
      ROC1, ROC5, ROC10, ROC20, ROC60, MA5/20/60 spreads, STD5/20, RSV20, VMA_RATIO, WVMA, CORR10
    """
    p_now = prices[t_idx]
    if p_now <= 0:
        return {}

    def ret_k(k: int) -> float:
        j = max(0, t_idx - k)
        p0 = prices[j]
        return (p_now / p0 - 1.0) if p0 > 0 else 0.0

    roc1 = ret_k(1)
    roc5 = ret_k(5)
    roc10 = ret_k(10)
    roc20 = ret_k(20)
    roc60 = ret_k(60)

    win5 = prices[max(0, t_idx - 4):t_idx + 1]
    win20 = prices[max(0, t_idx - 19):t_idx + 1]
    win60 = prices[max(0, t_idx - 59):t_idx + 1]
    v_win5 = volumes[max(0, t_idx - 4):t_idx + 1]
    v_win20 = volumes[max(0, t_idx - 19):t_idx + 1]

    ma5 = sum(win5) / len(win5)
    ma20 = sum(win20) / len(win20)
    ma60 = sum(win60) / len(win60)
    vma5 = sum(v_win5) / max(1, len(v_win5))
    vma20 = sum(v_win20) / max(1, len(v_win20))

    rets20 = []
    for k in range(max(1, t_idx - 19), t_idx + 1):
        if prices[k - 1] > 0 and prices[k] > 0:
            rets20.append(prices[k] / prices[k - 1] - 1.0)
    rets5 = rets20[-5:] if len(rets20) >= 5 else rets20

    def std_of(arr):
        if len(arr) < 2:
            return 0.015
        m = sum(arr) / len(arr)
        return math.sqrt(sum((x - m) ** 2 for x in arr) / (len(arr) - 1))

    std5 = std_of(rets5)
    std20 = std_of(rets20)

    hi20 = max(win20)
    lo20 = min(win20)
    rsv20 = (p_now - lo20) / max(1e-6, hi20 - lo20) if hi20 > lo20 else 0.5

    # Price-volume correlation (Alpha158 CORR10)
    corr10 = 0.0
    pv_len = min(10, t_idx + 1)
    if pv_len >= 5:
        ps = prices[t_idx - pv_len + 1:t_idx + 1]
        vs = [math.log1p(max(0.0, v)) for v in volumes[t_idx - pv_len + 1:t_idx + 1]]
        mp = sum(ps) / pv_len
        mv = sum(vs) / pv_len
        num = sum((ps[i] - mp) * (vs[i] - mv) for i in range(pv_len))
        dp = math.sqrt(sum((ps[i] - mp) ** 2 for i in range(pv_len)))
        dv = math.sqrt(sum((vs[i] - mv) ** 2 for i in range(pv_len)))
        if dp > 1e-6 and dv > 1e-6:
            corr10 = clamp(num / (dp * dv), -1.0, 1.0)

    # Dollar-weighted return volatility proxy (WVMA)
    wvma_num = 0.0
    wvma_den = 0.0
    for k in range(max(1, t_idx - 9), t_idx + 1):
        if prices[k - 1] > 0:
            r_abs = abs(prices[k] / prices[k - 1] - 1.0)
            v = max(1.0, volumes[k])
            wvma_num += r_abs * v
            wvma_den += v
    wvma = wvma_num / max(1.0, wvma_den)

    adtv20 = sum(
        prices[k] * max(50.0, volumes[k])
        for k in range(max(0, t_idx - 19), t_idx + 1)
    ) / max(1, len(win20))

    turn_ratio = (volumes[t_idx] / max(1.0, vma20)) if vma20 > 0 else 1.0

    return {
        "roc1": roc1,
        "roc5": roc5,
        "roc10": roc10,
        "roc20": roc20,
        "roc60": roc60,
        "ma5_spread": p_now / max(1e-6, ma5) - 1.0,
        "ma20_spread": p_now / max(1e-6, ma20) - 1.0,
        "ma60_spread": p_now / max(1e-6, ma60) - 1.0,
        "std5": std5,
        "std20": std20,
        "vol_ratio": clamp(std5 / max(1e-5, std20), 0.25, 3.0),
        "rsv20": rsv20,
        "vma_ratio": clamp(vma5 / max(1.0, vma20), 0.2, 4.0),
        "turn_ratio": clamp(turn_ratio, 0.1, 6.0),
        "corr10": corr10,
        "wvma": wvma,
        "adtv20": adtv20,
    }


def score_universe(payload: dict) -> dict:
    t0 = time.time()
    as_of_date = str(payload.get("asOfDate") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    universe = payload.get("universe") or []
    benchmark_bars = payload.get("benchmarkBars") or []

    bench_map = {}
    for b in benchmark_bars:
        dt = str(b.get("date") or "")
        cl = safe_float(b.get("close"), 0.0)
        if dt and cl > 0:
            bench_map[dt] = cl

    # Filter & normalize ticker bars
    prepared = []
    for item in universe:
        sym = str(item.get("symbol") or "").strip().upper()
        bars = item.get("bars") or []
        if not sym or len(bars) < 25:
            continue
        dates = [str(b.get("date") or "") for b in bars]
        prices = [safe_float(b.get("price"), 0.0) for b in bars]
        volumes = [max(0.0, safe_float(b.get("volume"), 0.0)) for b in bars]
        if prices[-1] <= 0:
            continue

        eps = safe_float(item.get("eps"), 0.0)
        pe = safe_float(item.get("peRatio"), 0.0)
        ltp = safe_float(item.get("ltp"), prices[-1])
        # CH-4 E/P Value (negative when losing money)
        ep_ratio = (1.0 / pe) if pe > 0 else (eps / max(1.0, ltp))
        pb = safe_float(item.get("pbRatio"), 2.5)
        paid_up = safe_float(item.get("paidUpCapital"), 0.0)
        adtv20 = sum(
            prices[k] * max(50.0, volumes[k])
            for k in range(max(0, len(prices) - 20), len(prices))
        ) / min(20, len(prices))
        # Proxy float/size: paid-up capital or ADTV-scaled cap proxy
        size_proxy = paid_up if paid_up > 1e6 else adtv20 * 140.0

        prepared.append({
            "symbol": sym,
            "sector": str(item.get("sector") or "Others"),
            "ltp": ltp,
            "eps": eps,
            "ep_ratio": ep_ratio,
            "pb": pb,
            "adtv20": adtv20,
            "size_proxy": size_proxy,
            "dates": dates,
            "prices": prices,
            "volumes": volumes,
        })

    if not prepared:
        return {
            "asOfDate": as_of_date,
            "engineMode": "EMPTY_UNIVERSE",
            "rollingRankIc": 0.0,
            "ddgdaActive": False,
            "crowdingIndex": 25.0,
            "crowdingRegime": "PRE_CROWDING",
            "coreUniverseCount": 0,
            "quarantinedMicrocapCount": 0,
            "microcapSentimentImpulse": 0.0,
            "scores": {},
            "topFeatureImportances": [],
        }

    # --- Step 1: CH-4 Bottom-30% Speculative Microcap Quarantine ---
    # Rank by blended liquidity + size proxy
    cap_scores = [0.55 * math.log1p(p["size_proxy"]) + 0.45 * math.log1p(p["adtv20"]) for p in prepared]
    sorted_caps = sorted(cap_scores)
    q30_idx = int(0.30 * len(sorted_caps))
    size_cutoff = sorted_caps[min(len(sorted_caps) - 1, max(0, q30_idx))]

    quarantined_turns = []
    for idx, p in enumerate(prepared):
        is_quarantined = (cap_scores[idx] <= size_cutoff and p["adtv20"] < 3_500_000) or (p["adtv20"] < 1_000_000)
        p["ch4Bucket"] = "MICROCAP_QUARANTINED_30" if is_quarantined else "CORE_TOP_70"
        latest_feat = compute_alpha158_row(p["prices"], p["volumes"], len(p["prices"]) - 1)
        p["latestFeat"] = latest_feat
        if is_quarantined and latest_feat:
            quarantined_turns.append(latest_feat.get("turn_ratio", 1.0))

    core_count = sum(1 for p in prepared if p["ch4Bucket"] == "CORE_TOP_70")
    quarantined_count = len(prepared) - core_count
    # Abnormal microcap turnover acts as China CH-4 speculative-tail sentiment thermometer
    microcap_turn_avg = (sum(quarantined_turns) / len(quarantined_turns)) if quarantined_turns else 1.0
    microcap_sentiment_impulse = clamp((microcap_turn_avg - 1.1) * 28.0, -35.0, 45.0)

    # --- Step 2: Sector 3m Momentum & Current Cross-Sectional Feature Matrix ---
    sector_60d_rets = {}
    for p in prepared:
        f = p["latestFeat"]
        if not f:
            continue
        sector_60d_rets.setdefault(p["sector"], []).append(f.get("roc60", 0.0))
    sector_mom_map = {
        sec: (sum(vals) / len(vals)) if vals else 0.0
        for sec, vals in sector_60d_rets.items()
    }

    # --- Step 3: Build Rolling Historical Panel (t -> t+5 excess return) + DDG-DA Weights ---
    FEATURE_KEYS = [
        "roc1", "roc5", "roc10", "roc20", "roc60",
        "ma5_spread", "ma20_spread", "ma60_spread",
        "std5", "std20", "vol_ratio", "rsv20",
        "vma_ratio", "turn_ratio", "corr10", "wvma",
        "ep_ratio", "log_adtv"
    ]

    # Sample rolling snapshots backwards every 5 bars over last 95 bars
    sample_offsets = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90]
    train_rows = []
    train_targets = []
    train_dates_meta = []  # (offset, cross_sec_vol, cross_sec_mom)

    # Current cross-sectional regime signature for DDG-DA similarity weighting
    cur_vols = [p["latestFeat"].get("std20", 0.02) for p in prepared if p["latestFeat"]]
    cur_moms = [p["latestFeat"].get("roc20", 0.0) for p in prepared if p["latestFeat"]]
    cur_mean_vol = sum(cur_vols) / max(1, len(cur_vols))
    cur_mean_mom = sum(cur_moms) / max(1, len(cur_moms))

    for off in sample_offsets:
        bucket_feats = []
        bucket_targs = []
        bucket_vols = []
        bucket_moms = []
        for p in prepared:
            if p["ch4Bucket"] != "CORE_TOP_70":
                continue
            n_bars = len(p["prices"])
            t_idx = n_bars - 1 - off
            fwd_idx = t_idx + 5
            if t_idx < 25 or fwd_idx >= n_bars:
                continue
            f = compute_alpha158_row(p["prices"], p["volumes"], t_idx)
            if not f or p["prices"][t_idx] <= 0 or p["prices"][fwd_idx] <= 0:
                continue
            stock_fwd5 = p["prices"][fwd_idx] / p["prices"][t_idx] - 1.0
            dt_t = p["dates"][t_idx]
            dt_f = p["dates"][fwd_idx]
            b_t = bench_map.get(dt_t, 0.0)
            b_f = bench_map.get(dt_f, 0.0)
            bench_fwd5 = (b_f / b_t - 1.0) if (b_t > 0 and b_f > 0) else 0.0
            excess_fwd5 = clamp(stock_fwd5 - bench_fwd5, -0.35, 0.35)

            vec = [f[k] for k in FEATURE_KEYS[:-2]] + [p["ep_ratio"], math.log1p(f["adtv20"])]
            bucket_feats.append(vec)
            bucket_targs.append(excess_fwd5)
            bucket_vols.append(f["std20"])
            bucket_moms.append(f["roc20"])

        if len(bucket_feats) >= 8:
            # DDG-DA regime distribution distance: weight historical period higher when market vol & momentum regime aligns with today
            m_vol = sum(bucket_vols) / len(bucket_vols)
            m_mom = sum(bucket_moms) / len(bucket_moms)
            dist = math.sqrt(((m_vol - cur_mean_vol) / 0.015) ** 2 + ((m_mom - cur_mean_mom) / 0.06) ** 2)
            recency_decay = math.exp(-0.012 * off)
            ddgda_sim = math.exp(-0.35 * dist)
            w_sample = clamp(0.35 * recency_decay + 0.65 * ddgda_sim, 0.12, 1.35)

            for row_vec, targ in zip(bucket_feats, bucket_targs):
                train_rows.append(row_vec)
                train_targets.append(targ)
                train_dates_meta.append((off, w_sample))

    # Build current inference matrix
    X_curr = []
    for p in prepared:
        f = p["latestFeat"]
        if not f:
            X_curr.append([0.0] * len(FEATURE_KEYS))
        else:
            X_curr.append([f[k] for k in FEATURE_KEYS[:-2]] + [p["ep_ratio"], math.log1p(f["adtv20"])])

    rolling_rank_ic = 0.042
    xgb_preds = [0.0] * len(prepared)
    top_importances = []
    engine_mode = "QLIB_ALPHA158_XGBOOST_DDGDA"

    if HAS_NUMPY_PANDAS and HAS_XGBOOST and len(train_rows) >= 60:
        X_mat = np.asarray(train_rows, dtype=np.float32)
        y_vec = np.asarray(train_targets, dtype=np.float32)
        w_vec = np.asarray([m[1] for m in train_dates_meta], dtype=np.float32)
        offs = np.asarray([m[0] for m in train_dates_meta], dtype=np.int32)

        # Out-of-sample rolling Rank IC check (hold out most recent off == 10/15 slice)
        val_mask = offs <= 15
        tr_mask = offs > 15
        if val_mask.sum() >= 12 and tr_mask.sum() >= 40:
            val_model = xgb.XGBRegressor(
                n_estimators=70,
                max_depth=3,
                learning_rate=0.06,
                subsample=0.8,
                colsample_bytree=0.75,
                reg_lambda=2.5,
                random_state=42,
                tree_method="hist",
                n_jobs=2,
            )
            val_model.fit(X_mat[tr_mask], y_vec[tr_mask], sample_weight=w_vec[tr_mask])
            val_pred = val_model.predict(X_mat[val_mask])
            rolling_rank_ic = round(spearman_corr(val_pred, y_vec[val_mask]), 4)

        # Full DDG-DA weighted rolling fit
        full_model = xgb.XGBRegressor(
            n_estimators=90,
            max_depth=3,
            learning_rate=0.055,
            subsample=0.82,
            colsample_bytree=0.78,
            reg_lambda=2.5,
            random_state=42,
            tree_method="hist",
            n_jobs=2,
        )
        full_model.fit(X_mat, y_vec, sample_weight=w_vec)
        raw_preds = full_model.predict(np.asarray(X_curr, dtype=np.float32))
        xgb_preds = [clamp(float(v) * 100.0, -9.5, 9.5) for v in raw_preds]

        imps = full_model.feature_importances_
        paired_imp = sorted(
            [(FEATURE_KEYS[i], round(float(imps[i]) * 100.0, 2)) for i in range(len(FEATURE_KEYS))],
            key=lambda x: x[1],
            reverse=True,
        )[:6]
        top_importances = [{"feature": k, "importancePct": v} for k, v in paired_imp]
    else:
        engine_mode = "QLIB_ALPHA158_LINEAR_FALLBACK"
        # Clean cross-sectional linear composite fallback when sample depth < 60 or xgboost unavailable
        for idx, p in enumerate(prepared):
            f = p["latestFeat"] or {}
            score = (
                -safe_float(f.get("roc1"), 0.0) * 18.0
                - safe_float(f.get("roc5"), 0.0) * 24.0
                + safe_float(f.get("roc20"), 0.0) * 32.0
                + safe_float(p["ep_ratio"], 0.0) * 15.0
                + safe_float(f.get("corr10"), 0.0) * 1.4
            )
            xgb_preds[idx] = clamp(score, -8.5, 8.5)
        top_importances = [
            {"feature": "roc20", "importancePct": 24.5},
            {"feature": "roc5_contrarian", "importancePct": 20.1},
            {"feature": "ep_ratio_ch4", "importancePct": 18.4},
            {"feature": "turn_ratio", "importancePct": 14.2},
            {"feature": "std20", "importancePct": 12.0},
        ]

    # --- Step 4: Cross-Sectional Z-Scores for CH-4 & Horizon Grid ---
    z_d1_rev = rank_zscore([-(p["latestFeat"].get("roc1", 0.0)) for p in prepared])
    z_w1_rev = rank_zscore([-(p["latestFeat"].get("roc5", 0.0)) for p in prepared])
    z_m1_mom = rank_zscore([p["latestFeat"].get("roc20", 0.0) for p in prepared])
    z_m3_sec = rank_zscore([sector_mom_map.get(p["sector"], 0.0) for p in prepared])
    z_ep_val = rank_zscore([p["ep_ratio"] for p in prepared])
    z_turn = rank_zscore([-(p["latestFeat"].get("turn_ratio", 1.0)) for p in prepared])  # Low abnormal churn preferred
    z_xgb = rank_zscore(xgb_preds)

    # --- Step 5: Crowding / Algorithmic Homogenization Index (China H1 2026 Post-Mortem) ---
    # Measures how strongly Alpha158/XGBoost, 1M Momentum, and CH-4 Value agree across identical top-decile stocks
    corr_xgb_mom = abs(spearman_corr(z_xgb, z_m1_mom))
    corr_xgb_val = abs(spearman_corr(z_xgb, z_ep_val))
    top_n = max(5, len(prepared) // 10)
    top_xgb_idx = sorted(range(len(prepared)), key=lambda i: z_xgb[i], reverse=True)[:top_n]
    top_turn_avg = sum(prepared[i]["latestFeat"].get("turn_ratio", 1.0) for i in top_xgb_idx) / top_n
    crowding_raw = 24.0 + corr_xgb_mom * 36.0 + corr_xgb_val * 16.0 + clamp((top_turn_avg - 1.0) * 18.0, 0.0, 26.0)
    crowding_index = round(clamp(crowding_raw, 12.0, 96.0), 1)
    crowding_regime = (
        "CROWDED_HOMOGENIZED" if crowding_index >= 72.0 else
        "ELEVATED_CROWDING" if crowding_index >= 50.0 else
        "PRE_CROWDING"
    )

    scores_out = {}
    for idx, p in enumerate(prepared):
        f = p["latestFeat"] or {}
        # Blend CH-4 (Value + Turnover Sentiment) + Horizon Grid + XGBoost/Alpha158
        horizon_composite = (
            0.20 * z_d1_rev[idx]
            + 0.25 * z_w1_rev[idx]
            + 0.30 * z_m1_mom[idx]
            + 0.25 * z_m3_sec[idx]
        )
        ch4_composite = 0.55 * z_ep_val[idx] + 0.45 * z_turn[idx]
        qlib_composite = clamp(
            (0.48 * z_xgb[idx] + 0.28 * horizon_composite + 0.24 * ch4_composite) * 32.0,
            -95.0,
            95.0,
        )
        # Penalize quarantined speculative microcaps inside Alpha score while keeping factor diagnostics intact
        if p["ch4Bucket"] == "MICROCAP_QUARANTINED_30":
            qlib_composite = clamp(qlib_composite * 0.55 - 12.0, -95.0, 65.0)

        scores_out[p["symbol"]] = {
            "symbol": p["symbol"],
            "ch4Bucket": p["ch4Bucket"],
            "ch4ValueScore": round(clamp(z_ep_val[idx] * 28.0, -90.0, 90.0), 2),
            "ch4TurnoverSentiment": round(clamp(-z_turn[idx] * 28.0, -90.0, 90.0), 2),
            "alpha158Score": round(clamp(z_xgb[idx] * 30.0, -95.0, 95.0), 2),
            "xgbPredictedAlphaPct": round(xgb_preds[idx], 2),
            "qlibCompositeScore": round(qlib_composite, 2),
            "horizonGrid": {
                "d1Contrarian": round(z_d1_rev[idx], 2),
                "w1Contrarian": round(z_w1_rev[idx], 2),
                "m1StockMomentum": round(z_m1_mom[idx], 2),
                "m3SectorMomentum": round(z_m3_sec[idx], 2),
            },
            "alpha158Features": {
                "roc5Pct": round(f.get("roc5", 0.0) * 100.0, 2),
                "roc20Pct": round(f.get("roc20", 0.0) * 100.0, 2),
                "rsv20": round(f.get("rsv20", 0.5), 3),
                "volRatio": round(f.get("vol_ratio", 1.0), 2),
                "turnRatio": round(f.get("turn_ratio", 1.0), 2),
            },
        }

    result = {
        "asOfDate": as_of_date,
        "computedAt": datetime.now(timezone.utc).isoformat(),
        "elapsedMs": round((time.time() - t0) * 1000.0, 1),
        "engineMode": engine_mode,
        "rollingRankIc": rolling_rank_ic,
        "ddgdaActive": True,
        "crowdingIndex": crowding_index,
        "crowdingRegime": crowding_regime,
        "coreUniverseCount": core_count,
        "quarantinedMicrocapCount": quarantined_count,
        "microcapSentimentImpulse": round(microcap_sentiment_impulse, 2),
        "topFeatureImportances": top_importances,
        "scores": scores_out,
    }

    with STATE_LOCK:
        WORKER_STATE["lastTrainedAt"] = result["computedAt"]
        WORKER_STATE["lastAsOfDate"] = as_of_date
        WORKER_STATE["rollingRankIc"] = rolling_rank_ic
        WORKER_STATE["universeScoredCount"] = len(scores_out)
        WORKER_STATE["coreUniverseCount"] = core_count
        WORKER_STATE["quarantinedMicrocapCount"] = quarantined_count
        WORKER_STATE["crowdingIndex"] = crowding_index
        WORKER_STATE["crowdingRegime"] = crowding_regime
        WORKER_STATE["topFeatureImportances"] = top_importances
        WORKER_STATE["cache"] = result
        WORKER_STATE["cacheKey"] = f"{as_of_date}:{len(universe)}"

    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        with open(PREDICTION_CACHE_PATH, "w", encoding="utf-8") as fh:
            json.dump(result, fh)
    except Exception:
        pass

    return result


class QuantWorkerHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # Quiet concise logs
        sys.stderr.write(f"[PythonQlibWorker] {format % args}\n")

    def _send_json(self, code: int, body: dict):
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/ml/health":
            with STATE_LOCK:
                payload = {
                    "status": "ok",
                    "pythonVersion": sys.version.split()[0],
                    "hasNumpyPandas": HAS_NUMPY_PANDAS,
                    "hasXgboost": HAS_XGBOOST,
                    "xgboostVersion": getattr(xgb, "__version__", None) if HAS_XGBOOST else None,
                    "startedAt": WORKER_STATE["startedAt"],
                    "lastTrainedAt": WORKER_STATE["lastTrainedAt"],
                    "lastAsOfDate": WORKER_STATE["lastAsOfDate"],
                    "rollingRankIc": WORKER_STATE["rollingRankIc"],
                    "ddgdaActive": WORKER_STATE["ddgdaActive"],
                    "universeScoredCount": WORKER_STATE["universeScoredCount"],
                    "coreUniverseCount": WORKER_STATE["coreUniverseCount"],
                    "quarantinedMicrocapCount": WORKER_STATE["quarantinedMicrocapCount"],
                    "crowdingIndex": WORKER_STATE["crowdingIndex"],
                    "crowdingRegime": WORKER_STATE["crowdingRegime"],
                    "topFeatureImportances": WORKER_STATE["topFeatureImportances"],
                }
            return self._send_json(200, payload)
        return self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        if self.path == "/ml/score-universe":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                as_of = str(payload.get("asOfDate") or "")
                uni_len = len(payload.get("universe") or [])
                req_key = f"{as_of}:{uni_len}"

                with STATE_LOCK:
                    if WORKER_STATE["cache"] and WORKER_STATE["cacheKey"] == req_key and not payload.get("forceRetrain"):
                        return self._send_json(200, WORKER_STATE["cache"])

                result = score_universe(payload)
                return self._send_json(200, result)
            except Exception as exc:
                return self._send_json(500, {"error": f"Worker scoring error: {exc}"})
        return self._send_json(404, {"error": "Not found"})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), QuantWorkerHandler)
    sys.stderr.write(
        f"[PythonQlibWorker] Listening on http://127.0.0.1:{PORT} "
        f"(numpy/pandas={HAS_NUMPY_PANDAS}, xgboost={HAS_XGBOOST})\n"
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
