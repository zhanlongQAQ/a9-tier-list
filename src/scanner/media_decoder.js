// [Layer: Scanner L1 - Media I/O, Abort Control, Tesseract Worker & Edge HEVC->H.264 WASM Transcode]
function iosTriggerAbort() {
  iosScanState.aborted = true;
  for (const fn of Array.from(iosScanState.abortListeners)) {
    try { fn(); } catch {}
  }
  iosScanState.abortListeners.clear();
}

function iosRegisterAbortListener(fn) {
  if (typeof fn !== "function") return () => {};
  iosScanState.abortListeners.add(fn);
  return () => { iosScanState.abortListeners.delete(fn); };
}

function iosTerminateOcrWorker() {
  const w = iosScanState.ocrWorker;
  iosScanState.ocrWorker = null;
  if (w && typeof w.terminate === "function") {
    try { w.terminate(); } catch {}
  }
}

function iosRaceTimeoutOrAbort(promise, ms, errMsg) {
  if (iosScanState.aborted) return Promise.reject(new Error("aborted"));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      iosScanState.abortListeners.delete(onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(errMsg || "timeout"));
    }, ms);
    iosScanState.abortListeners.add(onAbort);
    Promise.resolve(promise).then(
      v => { if (!settled) { settled = true; cleanup(); resolve(v); } },
      e => { if (!settled) { settled = true; cleanup(); reject(e); } }
    );
  });
}


function iosLoadScript(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error("script_timeout")); }
    }, timeoutMs);
    s.src = url;
    s.async = true;
    s.onload = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
    s.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error("script_load_failed")); } };
    document.head.appendChild(s);
  });
}

async function iosEnsureOcrWorker(onStatus) {
  if (iosScanState.aborted) return null;
  if (iosScanState.ocrWorker) return iosScanState.ocrWorker;
  if (iosScanState.ocrOffline) return null;
  if (!window.Tesseract) {
    onStatus("首次识图：正在按需加载英文车名 OCR 引擎（约 2MB，仅首次加载）...");
    const urls = [
      "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js",
      "https://unpkg.com/tesseract.js@5/dist/tesseract.min.js",
    ];
    let loaded = false;
    for (const u of urls) {
      if (iosScanState.aborted) return null;
      try { await iosRaceTimeoutOrAbort(iosLoadScript(u, 10000), 10500, "script_timeout"); if (window.Tesseract) { loaded = true; break; } } catch {}
    }
    if (!loaded) {
      if (!iosScanState.aborted) iosScanState.ocrOffline = true;
      return null;
    }
  }
  if (iosScanState.aborted) return null;
  try {
    onStatus("正在初始化车名识别模型（纯本地运行，不上传任何图片）...");
    const worker = await iosRaceTimeoutOrAbort(window.Tesseract.createWorker("eng"), 20000, "ocr_init_timeout");
    if (iosScanState.aborted) { try { worker.terminate(); } catch {} return null; }
    await iosRaceTimeoutOrAbort(worker.setParameters({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789:-/. ",
    }), 5000, "ocr_param_timeout");
    iosScanState.ocrWorker = worker;
    return worker;
  } catch {
    if (!iosScanState.aborted) iosScanState.ocrOffline = true;
    return null;
  }
}


async function iosExtractImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const maxW = 1440;
    const scale = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
    const W = Math.round(img.naturalWidth * scale);
    const H = Math.round(img.naturalHeight * scale);
    const cvs = document.createElement("canvas");
    cvs.width = W; cvs.height = H;
    const ctx = cvs.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const id = ctx.getImageData(0, 0, W, H);
    return [{ label: file.name, rgba: id.data, W, H }];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function iosBuildVideoSampleTimes(dur) {
  const d = Number(dur) || 0;
  if (d <= 0) return [];
  if (d <= 0.4) return [Math.max(0, Math.min(d * 0.5, d - 0.02))];
  // 35s 快速录屏按 ~5.5fps(0.18s) 采样减少跳页，90s 长录屏上限 260 帧；流式处理只占 ~5MB 内存
  const step = Math.max(0.18, d / 260);
  const t0 = Math.min(0.15, d * 0.15);
  const tEnd = Math.max(t0, d - 0.08);
  const times = [];
  for (let t = t0; t <= tEnd + 1e-6; t += step) times.push(Number(t.toFixed(3)));
  if (!times.length) times.push(Math.max(0, d * 0.5));
  return times;
}


function iosSeekVideoSafe(video, targetTime, timeoutMs = 2200) {
  if (iosScanState.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    if (video.readyState >= 2 && Math.abs((video.currentTime || 0) - targetTime) < 0.025) {
      resolve(true);
      return;
    }
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      iosScanState.abortListeners.delete(onAbort);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onErr);
      resolve(ok);
    };
    const onSeeked = () => finish(true);
    const onErr = () => finish(false);
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    iosScanState.abortListeners.add(onAbort);
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onErr, { once: true });
    try {
      video.currentTime = targetTime;
    } catch {
      finish(false);
    }
  });
}

function iosSmallFrameMean(sm) {
  let sum = 0;
  for (let i = 0; i < sm.length; i += 4) sum += sm[i] + sm[i + 1] + sm[i + 2];
  return sum / Math.max(1, (sm.length / 4) * 3);
}

async function iosRecognizeCanvasSafe(worker, canvas, timeoutMs = 8000, psm) {
  if (!worker || iosScanState.aborted) return "";
  try {
    if (psm && typeof worker.setParameters === "function" && worker.__lastPsm !== psm) {
      await iosRaceTimeoutOrAbort(worker.setParameters({ tessedit_pageseg_mode: String(psm) }), 2500, "ocr_psm_timeout");
      worker.__lastPsm = psm;
    }
    const res = await iosRaceTimeoutOrAbort(worker.recognize(canvas), timeoutMs, "ocr_timeout");
    return String(res?.data?.text || "").replace(/\s+/g, " ").trim();
  } catch (err) {
    // 发生超时或用户取消时立即终止卡死的 OCR worker，防止后台挂死
    iosTerminateOcrWorker();
    if (err && err.message === "aborted") throw err;
    return "";
  }
}


async function iosProcessFrameRGBA(fr, worker, byCar, unmatched, counters, nameCache, mergeDupes) {
  const rawBoxes = iosDetectCardBoxes(fr.rgba, fr.W, fr.H);
  counters.frames++;
  if (!rawBoxes.length) {
    counters.nonGarageFrames++;
    return 0;
  }
  const boxes = iosSortBoxesColumnMajor(rawBoxes);
  const slotEntries = [];

  for (const [x1, y1, x2, y2] of boxes) {
    if (iosScanState.aborted) break;
    counters.cards++;
    const cardImg = iosCropRGBA(fr.rgba, fr.W, fr.H, x1, y1, x2, y2);
    const vis = iosAnalyzeCardVisuals(cardImg);
    const rk = iosReadRankFromRGBA(cardImg, vis.isGold);
    const bp = iosReadBpFromRGBA(cardImg);
    const isExactMax = Boolean(vis.isGold || vis.isMaxBadge);

    const matchEv = { visStars: vis.visStars, bpReq: bp.req, promoBlocked: vis.promoBlocked };
    let rawName = "";
    let bestMatch = { car: null, suggestedCar: null, conf: 0, ambiguous: false, gap: 0, candidates: [], reason: "" };
    const cacheSig = iosBuildCardCacheSig(cardImg, vis, rk, bp);
    const cached = (!iosScanState.disableOcrCache && nameCache) ? iosFindCachedNameMatch(cacheSig, nameCache) : null;
    let cacheAccepted = false;
    if (cached && cached.match && cached.match.car && cached.match.conf >= 0.88 && cached.rawName) {
      // 安全缓存仅在全库无同分候选且双指纹高纹理高相关(corr>=0.96, MAD<8.5)时才允许复验复用，避免跳过当帧 OCR 吞掉撞分异车
      const reMatch = iosMatchCarName(cached.rawName, "", rk.max, isExactMax, matchEv);
      if (reMatch.car && !reMatch.ambiguous && reMatch.car.id === cached.match.car.id && reMatch.conf >= 0.88 && iosRankConsistentWithCar(reMatch.car, rk.max, vis.isGold) && !iosRankStateHasOtherCandidates(reMatch.car, cacheSig.ev)) {
        bestMatch = reMatch;
        rawName = cached.rawName;
        cacheAccepted = true;
        counters.cacheHits = (counters.cacheHits || 0) + 1;
      }
    }
    if (!cacheAccepted) {
      const activeWorker = iosScanState.ocrWorker || worker;
      if (activeWorker) {
        // 默认使用 PSM 6（兼顾单行与双行车名，避免 Tesseract.js 在 CHALLENGER\nSRT8 等双行名上用 PSM 7 失效）
        const c3 = iosPrepNameCanvas(cardImg, 3, false);
        const tOcr1 = Date.now();
        const t3 = await iosRecognizeCanvasSafe(activeWorker, c3, 8000, "6");
        counters.ocrCalls = (counters.ocrCalls || 0) + 1;
        counters.ocrMs = (counters.ocrMs || 0) + (Date.now() - tOcr1);
        if (iosScanState.aborted) break;
        const m3 = iosMatchCarName(t3, "", rk.max, isExactMax, matchEv);
        if (t3) rawName = t3;
        if (m3.car || m3.ambiguous) bestMatch = m3;
        // 金车/满星车若满改分全库唯一（±4分内无撞分），优先直接精确命中，大幅提升微信压缩模糊视频召回率与速度
        if (isExactMax && (!bestMatch.car || bestMatch.conf < 0.85 || bestMatch.ambiguous)) {
          const mExact = iosMatchByExactMaxRank(rk.max, rawName, bestMatch);
          if (mExact) bestMatch = mExact;
        }
        if (!bestMatch.car || bestMatch.conf < 0.85 || bestMatch.ambiguous) {
          const w2 = iosScanState.ocrWorker || worker;
          if (w2 && !iosScanState.aborted) {
            const c5 = iosPrepNameCanvas(cardImg, 4, true);
            const tOcr2 = Date.now();
            const t5 = await iosRecognizeCanvasSafe(w2, c5, 8000, "6");
            counters.ocrCalls = (counters.ocrCalls || 0) + 1;
            counters.ocrMs = (counters.ocrMs || 0) + (Date.now() - tOcr2);
            if (iosScanState.aborted) break;
            const m5 = iosMatchCarName(t5, "", rk.max, isExactMax, matchEv);
            let pickM = m5, pickTxt = t5;
            if (t5 && t3 && !t5.toLowerCase().includes(t3.toLowerCase())) {
              const mCombo = iosMatchCarName(`${t5} ${t3}`, "", rk.max, isExactMax, matchEv);
              if (mCombo.car && (!pickM.car || mCombo.conf > pickM.conf)) {
                pickM = mCombo;
                pickTxt = `${t5} ${t3}`;
              }
            }
            if ((pickM.car && (!bestMatch.car || pickM.conf > bestMatch.conf)) || (!bestMatch.car && pickM.ambiguous && !bestMatch.ambiguous)) {
              bestMatch = pickM;
              if (pickTxt) rawName = pickTxt;
            } else if (!rawName && pickTxt) {
              rawName = pickTxt;
            }
            if (isExactMax && (!bestMatch.car || bestMatch.conf < 0.85 || bestMatch.ambiguous)) {
              const mExact2 = iosMatchByExactMaxRank(rk.max, rawName, bestMatch);
              if (mExact2) bestMatch = mExact2;
            }
          }
        }
        if (nameCache && bestMatch.car && !bestMatch.ambiguous && !bestMatch.exactRankOnly && bestMatch.conf >= 0.88 && iosRankConsistentWithCar(bestMatch.car, rk.max, vis.isGold)) {
          nameCache.push({ nameFp: cacheSig.nameFp, artFp: cacheSig.artFp, ev: cacheSig.ev, match: bestMatch, rawName });
          if (nameCache.length > 96) nameCache.shift();
        }
      } else if (isExactMax) {
        const mExactOff = iosMatchByExactMaxRank(rk.max, "", bestMatch);
        if (mExactOff) bestMatch = mExactOff;
      }
    }
    slotEntries.push({ cardImg, vis, rk, bp, isExactMax, rawName, bestMatch, cacheSig });
  }

  // 统一委托给 L3 融合决策引擎（列序夹逼 → 全库逐星精确表反查 → 孤立单卡护栏）
  iosResolveFrameSlots(slotEntries);

  for (let slotIdx = 0; slotIdx < slotEntries.length; slotIdx++) {
    const s = slotEntries[slotIdx];
    const obs = iosEvaluateCardObservation(s.bestMatch, s.vis, s.rk, s.bp, s.rawName, iosCardToThumbDataUrl(s.cardImg));
    counters.obsSeq = (counters.obsSeq || 0) + 1;
    obs.obsId = `obs_f${counters.frames}_s${slotIdx + 1}_${counters.obsSeq}`;
    obs.sourceLabel = fr.label || `frame#${counters.frames}`;
    obs._artFp = s.cacheSig ? s.cacheSig.artFp : null;
    if (obs.car) {
      if (byCar.has(obs.car.id)) {
        const prevM = byCar.get(obs.car.id);
        const mConflict = iosCheckMatchedMergeConflict(prevM, obs);
        if (mConflict.conflicted) {
          // matched->matched 存在实质冲突：绝不静默吞掉，原条目降为待核对，冲突观测保留在可审查列表并有界去重
          counters.matchedConflicts = (counters.matchedConflicts || 0) + 1;
          prevM.checked = false;
          prevM.needsReview = true;
          if (!String(prevM.starNote || "").includes("同车ID冲突")) {
            prevM.starNote = `⚠️ 检测到同车ID冲突观测（${mConflict.reasonText}），请人工核对（原：${prevM.starNote || ""}）`;
          }
          const conflictObs = Object.assign({}, obs, {
            uid: `mconf_${obs.obsId}`,
            id: "",
            car: null,
            suggestedCar: prevM.car,
            candidates: obs.candidates && obs.candidates.length ? obs.candidates : [{ car: prevM.car, score: obs.matchConf || 0.7 }],
            ambiguous: true,
            checked: false,
            needsReview: true,
            conflictWithUid: prevM.uid,
            starNote: `⚠️ 与已匹配 ${prevM.car.en} 冲突（${mConflict.reasonText}），已保留供人工核查`,
          });
          const cDup = iosFindSameUnmatchedCard(conflictObs, s.cacheSig, unmatched);
          if (!cDup) {
            unmatched.push(conflictObs);
          } else if (Array.isArray(mergeDupes)) {
            iosArchiveDupeBounded(mergeDupes, {
              obsId: conflictObs.obsId,
              item: conflictObs,
              matchedCar: prevM.car,
              targetUid: cDup.match.uid,
              targetLabel: `冲突观测 (${prevM.car.en})`,
              path: "unmatched_merge",
              proofCode: cDup.proofCode,
              proof: cDup.proofText,
            }, counters);
          }
        } else {
          counters.matchedFrameMerges = (counters.matchedFrameMerges || 0) + 1;
          const bestM = iosMergeBestObs(prevM, obs);
          bestM._mergedCount = (prevM._mergedCount || 1) + 1;
          byCar.set(obs.car.id, bestM);
        }
      } else {
        obs._mergedCount = 1;
        byCar.set(obs.car.id, obs);
      }
    } else {
      // 路径 1 去重：统一身份判定；确证重复不再静默丢弃，而是有界归档到 mergeDupes 支持核查与一键恢复
      const dupHit = iosFindSameUnmatchedCard(obs, s.cacheSig, unmatched);
      if (!dupHit) {
        unmatched.push(obs);
      } else if (Array.isArray(mergeDupes)) {
        const tgt = dupHit.match;
        iosArchiveDupeBounded(mergeDupes, {
          obsId: obs.obsId,
          item: obs,
          matchedCar: tgt.suggestedCar || null,
          targetUid: tgt.uid,
          targetLabel: tgt.suggestedCar ? `待确认候选 [${tgt.suggestedCar.cls}] ${tgt.suggestedCar.en}` : `待确认观测 (${tgt.rawName || tgt.obsId || tgt.uid})`,
          path: "unmatched_merge",
          proofCode: dupHit.proofCode,
          proof: dupHit.proofText,
        }, counters);
      }
    }
  }
  return boxes.length;
}

let _iosFfmpegBlobCache = null;

async function iosFetchToBlobUrl(urls, mime, onPct, expectedBytes) {
  let lastErr = null;
  for (const url of urls) {
    if (iosScanState.aborted) throw new Error("scan_aborted");
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const unreg = ctrl ? iosRegisterAbortListener(() => { try { ctrl.abort(); } catch {} }) : () => {};
    try {
      const resp = await iosRaceTimeoutOrAbort(
        fetch(url, ctrl ? { signal: ctrl.signal } : undefined),
        60000,
        "HEVC 软解引擎下载超时"
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const total = Number(resp.headers && resp.headers.get("content-length")) || expectedBytes || 0;
      if (resp.body && typeof resp.body.getReader === "function") {
        const reader = resp.body.getReader();
        const chunks = [];
        let got = 0;
        while (true) {
          if (iosScanState.aborted) { try { reader.cancel(); } catch {} throw new Error("scan_aborted"); }
          const { done, value } = await iosRaceTimeoutOrAbort(reader.read(), 25000, "HEVC 软解引擎数据流中断");
          if (done) break;
          chunks.push(value);
          got += value.byteLength;
          if (onPct && total > 0) onPct(Math.min(99, Math.round((got / total) * 100)));
        }
        return URL.createObjectURL(new Blob(chunks, { type: mime }));
      }
      const buf = await resp.arrayBuffer();
      return URL.createObjectURL(new Blob([buf], { type: mime }));
    } catch (e) {
      lastErr = e;
      if (iosScanState.aborted) throw e;
    } finally {
      unreg();
    }
  }
  throw lastErr || new Error("下载失败");
}

async function iosEnsureFfmpegCoreUrls(onPct) {
  if (_iosFfmpegBlobCache) return _iosFfmpegBlobCache;
  const jsUrls = [
    "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js",
    "https://fastly.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js",
    "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js",
  ];
  const wasmUrls = [
    "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm",
    "https://fastly.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm",
    "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm",
  ];
  const coreURL = await iosFetchToBlobUrl(jsUrls, "text/javascript", null, 115000);
  const wasmURL = await iosFetchToBlobUrl(wasmUrls, "application/wasm", onPct, 32129114);
  _iosFfmpegBlobCache = { coreURL, wasmURL };
  return _iosFfmpegBlobCache;
}

async function iosDecodeVideoViaFfmpegWasm(file, durHint, onProgress, onFrame) {
  if (iosScanState._mockHevcDecoder) {
    return await iosScanState._mockHevcDecoder(file, durHint, onProgress, onFrame);
  }
  if (typeof Worker === "undefined" || typeof fetch === "undefined") {
    throw new Error("该录屏为 iPhone HEVC (H.265) 编码，当前电脑浏览器缺少 HEVC 解码器。建议直接用手机浏览器打开本页导入，或转为 H.264 MP4 / 传截图。");
  }
  onProgress(0, durHint || 1, 0, "hevc_load", "检测到 HEVC (H.265) 录屏，正在按需加载软解引擎（约 31MB，仅首次下载，浏览器会自动缓存）...");
  let coreUrls;
  try {
    coreUrls = await iosEnsureFfmpegCoreUrls(pct => {
      onProgress(0, durHint || 1, 0, "hevc_load", `检测到电脑端不支持 H.265，正在下载 HEVC 软解引擎 (${pct}%)...`);
    });
  } catch (e) {
    if (iosScanState.aborted) throw e;
    const detail = e && e.message ? e.message : String(e || "unknown");
    throw new Error(`当前浏览器不支持该录屏的 iPhone HEVC (H.265) 编码，且未能加载在线软解引擎（${detail}）。请检查网络，或直接用手机浏览器打开本页 / 转为 H.264 MP4 / 传截图。`);
  }
  if (iosScanState.aborted) return;

  // 在单线程 Blob Worker 中用 libx264 ultrafast 将 HEVC 极速转码为 Edge/Chrome 原生可读的 H.264 MP4
  // （避开 @ffmpeg/core@0.12.6 的 mjpeg 多帧编码器卡死 Bug，35s 录屏实测仅需 ~5 秒且内存极小）
  const targetFps = durHint > 0 ? Math.min(3.2, Math.max(2.0, 180 / durHint)) : 3.0;
  const workerSrc = `
    self.onmessage = async function(ev) {
      const { coreURL, wasmURL, fileBuf, fps } = ev.data;
      let core = null;
      const errTail = [];
      try {
        importScripts(coreURL);
        const mainScriptUrlOrBlob = coreURL + "#" + btoa(JSON.stringify({ wasmURL }));
        core = await self.createFFmpegCore({ mainScriptUrlOrBlob });
        if (typeof core.setLogger === "function") {
          core.setLogger(l => {
            if (l && l.message) {
              errTail.push(l.message);
              if (errTail.length > 8) errTail.shift();
            }
          });
        }
        if (typeof core.setProgress === "function") {
          core.setProgress(p => {
            if (p && typeof p.progress === "number") self.postMessage({ type: "prog", progress: Math.max(0, Math.min(1, p.progress)) });
          });
        }
        core.FS.writeFile("/input.mp4", new Uint8Array(fileBuf));
        const ret = core.exec(
          "-nostdin", "-y", "-i", "/input.mp4", "-an",
          "-vf", "fps=" + fps.toFixed(2) + ",scale='min(1568,iw)':-2",
          "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-g", "6",
          "-pix_fmt", "yuv420p", "-movflags", "+faststart",
          "/out.mp4"
        );
        const hasOut = core.FS.readdir("/").includes("out.mp4");
        const outBytes = hasOut ? core.FS.readFile("/out.mp4") : new Uint8Array(0);
        try { core.FS.unlink("/input.mp4"); } catch {}
        try { if (hasOut) core.FS.unlink("/out.mp4"); } catch {}
        try { core.reset(); } catch {}
        if (!outBytes.byteLength) {
          throw new Error("ffmpeg_ret_" + ret + (errTail.length ? ": " + errTail.slice(-2).join(" | ") : ""));
        }
        self.postMessage({ type: "done_mp4", mp4: outBytes }, [outBytes.buffer]);
      } catch (err) {
        self.postMessage({ type: "err", message: String(err && err.message ? err.message : err) });
      }
    };
  `;
  const wBlobUrl = URL.createObjectURL(new Blob([workerSrc], { type: "text/javascript" }));
  let ffWorker = null;
  const unregAbort = iosRegisterAbortListener(() => {
    try { if (ffWorker) ffWorker.terminate(); } catch {}
    ffWorker = null;
  });

  let h264Bytes = null;
  try {
    onProgress(0, durHint || 1, 0, "hevc_decode", `正在本地极速转码 HEVC → H.264（${file.name}，约需 5~15 秒）...`);
    const fileBuf = await file.arrayBuffer();
    if (iosScanState.aborted) return;

    ffWorker = new Worker(wBlobUrl);
    h264Bytes = await iosRaceTimeoutOrAbort(new Promise((resolve, reject) => {
      ffWorker.onmessage = (ev) => {
        const d = ev.data || {};
        if (d.type === "prog") {
          const p = Math.round((d.progress || 0) * 100);
          onProgress((durHint || 1) * (d.progress || 0) * 0.35, durHint || 1, 0, "hevc_decode", `正在本地转码 HEVC → H.264 (${p}%)...`);
        } else if (d.type === "done_mp4") {
          resolve(d.mp4 || null);
        } else if (d.type === "err") {
          reject(new Error(d.message || "hevc_wasm_decode_failed"));
        }
      };
      ffWorker.onerror = (err) => reject(new Error(err && err.message ? err.message : "hevc_worker_error"));
      ffWorker.postMessage({ coreURL: coreUrls.coreURL, wasmURL: coreUrls.wasmURL, fileBuf, fps: targetFps }, [fileBuf]);
    }), 180000, "HEVC 软解转码超时");
  } catch (e) {
    if (iosScanState.aborted) throw e;
    throw new Error(`HEVC 软解失败（${e && e.message ? e.message : e}）。建议直接用手机浏览器打开本页导入，或转为 H.264 MP4 / 传截图。`);
  } finally {
    unregAbort();
    try { if (ffWorker) ffWorker.terminate(); } catch {}
    ffWorker = null;
    URL.revokeObjectURL(wBlobUrl);
  }

  if (!h264Bytes || !h264Bytes.byteLength) {
    throw new Error("HEVC 软解未能输出有效 H.264 视频（请确认原视频完整且为标准 MP4/MOV）");
  }
  if (iosScanState.aborted) return;

  const h264Blob = new Blob([h264Bytes], { type: "video/mp4" });
  h264Blob.name = file.name || "hevc_converted.mp4";
  await iosScanVideoStreaming(h264Blob, onProgress, onFrame, { isTranscoded: true });
}

async function iosScanVideoStreaming(file, onProgress, onFrame, opts) {
  const isTranscoded = Boolean(opts && opts.isTranscoded);
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  let cvs = null, diffCvs = null;
  try {
    // 必须挂载到 DOM 且可见(opacity:0.01)并显式设置 muted+playsinline，否则 iOS Safari 硬件解码器会拒绝解码导致 seeked 永不触发
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.style.cssText = "position:fixed;left:-2px;top:-2px;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;";
    if (document.body) document.body.appendChild(video);
    video.src = url;
    if (typeof video.load === "function") video.load();

    let metaErr = null;
    try {
      await iosRaceTimeoutOrAbort(new Promise((resolve, reject) => {
        const ok = () => resolve();
        video.addEventListener("loadeddata", ok, { once: true });
        video.addEventListener("loadedmetadata", () => setTimeout(ok, 300), { once: true });
        video.addEventListener("error", () => reject(new Error("video_codec_error")), { once: true });
      }), 10000, "视频元数据加载超时");
    } catch (e) {
      if (iosScanState.aborted) throw e;
      metaErr = e;
    }

    const dur = Number(video.duration) || 0;
    if (metaErr || dur <= 0 || !video.videoWidth) {
      if (isTranscoded) {
        throw new Error("转码后的 H.264 视频仍无法在当前浏览器解码，请直接用手机浏览器打开本页或传截图。");
      }
      // 典型场景：Windows Edge/Chrome 打开 iPhone HEVC (H.265) 录屏时 videoWidth===0 或编码报错 → 自动切换纯前端 ffmpeg.wasm 转码
      await iosDecodeVideoViaFfmpegWasm(file, dur, onProgress, onFrame);
      return;
    }

    // 唤醒 iOS Safari AVFoundation 硬件解码管线
    try {
      const p = video.play();
      if (p && p.then) await iosRaceTimeoutOrAbort(p, 1500, "play_prime");
      video.pause();
    } catch {}

    const maxW = 1568;
    const scale = video.videoWidth > maxW ? (maxW / video.videoWidth) : 1;
    const W = Math.round(video.videoWidth * scale);
    const H = Math.round(video.videoHeight * scale);
    cvs = document.createElement("canvas");
    cvs.width = W; cvs.height = H;
    const ctx = cvs.getContext("2d", { willReadFrequently: true });
    diffCvs = document.createElement("canvas");
    diffCvs.width = 64; diffCvs.height = 32;
    const diffCtx = diffCvs.getContext("2d", { willReadFrequently: true });

    const sampleTimes = iosBuildVideoSampleTimes(dur);
    const step = Math.max(0.45, dur / 180);
    let prevSmall = null;
    let validFrames = 0;

    const captureIfChanged = async (tNow) => {
      diffCtx.drawImage(video, 0, 0, 64, 32);
      const sm = diffCtx.getImageData(0, 0, 64, 32).data;
      if (iosSmallFrameMean(sm) < 3.0) return false;
      if (prevSmall) {
        let mad = 0;
        for (let i = 0; i < sm.length; i += 4) {
          mad += Math.abs(sm[i] - prevSmall[i]) + Math.abs(sm[i + 1] - prevSmall[i + 1]) + Math.abs(sm[i + 2] - prevSmall[i + 2]);
        }
        if (mad / ((sm.length / 4) * 3) < 6.0) return true;
      }
      prevSmall = Uint8ClampedArray.from(sm);
      ctx.drawImage(video, 0, 0, W, H);
      const id = ctx.getImageData(0, 0, W, H);
      validFrames++;
      await onFrame({ label: `${file.name}#${validFrames}`, rgba: id.data, W, H }, tNow, dur, validFrames);
      return true;
    };

    // 策略 A：带 2.2s 超时保护的精准逐点 Seek（支持极短 0.25s 录屏与长录屏）
    let needPlaybackFallback = false;
    let seekFailures = 0;
    for (const t of sampleTimes) {
      if (iosScanState.aborted) break;
      onProgress(t, dur, validFrames, "seek");
      const ok = await iosSeekVideoSafe(video, Math.min(Math.max(0, dur - 0.02), t), 2200);
      if (!ok) {
        if (iosScanState.aborted) break;
        seekFailures++;
        if (validFrames === 0 && seekFailures >= 1) { needPlaybackFallback = true; break; }
        if (seekFailures >= 3) { needPlaybackFallback = true; break; }
        continue;
      }
      const decoded = await captureIfChanged(t);
      if (!decoded && validFrames === 0) {
        seekFailures++;
        if (seekFailures >= 2 || sampleTimes.length === 1) { needPlaybackFallback = true; break; }
      }
      await new Promise(r => setTimeout(r, 0));
    }

    // 策略 B：若 iOS Safari 拦截后台 seeked（卡死兜底），自动切换为静音 4x 实时播放抽帧
    if (needPlaybackFallback && !iosScanState.aborted) {
      onProgress(video.currentTime || 0, dur, validFrames, "play_fallback");
      try { video.currentTime = Math.min(Math.max(0, dur - 0.05), Math.max(0, video.currentTime || 0)); } catch {}
      try { video.playbackRate = 4.0; } catch { try { video.playbackRate = 2.0; } catch {} }
      let playStarted = false;
      try {
        const p = video.play();
        if (p && p.then) await iosRaceTimeoutOrAbort(p, 2500, "play_fallback");
        playStarted = true;
      } catch {}

      if (!playStarted) {
        throw new Error("当前 iOS 浏览器限制了后台视频解码，建议在车库直接截几张图批量导入（速度更快）");
      }

      // 极短视频先尝试立刻采当前首帧
      if (dur <= 0.5 && validFrames === 0) {
        await new Promise(r => setTimeout(r, 120));
        await captureIfChanged(video.currentTime || 0);
      }

      let lastSampleT = -10;
      let lastWall = Date.now();
      let lastVidT = video.currentTime || 0;
      const minGap = dur <= 1.0 ? Math.max(0.15, dur * 0.4) : step * 0.9;
      while (!iosScanState.aborted && !video.ended && (video.currentTime || 0) < Math.max(0.05, dur - 0.05)) {
        const curT = video.currentTime || 0;
        if (curT - lastSampleT >= minGap) {
          lastSampleT = curT;
          onProgress(curT, dur, validFrames, "play");
          video.pause();
          await captureIfChanged(curT);
          if (iosScanState.aborted || video.ended) break;
          try {
            const p2 = video.play();
            if (p2 && p2.then) await iosRaceTimeoutOrAbort(p2, 2500, "play_resume_timeout");
          } catch {
            break;
          }
          lastWall = Date.now();
          lastVidT = video.currentTime || curT;
        } else {
          if (Math.abs(curT - lastVidT) > 0.05) { lastWall = Date.now(); lastVidT = curT; }
          else if (Date.now() - lastWall > 6000) break;
          await new Promise(r => setTimeout(r, 120));
        }
      }
      video.pause();
    }

    if (!iosScanState.aborted && validFrames === 0) {
      throw new Error("未能从该视频解码出有效画面（请确认视频完整且为标准 MP4/MOV）");
    }
  } finally {
    try { video.pause(); } catch {}
    try { video.removeAttribute("src"); if (typeof video.load === "function") video.load(); } catch {}
    try { if (video.parentNode) video.parentNode.removeChild(video); } catch {}
    try { if (cvs) { cvs.width = 0; cvs.height = 0; } if (diffCvs) { diffCvs.width = 0; diffCvs.height = 0; } } catch {}
    URL.revokeObjectURL(url);
  }
}

async function iosScanFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || iosScanState.running) return null;
  iosScanState.running = true;
  iosScanState.aborted = false;
  iosScanState.abortListeners.clear();

  const progWrap = document.getElementById("iosProgressWrap");
  const progText = document.getElementById("iosProgressText");
  const barFill = document.getElementById("iosBarFill");
  if (progWrap) progWrap.style.display = "block";
  if (barFill) barFill.style.width = "4%";

  const setStatus = (msg, pct) => {
    if (progText) progText.textContent = msg;
    if (barFill && pct != null) barFill.style.width = Math.max(2, Math.min(100, pct)) + "%";
  };

  const counters = {
    filesTotal: files.length,
    filesOk: 0,
    filesFailed: 0,
    failedFiles: [],
    frames: 0,
    nonGarageFrames: 0,
    cards: 0,
    obsSeq: 0,
    matchedFrameMerges: 0,
    overflowDupes: 0,
    cancelled: false,
    statusKind: "ok",
  };

  try {
    const worker = await iosEnsureOcrWorker(m => setStatus(m, 8));
    const byCar = new Map();
    const rawUnmatched = [];
    const unmatchedMergeDupes = Array.isArray(iosScanState.unmatchedMergeDupes) ? [...iosScanState.unmatchedMergeDupes] : [];
    const nameCache = [];
    for (const prev of iosScanState.items) {
      if (prev.car) byCar.set(prev.car.id, prev);
      else rawUnmatched.push(prev);
    }
    // 保留此前已保留的未匹配原始观测，避免补传时破坏性丢失
    if (Array.isArray(iosScanState.rawUnmatched)) {
      const seenUids = new Set(rawUnmatched.map(x => x.uid));
      for (const prevU of iosScanState.rawUnmatched) {
        if (prevU && !prevU.car && !seenUids.has(prevU.uid)) {
          rawUnmatched.push(prevU);
          seenUids.add(prevU.uid);
        }
      }
    }

    // 非破坏性派生结果视图：两条去重路径（matched_prune + unmatched_merge）全部进入统一可恢复账本
    const syncLiveResults = () => {
      const restored = iosScanState.restoredUids || new Set();
      const forcedKept = [];
      const toCheck = [];
      for (const u of rawUnmatched) {
        if (restored.has(u.uid)) forcedKept.push(u);
        else toCheck.push(u);
      }
      const matchedPruneDupes = [];
      const keptUnm = iosPruneUnmatchedAgainstMatched(toCheck, byCar, matchedPruneDupes);
      const activeMergeDupes = unmatchedMergeDupes.filter(d => d && d.item && !restored.has(d.item.uid));
      const allDupes = [];
      const overflowBox = { overflowDupes: counters.overflowDupes || 0 };
      for (const d of matchedPruneDupes) iosArchiveDupeBounded(allDupes, d, overflowBox);
      for (const d of activeMergeDupes) iosArchiveDupeBounded(allDupes, d, overflowBox);
      iosScanState.rawUnmatched = rawUnmatched;
      iosScanState.unmatchedMergeDupes = activeMergeDupes;
      iosScanState.prunedDupes = allDupes;
      iosScanState.overflowDupeCount = overflowBox.overflowDupes;
      iosScanState.items = [
        ...Array.from(byCar.values()).sort((a, b) => (b.car.rank - a.car.rank) || a.car.en.localeCompare(b.car.en)),
        ...forcedKept,
        ...keptUnm,
      ];
      iosScanState.ledger = {
        totalObservations: counters.cards,
        matchedFrameMerges: counters.matchedFrameMerges || 0,
        archivedDupes: allDupes.length,
        overflowDupes: overflowBox.overflowDupes,
      };
      renderIosScanResults();
    };

    for (let fi = 0; fi < files.length; fi++) {
      if (iosScanState.aborted) break;
      const f = files[fi];
      const basePct = 10 + (fi / files.length) * 88;
      const spanPct = 88 / files.length;
      try {
        if (f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(f.name)) {
          setStatus(`正在打开录屏 ${f.name}（手机端边抽帧边识图，低内存更稳）...`, basePct);
          await iosScanVideoStreaming(
            f,
            (tNow, dur, vfCnt, mode, customMsg) => {
              const frac = dur > 0 ? Math.min(1, tNow / dur) : 0;
              if (customMsg) {
                setStatus(customMsg, basePct + frac * spanPct);
                return;
              }
              const modeTag = mode === "play" || mode === "play_fallback" ? "兼容加速抽帧" : "抽帧识图";
              setStatus(
                `正在${modeTag} ${f.name}（${tNow.toFixed(1)}s / ${dur.toFixed(1)}s · 有效画面 ${vfCnt} · 已识别 ${byCar.size} 辆车）...`,
                basePct + frac * spanPct
              );
            },
            async (fr, tNow, dur, vfCnt) => {
              await iosProcessFrameRGBA(fr, worker, byCar, rawUnmatched, counters, nameCache, unmatchedMergeDupes);
              const frac = dur > 0 ? Math.min(1, tNow / dur) : 0;
              setStatus(
                `正在识图 ${f.name}（${tNow.toFixed(1)}s / ${dur.toFixed(1)}s · 有效画面 ${vfCnt} · 已识别 ${byCar.size} 辆车）...`,
                basePct + frac * spanPct
              );
              if (vfCnt % 3 === 1) syncLiveResults();
            }
          );
          if (!iosScanState.aborted) counters.filesOk++;
        } else {
          setStatus(`正在识别截图 ${fi + 1}/${files.length}：${f.name}（累计 ${byCar.size} 辆车）...`, basePct + spanPct * 0.4);
          const imf = await iosRaceTimeoutOrAbort(iosExtractImageFile(f), 10000, "图片解码超时或文件损坏");
          for (const fr of imf) {
            if (iosScanState.aborted) break;
            await iosProcessFrameRGBA(fr, worker, byCar, rawUnmatched, counters, null, unmatchedMergeDupes);
          }
          if (!iosScanState.aborted) counters.filesOk++;
          syncLiveResults();
        }
      } catch (err) {
        if (err && err.message === "aborted") break;
        counters.filesFailed++;
        counters.failedFiles.push(`${f.name}(${err?.message || "无法读取"})`);
        showToast(`读取失败 ${f.name}：${err?.message || "无法读取"}`, 4200);
      }
    }

    syncLiveResults();
    counters.cancelled = Boolean(iosScanState.aborted);
    const activeUnmatchedCnt = iosScanState.items.filter(x => !x.car).length;
    const prunedDupeCnt = (iosScanState.prunedDupes || []).length;

    if (counters.cancelled) {
      counters.statusKind = "cancelled";
      setStatus(
        `⏹ 已取消识别：已处理 ${counters.filesOk}/${counters.filesTotal} 个文件，保留已识别的 ${byCar.size} 辆车${activeUnmatchedCnt ? `（另有 ${activeUnmatchedCnt} 张待手动指定车型）` : ""}`,
        100
      );
    } else if (counters.filesFailed > 0 && counters.filesOk === 0) {
      counters.statusKind = "failed";
      setStatus(`❌ 识别失败：全部 ${counters.filesFailed} 个文件无法读取（${counters.failedFiles.slice(0, 3).join("；")}）`, 100);
    } else if (counters.cards === 0) {
      counters.statusKind = "no_cards";
      setStatus(
        `⚠️ 未识别到《狂野飙车9》车库卡片：已检查 ${counters.frames} 个画面`
        + (counters.filesFailed > 0 ? `，另有 ${counters.filesFailed} 个文件读取失败` : "")
        + "（请确认上传的是游戏车库横屏截图或录屏）",
        100
      );
    } else if (counters.filesFailed > 0) {
      counters.statusKind = "partial";
      setStatus(
        `⚠️ 部分完成：成功 ${counters.filesOk} 个、失败 ${counters.filesFailed} 个；扫描 ${counters.frames} 帧、${counters.cards} 张车卡，得到 ${byCar.size} 辆已匹配车${activeUnmatchedCnt ? `、${activeUnmatchedCnt} 张待人工确认` : ""}${prunedDupeCnt ? `（已确证去重 ${prunedDupeCnt} 帧）` : ""}`,
        100
      );
    } else {
      counters.statusKind = "ok";
      setStatus(
        `✅ 识别完成：扫描 ${counters.frames} 个有效画面、${counters.cards} 张完整车卡，得到 ${byCar.size} 辆已匹配车${activeUnmatchedCnt ? `、${activeUnmatchedCnt} 张待人工确认` : ""}${prunedDupeCnt ? `（已确证去重 ${prunedDupeCnt} 帧）` : ""}`
        + (iosScanState.ocrOffline ? "（提示：当前离线无法加载车名 OCR，性能分/图纸/星级均已本地读出，下拉选车即可）" : ""),
        100
      );
    }
    iosScanState.lastRunStats = counters;
    return counters;
  } finally {
    iosScanState.running = false;
    iosScanState.abortListeners.clear();
    renderIosScanResults();
  }
}

