(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const TAU = Math.PI * 2;
  const thresholdConcept = $('thresholdConcept');
  const setThresholdVisible = (show) => { if (thresholdConcept) thresholdConcept.hidden = !show; };

  const DEFAULTS = { fs: 2, amp: 1, fc: 40, carrierAmp: 1, mod: 0.7, noise: 0.08, phase: 0, ferr: 0, lpf: 8 };
  const state = Object.assign({}, DEFAULTS, {
    playing: true, stage: 0, method: 'noncoherent',
    blueScore: 0, redScore: 0, expTab: 'noncoherent'
  });

  const stageNames = ['调制 · 生成已调信号', '信道 · 叠加噪声并传输', '非相干 · 二极管 + RC 提取包络', '相干 · 乘法搬移 + 低通'];
  const stageHints = ['观察：包络是否随基带一同起伏？', '观察：噪声最先侵蚀的是哪一部分？', '观察：噪声逼近门限，输出如何由缓变转为骤坏？', '观察：相位或频率失同步，输出成了什么模样？'];

  /* ==================================================================
     一、信号仿真：一次算好采样点，绘制时直接取数组
     ================================================================== */
  const SIM = { span: 0.6, n: 1600, warmup: 0.2 };

  // 确定性伪随机：同一采样点永远得到同一噪声，拖动其它滑块时噪声不会跳动
  function hashNoise(k) {
    let x = Math.imul((k | 0) + 0x9e3779b9, 2246822519);
    x = Math.imul(x ^ (x >>> 13), 3266489917);
    x ^= x >>> 16;
    return (x >>> 0) / 2147483648 - 1;           // -1 … 1
  }
  function noiseSample(i) {
    return (hashNoise(i * 2654435761) + hashNoise(i * 40503 + 7919) + hashNoise(i * 12289 + 131)) / 3 * 1.9;
  }

  // 基带 f(t)：双音正弦，峰值取 0.55·amp，
  // 这样默认 m=0.70（A₀=0.70）时包络最小值仍大于 0，是标准的正常调幅形态
  function baseWave(t, p) {
    return 0.55 * p.amp * (0.78 * Math.sin(TAU * p.fs * t) + 0.22 * Math.sin(TAU * p.fs * 1.8 * t + 0.6));
  }
  const BASE_PEAK = 0.55;      // |f(t)|max = 0.55 · amp

  function simulate(p) {
    const dt = SIM.span / SIM.n;
    const nWarm = Math.round(SIM.warmup / dt);
    const a0 = Math.max(0.05, p.amp * p.mod);           // A₀ = m · A_f
    const tau = 1.6 / Math.max(2, p.lpf);               // 二极管 + RC 放电时间常数，随 LPF 联动
    const decay = Math.exp(-dt / tau);
    const aFil = 1 - Math.exp(-TAU * p.lpf * dt);       // 单极点低通
    const aSmooth = 1 - Math.exp(-TAU * (1.5 * p.lpf) * dt);  // 检波后的平滑低通

    const base = new Float32Array(SIM.n);
    const am = new Float32Array(SIM.n);
    const rx = new Float32Array(SIM.n);
    const env = new Float32Array(SIM.n);
    const coh = new Float32Array(SIM.n);

    let envState = a0, envLp = a0, cohLp = 0;
    const total = nWarm + SIM.n;
    for (let i = 0; i < total; i++) {
      const t = i * dt;
      const b = baseWave(t, p);
      const envelope = a0 + b;
      const amVal = envelope * Math.cos(TAU * p.fc * t);
      const rec = amVal + p.noise * noiseSample(i);

      // 非相干：二极管只留正向峰，RC 跟随慢变化，再经低通平滑剩余载波纹波
      envState = rec > envState ? rec : envState * decay;
      envLp += aSmooth * (envState - envLp);
      // 相干：与本地载波相乘（×2 归一化），再过低通
      const cohRaw = rec * Math.cos(TAU * (p.fc + p.ferr) * t + p.phase) * 2;
      cohLp += aFil * (cohRaw - cohLp);

      if (i >= nWarm) {
        const j = i - nWarm;
        base[j] = b;
        am[j] = amVal;
        rx[j] = rec;
        env[j] = envLp - a0;                           // 去直流 A₀ 后得到 f(t)
        coh[j] = cohLp - a0;                           // 相干输出同样含 A₀，隔直后才是 f(t)
      }
    }
    return { base, am, rx, env, coh, a0, tau };
  }

  /* ==================================================================
     二、画布
     ================================================================== */
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  function fitCanvas(cv) {
    const cssW = cv.clientWidth || 640;
    const cssH = cv.clientHeight || parseInt(cv.getAttribute('height'), 10) || 180;
    const w = Math.round(cssW * DPR), h = Math.round(cssH * DPR);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    return { ctx, w: cssW, h: cssH };
  }

  function drawPlot(cv, cfg) {
    if (!cv) return;
    const { ctx, w, h } = fitCanvas(cv);
    const pad = { l: 38, r: 12, t: 12, b: 24 };
    const iw = Math.max(10, w - pad.l - pad.r);
    const ih = Math.max(10, h - pad.t - pad.b);

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfcfe';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#e9edf3';
    ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const y = pad.t + ih * k / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    }
    ctx.strokeStyle = '#dbe3ee';
    ctx.beginPath(); ctx.moveTo(pad.l, pad.t + ih / 2); ctx.lineTo(w - pad.r, pad.t + ih / 2); ctx.stroke();
    ctx.strokeStyle = '#cfd7e2';
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b);
    ctx.stroke();

    ctx.fillStyle = '#8d99a8';
    ctx.font = '14px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(cfg.unit || '幅度', 5, 14);
    ctx.fillText('t', w - 13, h - 8);

    const max = cfg.max || 2.6;
    const yOf = (v) => pad.t + ih / 2 - clamp(v / max, -1.06, 1.06) * ih / 2;
    const n = Math.min(cfg.count || SIM.n, SIM.n);

    (cfg.series || []).forEach((s) => {
      if (!s.arr) return;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash(s.dash || []);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width || 1.4;
      ctx.lineJoin = 'round';
      const step = Math.max(1, Math.floor(n / (iw * 1.5)));
      for (let i = 0; i < n; i += step) {
        const x = pad.l + (i / (n - 1)) * iw;
        const y = yOf(s.arr[i]);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    });

    if (cfg.marker != null) {
      const x = pad.l + iw * cfg.marker;
      ctx.save();
      ctx.strokeStyle = '#f0a03c';
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      ctx.restore();
    }

    if (cfg.threshold != null) {
      const color = cfg.thresholdColor || '#c98a2e';
      const yTop = yOf(cfg.threshold);
      const yBottom = yOf(-cfg.threshold);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, yTop); ctx.lineTo(w - pad.r, yTop);
      ctx.moveTo(pad.l, yBottom); ctx.lineTo(w - pad.r, yBottom);
      ctx.stroke();
      ctx.restore();
      if (cfg.showThresholdText !== false) {
        ctx.fillStyle = color;
        ctx.font = '14px "Noto Sans SC", system-ui, sans-serif';
        ctx.fillText(`门限 ±${cfg.threshold.toFixed(2)}`, pad.l + 5, yTop - 5);
        if (cfg.thresholdLabel) ctx.fillText(cfg.thresholdLabel, pad.l + 5, pad.t + 12);
      }
    }
  }

  let specPhase = 0;

  function drawSpectrum(cv, kind) {
    if (!cv) return;
    const { ctx, w, h } = fitCanvas(cv);
    const pad = { l: 40, r: 16, t: 14, b: 26 };
    const iw = Math.max(10, w - pad.l - pad.r);
    const ih = Math.max(10, h - pad.t - pad.b);
    const axisY = pad.t + ih * 0.78;           // 单边幅度谱：ω 轴放下方，谱线向上生长

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfcfe';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#e9edf3';
    for (let k = 0; k <= 3; k++) {
      const y = pad.t + ih * k / 3;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    }
    ctx.strokeStyle = '#cfd7e2';
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b);
    ctx.stroke();
    ctx.strokeStyle = '#b9c3d1';
    ctx.beginPath(); ctx.moveTo(pad.l, axisY); ctx.lineTo(w - pad.r, axisY); ctx.stroke();

    ctx.fillStyle = '#8d99a8';
    ctx.font = '14px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText('|S(ω)|', 4, 14);
    ctx.fillText('ω', w - 14, h - 8);

    // 示意布局：载波放在 ±0.66 半宽处，边带按固定间距向两侧展开（真实比例下几乎重合）
    const halfW = iw / 2;
    const C = 0.62 * halfW;        // 载波位置
    const SD = 0.17 * halfW;       // 边带间距（示意放大）
    const kY = (ih * 0.72) / 66;   // 谱线高度比例，保证最高谱线不出框
    const xOf = (dx) => pad.l + halfW + dx;
    const bar = (dx, height, color, width = 9) => {
      const x = xOf(dx);
      if (x < pad.l + 2 || x > w - pad.r - 2) return;
      const hh = height * kY;
      ctx.fillStyle = color;
      ctx.fillRect(x - width / 2, axisY - hh, width, hh);   // 单边谱：从 ω 轴向上画谱线
    };
    const label = (dx, text, color) => {
      ctx.fillStyle = color || '#8d99a8';
      const tw = ctx.measureText(text).width;
      ctx.fillText(text, clamp(xOf(dx) - tw / 2, pad.l, w - pad.r - tw), h - 8);
    };

    const sc = clamp(state.carrierAmp * (state.amp * state.mod + 0.45), 0.25, 1.5);
    const side = clamp(state.amp * state.mod / 2 + 0.18, 0.1, 0.85);

    if (kind === 'am') {
      bar(0, 7, '#c3ccd9', 7);
      [-1, 1].forEach((sign) => {
        bar(sign * C, 44 * sc, '#d94b45', 10);
        bar(sign * (C - SD), 26 * side, '#e8a19d', 8);
        bar(sign * (C + SD), 26 * side, '#e8a19d', 8);
      });
      label(0, '0');
      label(-C, '−ω₀');
      label(C, 'ω₀');
      label(-(C + SD) - 12, '边带', '#c98a2e');
      label(C + SD + 6, '边带', '#c98a2e');
    } else {
      const syncErr = Math.abs(state.ferr) + state.phase / 2;
      const gain = Math.max(0.15, Math.cos(state.phase));

      // 噪声底：随 LPF 收窄而下降；相位驱动轻微起伏，代替原来的随机闪烁
      const floor = state.noise * 11 * clamp(state.lpf / 8, 0.25, 1.8);
      for (let i = -halfW; i <= halfW; i += 5) {
        const wobble = (hashNoise(Math.round(i) * 31 + specPhase * 17) + 1) * 0.5;
        const hgt = floor * (0.3 + wobble * 0.7) * kY;
        if (hgt > 0.5) {
          ctx.fillStyle = '#cdd7e3';
          ctx.fillRect(xOf(i) - 1.5, axisY - hgt, 3, hgt);
        }
      }

      // 失同步残影：频率差让频谱偏到 ±2ω₀ 附近
      const ghostDx = clamp(state.ferr * 0.09 * halfW, 0, 0.62 * halfW);
      [-1, 1].forEach((sign) => {
        const alpha = clamp(0.55 - syncErr / 5, 0.05, 0.55);
        if (ghostDx < 3) return;
        ctx.globalAlpha = alpha;
        bar(sign * C + ghostDx * sign * 0.4, 26 * sc * gain, '#9dbcf0', 7);
        bar(sign * C + ghostDx * sign * 0.4 - SD * sign, 14 * side, '#c3d6f7', 6);
        bar(sign * C + ghostDx * sign * 0.4 + SD * sign, 14 * side, '#c3d6f7', 6);
        ctx.globalAlpha = 1;
      });

      // 搬回原点的基带分量
      bar(0, 44 * sc * gain, '#2d6cdf', 10);
      bar(-SD, 24 * side * gain, '#8db3f0', 8);
      bar(SD, 24 * side * gain, '#8db3f0', 8);
      label(0, '0');
      label(-(C + 34), '±2ω₀', '#b6c1d0');
      label(C + 18, '±2ω₀', '#b6c1d0');

      ctx.fillStyle = syncErr > 1.6 ? '#d94b45' : '#2d6cdf';
      ctx.font = '14px "Noto Sans SC", system-ui, sans-serif';
      ctx.fillText(syncErr > 1.6 ? '失同步：搬不回原点' : '同频同相：基带回到 0', pad.l + 10, pad.t + 14);
    }
  }

  /* ==================================================================
     三、渲染调度
     ================================================================== */
  let sim = simulate(state);
  let rafPending = 0;
  let importedAudio = null;

  function scheduleRender() {
    if (rafPending) return;
    rafPending = requestAnimationFrame(() => {
      rafPending = 0;
      sim = simulate(state);
      renderAll();
    });
  }

  function renderAll() {
    updatePricingPanel();
    updateLabFlag();

    const stage = state.stage;
    const nShort = Math.round(SIM.n * 0.45);

    drawPlot($('plotBase'), {
      series: [{ arr: sim.base, color: '#17243a', width: 2 }], max: 0.9
    });
    drawPlot($('plotAM'), {
      max: 1.5,
      series: [{ arr: stage >= 1 ? sim.rx : sim.am, color: '#d94b45', width: 1 }],
      marker: stage >= 1 ? 0.42 : null
    });
    drawPlot($('plotEnv'), {
      max: 0.9,
      series: stage >= 2
        ? [{ arr: sim.env, color: '#c98a2e', width: 1.8 }, { arr: sim.base, color: '#17243a', width: 1.3, dash: [5, 4] }]
        : [{ arr: sim.base, color: '#c9d2de', width: 1.2 }]
    });
    drawPlot($('plotCoh'), {
      max: 0.9,
      series: stage >= 3
        ? [{ arr: sim.coh, color: '#2d6cdf', width: 1.8 }, { arr: sim.base, color: '#17243a', width: 1.3, dash: [5, 4] }]
        : [{ arr: sim.base, color: '#c9d2de', width: 1.2 }]
    });

    drawSpectrum($('plotSpecAM'), 'am');
    drawSpectrum($('plotSpecCoh'), 'coh');

    if (importedAudio) {
      drawPlot($('battleWave'), {
        max: 1.5,
        count: importedAudio.plotData.length,
        series: [{ arr: importedAudio.plotData, color: '#d94b45', width: 1 }]
      });
    } else {
      drawPlot($('battleWave'), {
        max: 1.5,
        count: nShort,
        series: [{ arr: sim.rx, color: '#d94b45', width: 1 }]
      });
    }

    drawPlot($('heroWave'), {
      max: 1.5,
      count: Math.round(SIM.n * 0.6),
      series: [
        { arr: sim.am, color: '#2d6cdf', width: 1.1 },
        { arr: sim.base.map((v) => v + sim.a0), color: '#c98a2e', width: 1.5, dash: [5, 4] },
        { arr: sim.base.map((v) => -(v + sim.a0)), color: '#c98a2e', width: 1.5, dash: [5, 4] }
      ]
    });
  }

  function updatePricingPanel() {
    const a0 = state.amp * state.mod;
    const limit = a0 / Math.SQRT2;
    const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
    set('calcMod', state.mod.toFixed(2));
    set('calcAmp', state.amp.toFixed(2));
    set('calcA0', a0.toFixed(2));
    set('calcTh', limit.toFixed(2));
    set('calcNoise', state.noise.toFixed(2));
    const inside = state.noise <= limit;
    set('calcJudge', a0 <= 0 ? '未调制' : inside ? '门限内' : '触发门限效应');
    const judge = $('calcJudge');
    if (judge) judge.style.color = a0 <= 0 ? '#a26a14' : inside ? '#1c7a52' : '#a63935';
    updateImportedModeUI();
  }

  function updateLabFlag() {
    const flag = $('labFlag');
    if (!flag) return;
    const a0 = sim.a0;
    const overMod = a0 < BASE_PEAK * state.amp;          // A₀ 低于基带峰值 → 包络过零
    const overNoise = state.noise > a0 / Math.SQRT2;
    if (overMod) {
      flag.className = 'flag warn';
      flag.textContent = '过调制：A₀ < |f(t)|max，包络已过零，检波必然失真。增大调制度 m（抬高 A₀），即可回到正常调幅。';
      flag.hidden = false;
    } else if (overNoise) {
      flag.className = 'flag warn';
      flag.textContent = '已越过门限：n > A₀/√2，包络被噪声淹没，非相干输出骤然崩坏——门限效应。';
      flag.hidden = false;
    } else {
      flag.hidden = true;
    }
  }

  /* ==================================================================
     四、控件绑定
     ================================================================== */
  const sliders = [
    ['fs', 'fsVal', (v) => v.toFixed(1)], ['amp', 'ampVal', (v) => v.toFixed(2)],
    ['fc', 'fcVal', (v) => v.toFixed(0)], ['carrierAmp', 'carrierAmpVal', (v) => v.toFixed(2)],
    ['mod', 'modVal', (v) => v.toFixed(2)], ['noise', 'noiseVal', (v) => v.toFixed(2)],
    ['phase', 'phaseVal', (v) => v.toFixed(2)], ['ferr', 'ferrVal', (v) => v.toFixed(0)],
    ['lpf', 'lpfVal', (v) => v.toFixed(0)]
  ];

  sliders.forEach(([id, out, fmt]) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => {
      state[id] = +el.value;
      const o = $(out); if (o) o.textContent = fmt(+el.value);
      scheduleRender();
    });
  });

  const battleSliders = [
    ['bFs', 'bFsVal', 'fs', (v) => v.toFixed(1)],
    ['bMod', 'bModVal', 'mod', (v) => v.toFixed(2)],
    ['bFc', 'bFcVal', 'fc', (v) => v.toFixed(0)],
    ['bNoise', 'bNoiseVal', 'noise', (v) => v.toFixed(2)],
    ['bSyncF', 'bSyncFVal', null, (v) => v.toFixed(0)],
    ['bSyncP', 'bSyncPVal', null, (v) => v.toFixed(2)]
  ];

  battleSliders.forEach(([id, out, key, fmt, mirror]) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => {
      if (key) {
        state[key] = +el.value;
        if (mirror) {
          const other = $(mirror[0]);
          const otherOut = $(mirror[1]);
          if (other) other.value = el.value;
          if (otherOut) otherOut.textContent = fmt(+el.value);
        }
      }
      const o = $(out); if (o) o.textContent = fmt(+el.value);
      scheduleRender();
    });
  });

  const resetBtn = $('resetBtn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      Object.assign(state, DEFAULTS, { stage: state.stage });
      sliders.forEach(([id, out, fmt]) => {
        const el = $(id); if (!el) return;
        el.value = state[id];
        const o = $(out); if (o) o.textContent = fmt(state[id]);
      });
      syncBattleInputs();
      scheduleRender();
    });
  }

  function syncBattleInputs() {
    const map = [['bFs', 'bFsVal', 'fs', 1], ['bMod', 'bModVal', 'mod', 2], ['bFc', 'bFcVal', 'fc', 0], ['bNoise', 'bNoiseVal', 'noise', 2]];
    map.forEach(([id, out, key, digits]) => {
      const el = $(id); if (!el) return;
      el.value = state[key];
      const o = $(out); if (o) o.textContent = (+state[key]).toFixed(digits);
    });
    const sf = $('bSyncF'), sp = $('bSyncP');
    if (sf) { sf.value = 0; $('bSyncFVal').textContent = '0'; }
    if (sp) { sp.value = 0; $('bSyncPVal').textContent = '0.00'; }
    const carrier = $('bFc');
    if (carrier && sf) { sf.max = carrier.max; }
  }

  const playBtn = $('playBtn');
  if (playBtn) {
    playBtn.addEventListener('click', () => {
      state.playing = !state.playing;
      playBtn.textContent = state.playing ? '暂停动画' : '播放动画';
      playBtn.classList.toggle('active', !state.playing);
    });
  }

  function changeStage(delta) {
    state.stage = clamp(state.stage + delta, 0, 3);
    $('labStageName').textContent = stageNames[state.stage];
    $('labHint').textContent = stageHints[state.stage];
    scheduleRender();
  }
  const stepPrev = $('stepPrevBtn');
  const stepNext = $('stepNextBtn');
  if (stepPrev) stepPrev.addEventListener('click', () => changeStage(-1));
  if (stepNext) stepNext.addEventListener('click', () => changeStage(1));

  const toggleNoteBtn = $('toggleNoteBtn');
  if (toggleNoteBtn) toggleNoteBtn.addEventListener('click', () => $('formulaNote').classList.toggle('hidden'));

  /* ==================================================================
     五、红蓝对抗
     ================================================================== */
  document.querySelectorAll('.choice').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('.choice').forEach((b) => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    state.method = btn.dataset.method;
    setThresholdVisible(false);
    const sc = $('syncControls');
    if (sc) sc.classList.toggle('hidden', state.method !== 'coherent');
  }));

  function judge() {
    const syncF = +($('bSyncF') || { value: state.fc }).value;
    const syncP = +($('bSyncP') || { value: 0 }).value;
    const a0 = state.amp * state.mod;
    const limit = a0 / Math.SQRT2;
    const df = Math.abs(syncF - state.fc);

    const eta = state.method === 'noncoherent'
      ? (limit > 0 ? clamp(1 - state.noise / limit, 0, 1) : 0)
      : clamp(1 - df / 2 - syncP / 0.2, 0, 1);

    const blueGain = Math.round(10 * eta);
    const redGain = 10 - blueGain;
    const success = eta > 0;
    const audioKey = importedAudio ? importedAudio.key : '';
    const thresholdTriggered = state.method === 'noncoherent' && limit > 0 && state.noise > limit && audioKey === 'audio3';
    const scoreText = `本轮 η = ${eta.toFixed(2)}，蓝方 +${blueGain} 分，红方 +${redGain} 分。`;

    let title, reason, shortHint;
    if (state.method === 'noncoherent' && limit <= 0) {
      title = '红方胜 · 调制度为零';
      reason = `调制度 m = 0，A₀ = m·A_f = ${a0.toFixed(2)}，没有可跟随的载波包络，包络检波无法取出基带；请先把调制度调到大于 0。`;
      shortHint = '调制度为 0，无法进行包络检波';
    } else if (state.method === 'noncoherent') {
      title = success ? '蓝方胜 · 包络提取成功' : '红方胜 · 门限效应触发';
      reason = success
        ? `由 s_AM(t) = [A₀ + f(t)]cos(ω₀t) 得 A₀ = m·A_f = ${state.mod.toFixed(2)}×${state.amp.toFixed(2)} = ${a0.toFixed(2)}，n = ${state.noise.toFixed(2)} ≤ A₀/√2 = ${limit.toFixed(2)}，η = 1 − ${state.noise.toFixed(2)}/${limit.toFixed(2)} = ${eta.toFixed(2)} > 0，包络可被跟随，二极管 + RC 还原出基带。`
        : `A₀ = ${a0.toFixed(2)}，A₀/√2 = ${limit.toFixed(2)}；当前 n = ${state.noise.toFixed(2)} 已超门限，η = 0。噪声与载波相当、包络被淹没，输出不是缓慢变差而是突然严重失真——这就是门限效应。`;
      shortHint = success
        ? `包络检波成功：n = ${state.noise.toFixed(2)} < A₀/√2 = ${limit.toFixed(2)}`
        : `触发电平：n = ${state.noise.toFixed(2)} > A₀/√2 = ${limit.toFixed(2)}，包络被淹没`;
    } else {
      title = success ? '蓝方胜 · 频谱完整归位' : '红方胜 · 本地载波失同步';
      reason = success
        ? `本地载波 ${syncF} kHz、相位误差 ${syncP.toFixed(2)} rad，与发送端 ${state.fc} kHz 同频同相：η = 1 − ${df}/2 − ${syncP.toFixed(2)}/0.2 = ${eta.toFixed(2)} > 0，频谱完整搬回原点，低通取出 f(t)。`
        : `本地载波 ${syncF} kHz / 发送 ${state.fc} kHz（|Δf| = ${df} kHz），相位误差 ${syncP.toFixed(2)} rad，η = 0。不同频同相 → 频谱搬不回原点，乘法输出失真。`;
      shortHint = success
        ? `相干解调成功：Δf = ${df} kHz，φ = ${syncP.toFixed(2)} rad，已同频同相`
        : `失同步：|Δf| = ${df} kHz，φ = ${syncP.toFixed(2)} rad，请校准本地载波`;
    }

    const box = $('battleResult');
    if (box) {
      box.className = 'battle-result ' + (success ? 'success' : 'fail');
      box.innerHTML = `<b>${title}</b><span>${reason}${scoreText}</span>`;
    }
    state.blueScore += blueGain;
    state.redScore += redGain;
    $('blueScore').textContent = state.blueScore;
    $('redScore').textContent = state.redScore;

    state.stage = state.method === 'noncoherent' ? 2 : 3;
    $('labStageName').textContent = stageNames[state.stage];
    $('labHint').textContent = shortHint;
    setThresholdVisible(thresholdTriggered);
    playDemodAudio(thresholdTriggered, success, df, syncP);
    scheduleRender();
  }

  const attackBtn = $('attackBtn');
  if (attackBtn) attackBtn.addEventListener('click', judge);

  const resetScoresBtn = $('resetScoresBtn');
  if (resetScoresBtn) {
    resetScoresBtn.addEventListener('click', () => {
      state.blueScore = 0;
      state.redScore = 0;
      $('blueScore').textContent = '0';
      $('redScore').textContent = '0';
    });
  }

  const randomBtn = $('randomBtn');
  if (randomBtn) {
    randomBtn.addEventListener('click', () => {
      setThresholdVisible(false);
      const pick = (id, lo, hi, step) => {
        const el = $(id); if (!el) return;
        el.value = Math.round((lo + Math.random() * (hi - lo)) / step) * step;
        el.dispatchEvent(new Event('input'));
      };
      pick('bFs', 1, 5, 0.5);
      pick('bMod', 0.4, 1, 0.05);
      pick('bFc', 20, 80, 5);
      pick('bNoise', 0, 0.8, 0.02);
      syncBattleInputs();
      const box = $('battleResult');
      box.className = 'battle-result idle';
      box.innerHTML = '<b>新局已启</b><span>红方参数已随机布设。若择相干方案，请重新校准本地载波。</span>';
      scheduleRender();
    });
  }

  const toggleParamsBtn = $('toggleParamsBtn');
  const controlGrid = document.querySelector('.red-card .control-grid');
  if (toggleParamsBtn && controlGrid) {
    toggleParamsBtn.addEventListener('click', () => {
      const hidden = controlGrid.classList.toggle('hidden');
      toggleParamsBtn.textContent = hidden ? '显示发射参数' : '隐藏发射参数';
      toggleParamsBtn.setAttribute('aria-expanded', String(!hidden));
    });
  }

  /* 发射参数密码门：输入 1216 后才显示参数滑块 */
  const paramGate = $('paramGate');
  const paramPassword = $('paramPassword');
  const paramUnlockBtn = $('paramUnlockBtn');
  const paramMsg = $('paramMsg');
  const unlockParams = () => {
    paramGate.classList.add('hidden');
    controlGrid.classList.remove('hidden');
    toggleParamsBtn.classList.remove('hidden');
    toggleParamsBtn.textContent = '隐藏发射参数';
    toggleParamsBtn.setAttribute('aria-expanded', 'true');
    if (paramMsg) paramMsg.textContent = '';
    if (paramPassword) paramPassword.value = '';
  };
  const tryUnlockParams = () => {
    if (!paramPassword || !paramMsg) return;
    const value = paramPassword.value.trim();
    if (!value) {
      paramMsg.textContent = '请输入密码';
      paramPassword.focus();
      return;
    }
    if (value !== '1216') {
      paramMsg.textContent = '密码错误，请重试';
      paramPassword.select();
      return;
    }
    unlockParams();
  };
  if (paramGate && paramPassword && controlGrid && toggleParamsBtn) {
    if (paramUnlockBtn) paramUnlockBtn.addEventListener('click', tryUnlockParams);
    paramPassword.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tryUnlockParams();
    });
  }

  /* ==================================================================
     六、参数扫描实验
     ================================================================== */
  const experiments = {
    noncoherent: [
      {
        title: '维度 1 · 载波频率',
        desc: '固定噪声与基带频率，令 f_c = 40 → 80，观察③的包络形状是否随之改变。',
        vals: [['fc', 40], ['fc', 60], ['fc', 80]],
        conclusion: '载波频率只决定信号“搭乘”的高频位置，并不改变包络形状，因而不影响解调结果。'
      },
      {
        title: '维度 2 · 基带频率',
        desc: '固定载波与噪声，令 f_s = 1 → 2 → 5，观察③能否跟上基带起伏。',
        vals: [['fs', 1], ['fs', 2], ['fs', 5]],
        conclusion: '基带越缓慢，越容易被追随；f_s 升高时，RC 时间常数须相应减小，否则会出现对角线切割失真。'
      },
      {
        title: '维度 3 · 噪声强度',
        desc: '令 n = 0 → 0.2 → 0.5 → 0.8，观察③在何处骤然崩坏（A₀/√2 ≈ 0.49）。',
        vals: [['noise', 0], ['noise', 0.2], ['noise', 0.5], ['noise', 0.8]],
        conclusion: '微小的噪声只让波形起毛；一旦 n 越过 A₀/√2，包络便被淹没，输出骤然严重失真——这便是门限效应。'
      }
    ],
    coherent: [
      {
        title: '维度 1 · 载波频率',
        desc: '令 f_c = 40 → 60 → 80，观察④的输出与频谱是否稳定。',
        vals: [['fc', 40], ['fc', 60], ['fc', 80]],
        conclusion: '只要本地载波与发送端同步而变，载波频率本身并不影响相干解调的结果。'
      },
      {
        title: '维度 2 · 基带频率',
        desc: '令 f_s = 1 → 2 → 5，观察④的波形与基带是否吻合。',
        vals: [['fs', 1], ['fs', 2], ['fs', 5]],
        conclusion: '基带频率改变，解调波形随之同步变化，仍然吻合良好——相干解调对基带带宽更为“宽容”。'
      },
      {
        title: '维度 3 · 随机噪声',
        desc: '令 n = 0 → 0.2 → 0.5 → 0.8，对比③与④的劣化程度。',
        vals: [['noise', 0], ['noise', 0.2], ['noise', 0.5], ['noise', 0.8]],
        conclusion: '相干解调以乘法与窄带低通滤抑噪声，劣化平缓而无突变，抗噪性能显著优于包络检波。'
      },
      {
        title: '维度 4 · 同步误差',
        desc: '相位 φ = 0 → π/4 → π/2；频率差 Δf = 1 → 3 → 5 Hz。',
        vals: [['phase', 0], ['phase', Math.PI / 4], ['phase', Math.PI / 2], ['ferr', 1], ['ferr', 3], ['ferr', 5]],
        conclusion: '同步是相干解调的前提：φ 越大，幅度越小；Δf 会让输出周期性起伏——本地载波必须同频同相。'
      }
    ]
  };

  function renderExperiments() {
    const list = $('expList');
    if (!list) return;
    list.innerHTML = '';
    experiments[state.expTab].forEach((exp, idx) => {
      const item = document.createElement('article');
      item.className = 'exp-item';
      const buttons = exp.vals.map(([key, val], i) => {
        const label = key === 'phase'
          ? (val === 0 ? '0' : Math.abs(val - Math.PI / 4) < 1e-6 ? 'π/4' : 'π/2')
          : val;
        return `<button type="button" class="exp-btn" data-i="${idx}" data-v="${i}">${key} = ${label}</button>`;
      }).join('');
      item.innerHTML = `<div><h4>${exp.title}</h4><p>${exp.desc}</p></div>
        <div class="exp-actions">${buttons}<p class="exp-conclusion-inline">${exp.conclusion}</p></div>`;
      list.appendChild(item);
    });
  }

  const expList = $('expList');
  if (expList) {
    expList.addEventListener('click', (e) => {
      const btn = e.target.closest('.exp-btn');
      if (!btn) return;
      const exp = experiments[state.expTab][+btn.dataset.i];
      const [key, val] = exp.vals[+btn.dataset.v];
      state[key] = val;
      const el = $(key);
      if (el) el.value = val;
      const out = $(key + 'Val');
      if (out) out.textContent = key === 'noise' || key === 'phase' ? val.toFixed(2) : val.toFixed(0);
      state.stage = state.expTab === 'noncoherent' ? 2 : 3;
      $('labStageName').textContent = stageNames[state.stage];
      $('labHint').textContent = stageHints[state.stage];
      scheduleRender();
      const lab = $('lab');
      if (lab) lab.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    state.expTab = tab.dataset.lab;
    renderExperiments();
  }));

  /* ==================================================================
     七、音频
     ================================================================== */
  let audioCtx = null, currentSource = null, fileAudio = null, coherentOsc = null;
  let coherentPlayToken = 0;
  const coherentBaseCache = {};

  function stopAudio() {
    coherentPlayToken++;
    if (currentSource) { try { currentSource.stop(); } catch (_) {} currentSource = null; }
    if (coherentOsc) { try { coherentOsc.stop(); } catch (_) {} coherentOsc = null; }
    if (fileAudio) { fileAudio.pause(); fileAudio.currentTime = 0; fileAudio = null; }
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.remove('playing'));
  }

  function playFile(src, btn) {
    stopAudio();
    const audio = new Audio(src);
    fileAudio = audio;
    audio.play().catch(() => {});
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.toggle('playing', b === btn));
    audio.onended = () => {
      if (fileAudio === audio) { fileAudio = null; if (btn) btn.classList.remove('playing'); }
    };
  }

  function getCoherentBase(key) {
    const ids = { audio1: 'demodAudio1', audio2: 'demodAudio2', audio3: 'demodAudio3' };
    const el = ids[key] ? $(ids[key]) : null;
    if (!el || !el.dataset.src) return Promise.resolve(null);
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    if (!coherentBaseCache[key]) {
      coherentBaseCache[key] = fetch(el.dataset.src)
        .then((res) => res.arrayBuffer())
        .then((buf) => audioCtx.decodeAudioData(buf))
        .catch(() => { delete coherentBaseCache[key]; return null; });
    }
    return coherentBaseCache[key];
  }

  function playCoherentFailure(key, dfKhz, phase) {
    stopAudio();
    const token = ++coherentPlayToken;
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const dfHz = Math.abs(dfKhz) * 1000;
    if (dfHz >= audioCtx.sampleRate / 2) return;
    getCoherentBase(key).then((buffer) => {
      if (!buffer || token !== coherentPlayToken) return;
      if (!importedAudio || importedAudio.key !== key) return;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      const gain = audioCtx.createGain();
      let osc = null;
      if (dfHz < 0.5) {
        gain.gain.value = Math.cos(phase);
      } else {
        gain.gain.value = 0;
        osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = dfHz;
        osc.connect(gain.gain);
        coherentOsc = osc;
      }
      const lowpass = audioCtx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = Math.max(100, (state.lpf || 8) * 1000);
      lowpass.Q.value = 0.707;
      src.connect(gain);
      gain.connect(lowpass);
      lowpass.connect(audioCtx.destination);
      if (osc) {
        const oscStart = audioCtx.currentTime + 0.02;
        const phaseDelay = ((((phase + Math.PI / 2) % TAU) + TAU) % TAU) / (TAU * dfHz);
        osc.start(oscStart);
        src.start(oscStart + phaseDelay);
      } else {
        src.start();
      }
      currentSource = src;
      src.onended = () => {
        if (currentSource === src) currentSource = null;
        if (osc && coherentOsc === osc) { try { osc.stop(); } catch (_) {} coherentOsc = null; }
      };
    });
  }

  function playDemodAudio(thresholdTriggered, success, dfKhz, syncPhase) {
    if (!importedAudio || !importedAudio.key) return;
    const key = importedAudio.key;
    if (state.method === 'coherent' && !success) {
      playCoherentFailure(key, dfKhz, syncPhase);
      return;
    }
    let audioEl = null;
    if (state.method === 'noncoherent' && key === 'audio3') audioEl = $('demodAudio3Threshold');
    else if (key === 'audio1') audioEl = $('demodAudio1');
    else if (key === 'audio2') audioEl = $('demodAudio2');
    else if (key === 'audio3') audioEl = $('demodAudio3');
    if (audioEl && audioEl.dataset.src) playFile(audioEl.dataset.src, null);
  }

  function toneAudio(kind) {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    stopAudio();

    const dur = 4, sr = audioCtx.sampleRate;
    const buffer = audioCtx.createBuffer(1, Math.floor(sr * dur), sr);
    const data = buffer.getChannelData(0);
    const notes = [220, 277.18, 329.63, 277.18, 246.94, 329.63, 392, 329.63];

    for (let i = 0; i < data.length; i++) {
      const t = i / sr;
      const note = notes[Math.floor(t * 2) % notes.length];
      const melody = 0.5 * Math.sin(TAU * note * t) + 0.2 * Math.sin(TAU * note * 2 * t);
      let v;

      if (kind === 'original') {
        v = melody * 0.55;
      } else if (kind === 'modulated') {
        // 语音 → 搬上 2 kHz 载波，人耳只能听到“嗡嗡”声
        v = (melody + 0.6) * 0.45 * Math.cos(TAU * 2000 * t) + state.noise * 0.05 * hashNoise(i);
      } else if (kind === 'rec-env') {
        // 非相干还原：包络检波 + 去直流 → 就是基带本身
        v = melody * 0.55;
      } else if (kind === 'rec-coh') {
        // 相干但未同步：幅度按 cos φ 衰减，并叠加低频起伏
        v = melody * 0.55 * Math.cos(1.1) * Math.cos(TAU * 14 * t);
      } else {
        // 实验台：按当前相位 / 频率误差真实还原，学生拖滑块就能听出变化
        const gain = Math.cos(state.phase);
        const beat = Math.cos(TAU * state.ferr * 6 * t);
        const floor = state.noise * 0.6 * clamp(1 - state.lpf / 30, 0.15, 1);
        v = melody * 0.55 * gain * beat + floor * hashNoise(i * 3 + 11) * 0.5;
      }
      data[i] = clamp(v, -1, 1) * 0.9;
    }

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(audioCtx.destination);
    src.start();
    currentSource = src;
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.toggle('playing', b.dataset.audio === kind));
    src.onended = () => {
      if (currentSource === src) {
        currentSource = null;
        document.querySelectorAll('.audio-btn').forEach((b) => b.classList.remove('playing'));
      }
    };
  }

  document.querySelectorAll('.audio-btn').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.audio === 'stop') stopAudio();
    else if (btn.dataset.src) playFile(btn.dataset.src, btn);
    else toneAudio(btn.dataset.audio);
  }));

  /* 红蓝区：导入本地音频，生成波形与数据 */
  const importInput = $('importAudioFile');
  const importCanvas = $('importWave');
  const importZoom = $('importZoom');
  const importPlayer = $('importAudioPlayer');
  const importMsg = $('importMsg');
  const importFileName = $('importFileName');
  const importBody = $('importBody');
  const importEmpty = $('importEmpty');
  let importCtx = null;
  let importUrl = null;

  const readWav = (arrayBuffer) => {
    const dv = new DataView(arrayBuffer);
    const tag = (offset, n) => String.fromCharCode(...new Uint8Array(arrayBuffer, offset, n));
    if (tag(0, 4) !== 'RIFF' || tag(8, 4) !== 'WAVE') return null;
    let pos = 12;
    let fmt = null;
    let data = null;
    while (pos + 8 <= dv.byteLength) {
      const id = tag(pos, 4);
      const size = dv.getUint32(pos + 4, true);
      if (id === 'fmt ') {
        fmt = {
          format: dv.getUint16(pos + 8, true),
          channels: dv.getUint16(pos + 10, true),
          sampleRate: dv.getUint32(pos + 12, true),
          bits: dv.getUint16(pos + 22, true)
        };
      } else if (id === 'data') {
        data = { offset: pos + 8, length: Math.min(size, dv.byteLength - (pos + 8)) };
        break;
      }
      pos += 8 + size + (size % 2);
    }
    if (!fmt || !data || (fmt.format !== 1 && fmt.format !== 3)) return null;
    const bytes = fmt.bits / 8;
    if (!bytes || !fmt.channels || !fmt.sampleRate) return null;
    const frames = Math.floor(data.length / (bytes * fmt.channels));
    const channelData = [];
    for (let c = 0; c < fmt.channels; c++) {
      const samples = new Float32Array(frames);
      let off = data.offset + c * bytes;
      for (let i = 0; i < frames; i++, off += bytes) {
        if (fmt.format === 3 && fmt.bits === 32) samples[i] = dv.getFloat32(off, true);
        else if (fmt.bits === 8) samples[i] = (dv.getUint8(off) - 128) / 128;
        else if (fmt.bits === 16) samples[i] = dv.getInt16(off, true) / 32768;
        else if (fmt.bits === 24) {
          let v = dv.getUint8(off) | (dv.getUint8(off + 1) << 8) | (dv.getUint8(off + 2) << 16);
          if (v & 0x800000) v -= 0x1000000;
          samples[i] = v / 8388608;
        } else if (fmt.bits === 32) samples[i] = dv.getInt32(off, true) / 2147483648;
      }
      channelData.push(samples);
    }
    return { ...fmt, frames, duration: frames / fmt.sampleRate, channelData };
  };

  const drawImportWave = (data, sampleRate) => {
    if (!importCanvas) return;
    const ctx = importCanvas.getContext('2d');
    const w = importCanvas.width;
    const h = importCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfcfe';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e1e8ef';
    ctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach((k) => {
      ctx.beginPath();
      ctx.moveTo(0, h * k);
      ctx.lineTo(w, h * k);
      ctx.stroke();
    });
    const N = data.length;
    const maxs = new Array(w);
    const mins = new Array(w);
    for (let x = 0; x < w; x++) {
      const start = Math.floor(x * N / w);
      const end = Math.min(N, Math.max(start + 1, Math.floor((x + 1) * N / w)));
      let min = 1;
      let max = -1;
      for (let i = start; i < end; i++) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (end <= start) { min = 0; max = 0; }
      maxs[x] = max;
      mins[x] = min;
    }
    // 包络轮廓：上、下两条线，填充很浅，避免高频信号变成一整块实心色
    ctx.fillStyle = 'rgba(45,108,223,.08)';
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const y = (1 - maxs[x]) * h / 2;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let x = w - 1; x >= 0; x--) {
      ctx.lineTo(x, (1 - mins[x]) * h / 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2d6cdf';
    ctx.lineWidth = 1.4;
    [maxs, mins].forEach((arr) => {
      ctx.beginPath();
      for (let x = 0; x < w; x++) {
        const y = (1 - arr[x]) * h / 2;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });

    if (!importZoom) return;
    const zctx = importZoom.getContext('2d');
    const zw = importZoom.width;
    const zh = importZoom.height;
    zctx.clearRect(0, 0, zw, zh);
    zctx.fillStyle = '#fbfcfe';
    zctx.fillRect(0, 0, zw, zh);
    zctx.strokeStyle = '#e1e8ef';
    zctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach((k) => {
      zctx.beginPath();
      zctx.moveTo(0, zh * k);
      zctx.lineTo(zw, zh * k);
      zctx.stroke();
    });
    const zoomSamples = Math.max(1, Math.min(N, Math.round((sampleRate || 1) * 0.002)));
    zctx.strokeStyle = '#e2754d';
    zctx.lineWidth = 1.2;
    zctx.beginPath();
    for (let i = 0; i < zoomSamples; i++) {
      const x = (zoomSamples > 1 ? i / (zoomSamples - 1) : 0) * (zw - 1);
      const y = (1 - data[i]) * zh / 2;
      if (i === 0) zctx.moveTo(x, y); else zctx.lineTo(x, y);
    }
    zctx.stroke();
  };

  const fillImportStats = (duration, sampleRate, channelsText, channelsData) => {
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    channelsData.forEach((data) => {
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        if (Math.abs(v) > peak) peak = Math.abs(v);
        sumSq += v * v;
        count++;
      }
    });
    const rms = count ? Math.sqrt(sumSq / count) : 0;
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('importDuration', duration.toFixed(2) + ' s');
    set('importSampleRate', sampleRate + ' Hz');
    set('importChannels', channelsText);
    set('importPeak', (peak * 100).toFixed(1) + '%');
    set('importRms', (rms * 100).toFixed(1) + '%');
  };

  if (importInput && importCanvas && importPlayer) {
    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      stopAudio();
      if (importMsg) importMsg.textContent = '正在解码音频，生成波形与数据…';
      if (importFileName) importFileName.textContent = file.name;
      if (importBody) importBody.classList.remove('hidden');
      if (importEmpty) importEmpty.classList.add('hidden');
      if (importPlayer) {
        importPlayer.pause();
        if (importUrl) URL.revokeObjectURL(importUrl);
        importUrl = URL.createObjectURL(file);
        importPlayer.src = importUrl;
        importPlayer.classList.remove('hidden');
        importPlayer.load();
      }
      try {
        const arrayBuffer = await file.arrayBuffer();
        const wav = readWav(arrayBuffer);
        if (wav) {
          drawImportWave(wav.channelData[0], wav.sampleRate);
          const chText = wav.channels === 1 ? '1（单声道）' : wav.channels + ' 声道';
          fillImportStats(wav.duration, wav.sampleRate, chText + ' · ' + wav.bits + ' bit', wav.channelData);
        } else {
          importCtx = importCtx || new (window.AudioContext || window.webkitAudioContext)();
          const buffer = await importCtx.decodeAudioData(arrayBuffer.slice(0));
          const channels = [];
          for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
          drawImportWave(channels[0], buffer.sampleRate);
          const chText = buffer.numberOfChannels === 1 ? '1（单声道）' : buffer.numberOfChannels + ' 声道';
          fillImportStats(buffer.duration, buffer.sampleRate, chText, channels);
        }
        const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
        set('importSize', (file.size / 1024 / 1024).toFixed(2) + ' MB');
        if (importMsg) importMsg.textContent = '波形与数据已就绪 · 文件仅在本机处理';
      } catch (err) {
        if (importMsg) importMsg.textContent = '解码失败：请选择浏览器支持的音频文件（如 WAV / MP3）。';
        drawImportWave(new Float32Array(1), 1);
      }
    });
  }

  /* 红蓝区：音频入口就在“随机开局”一行；载入后在红方卡片生成波形与数据 */
  let battleImportCtx = null;
  let battleImportUrl = null;
  const battleAudioFile = $('battleAudioFile');
  const battleAddFileBtn = $('battleAddFileBtn');
  const battleAudioMsg = $('battleAudioMsg');
  const battleAudioPresets = Array.from(document.querySelectorAll('.battle-audio-preset'));

  function audioStats(channels) {
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    channels.forEach((data) => {
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        if (Math.abs(v) > peak) peak = Math.abs(v);
        sumSq += v * v;
        count++;
      }
    });
    return { peak, rms: count ? Math.sqrt(sumSq / count) : 0 };
  }

  function audioOverview(data, width) {
    const maxs = new Array(width);
    const mins = new Array(width);
    const N = data.length;
    for (let x = 0; x < width; x++) {
      const start = Math.floor(x * N / width);
      const end = Math.min(N, Math.max(start + 1, Math.floor((x + 1) * N / width)));
      let min = 1;
      let max = -1;
      for (let i = start; i < end; i++) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (end <= start) { min = 0; max = 0; }
      maxs[x] = max;
      mins[x] = min;
    }
    return { maxs, mins };
  }

  function drawImportedBattleWave(canvas, info) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const data = info.channelData[0];
    const topTop = 28;
    const topBottom = 190;
    const topH = topBottom - topTop;
    const botTop = 230;
    const botBottom = 348;
    const botH = botBottom - botTop;
    const botMid = (botTop + botBottom) / 2;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfcfe';
    ctx.fillRect(0, 0, w, h);
    ctx.font = '13px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillStyle = '#7a8798';
    ctx.fillText('幅度包络 · 全程', 10, 17);
    ctx.textAlign = 'right';
    ctx.fillText('峰值幅度 ' + (info.peak * 100).toFixed(1) + '%', w - 10, 17);
    ctx.textAlign = 'left';
    ctx.fillText('局部波形 · 前 2 ms', 10, 219);
    ctx.textAlign = 'right';
    ctx.fillText('归一化幅度 +1 / 0 / −1', w - 10, 219);
    ctx.textAlign = 'left';
    ctx.strokeStyle = '#e1e8ef';
    ctx.lineWidth = 1;
    [topBottom, botMid, botBottom].forEach((y) => {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    });
    [0.25, 0.5, 0.75].forEach((k) => {
      const y = topBottom - topH * k;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    });
    if (!info.overviewAmp || !data.length) return;
    // 上：幅度包络（只取正幅度，0 → 峰值）
    ctx.fillStyle = 'rgba(45,108,223,.10)';
    ctx.beginPath();
    ctx.moveTo(0, topBottom);
    for (let x = 0; x < w; x++) {
      ctx.lineTo(x, topBottom - info.overviewAmp[x] * topH);
    }
    ctx.lineTo(w, topBottom);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2d6cdf';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const y = topBottom - info.overviewAmp[x] * topH;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // 下：前 2 ms 局部波形
    const zoomSamples = Math.max(1, Math.min(data.length, Math.round(info.sampleRate * 0.002)));
    ctx.strokeStyle = '#e2754d';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < zoomSamples; i++) {
      const x = (zoomSamples > 1 ? i / (zoomSamples - 1) : 0) * (w - 1);
      const y = botMid - data[i] * botH / 2;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function updateImportedModeUI() {
    const isAudio = !!importedAudio;
    const toggle = (id, hidden) => { const el = $(id); if (el) el.classList.toggle('hidden', hidden); };
    toggle('battleCalc', isAudio);
    toggle('redCardFine', isAudio);
    const caption = $('audioGraphCaption');
    if (caption) {
      caption.classList.toggle('hidden', !isAudio);
      caption.textContent = isAudio ? importedAudio.name : '';
    }
    const title = $('redCardTitle');
    if (title) title.textContent = isAudio ? '导入音频 · 波形' : '设定发射参数，生成 AM 信号';
  }

  function clearImportedAudio() {
    setThresholdVisible(false);
    if (!importedAudio) return;
    importedAudio = null;
    battleAudioPresets.forEach((b) => b.classList.remove('active'));
    if (battleAudioMsg) battleAudioMsg.textContent = '';
    stopAudio();
    updateImportedModeUI();
  }

  function buildAudioPlotData(info) {
    const source = info.channelData[0];
    const windowSec = info.sampleRate >= 88000 ? 0.0005 : 0.002;
    const rawCount = Math.max(2, Math.min(source.length, Math.round(info.sampleRate * windowSec)));
    const count = 720;
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const pos = i / (count - 1) * (rawCount - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(rawCount - 1, lo + 1);
      const frac = pos - lo;
      out[i] = source[lo] * (1 - frac) + source[hi] * frac;
    }
    info.plotWindowMs = windowSec * 1000;
    return out;
  }

  function setImportedAudio(info) {
    importedAudio = info;
    info.plotData = buildAudioPlotData(info);
    if (battleAudioMsg) battleAudioMsg.textContent = '波形与数据已就绪 · 仅在本机处理';
    updateImportedModeUI();
    scheduleRender();
  }

  async function loadBattleAudio(arrayBuffer, name, playSrc, btn, param, key) {
    try {
      const wav = readWav(arrayBuffer);
      let info;
      if (wav) {
        const stats = audioStats(wav.channelData);
        info = {
          name,
          key: key || '',
          param: param || '',
          duration: wav.duration,
          sampleRate: wav.sampleRate,
          channels: wav.channels,
          bits: wav.bits,
          channelData: wav.channelData,
          peak: stats.peak,
          rms: stats.rms,
          size: arrayBuffer.byteLength
        };
      } else {
        battleImportCtx = battleImportCtx || new (window.AudioContext || window.webkitAudioContext)();
        const buffer = await battleImportCtx.decodeAudioData(arrayBuffer.slice(0));
        const channels = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
        const stats = audioStats(channels);
        info = {
          name,
          key: key || '',
          param: param || '',
          duration: buffer.duration,
          sampleRate: buffer.sampleRate,
          channels: buffer.numberOfChannels,
          bits: null,
          channelData: channels,
          peak: stats.peak,
          rms: stats.rms,
          size: arrayBuffer.byteLength
        };
      }
      setImportedAudio(info);
      if (playSrc) playFile(playSrc, btn || battleAddFileBtn);
    } catch (err) {
      if (battleAudioMsg) battleAudioMsg.textContent = '无法读取该音频：请选择浏览器支持的 WAV / MP3 等文件。';
    }
  }

  function applyAudioPresetParams(btn) {
    const fields = [
      ['bFs', 'fs', btn.dataset.fs],
      ['bMod', 'mod', btn.dataset.mod],
      ['bFc', 'fc', btn.dataset.fc],
      ['bNoise', 'noise', btn.dataset.noise]
    ];
    fields.forEach(([id, , raw]) => {
      const el = $(id);
      const value = parseFloat(raw);
      if (!el || !Number.isFinite(value)) return;
      el.value = value;
      el.dispatchEvent(new Event('input'));
    });
    syncBattleInputs();
  }

  battleAudioPresets.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.audioKey;
      const sourceBtn = key ? document.querySelector('.audio-btn[data-audio-key="' + key + '"]') : null;
      const src = sourceBtn ? sourceBtn.dataset.src : '';
      if (!src) return;
      setThresholdVisible(false);
      applyAudioPresetParams(btn);
      battleAudioPresets.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (battleAudioMsg) battleAudioMsg.textContent = '正在读取音频，生成波形与数据…';
      try {
        const response = await fetch(src);
        const buffer = await response.arrayBuffer();
        await loadBattleAudio(buffer, btn.textContent.trim(), src, btn, btn.dataset.param || '', key);
      } catch (err) {
        if (battleAudioMsg) battleAudioMsg.textContent = '无法读取音频：请稍后重试。';
      }
    });
  });

  if (battleAddFileBtn && battleAudioFile) {
    battleAddFileBtn.addEventListener('click', () => battleAudioFile.click());
    battleAudioFile.addEventListener('change', async () => {
      const file = battleAudioFile.files && battleAudioFile.files[0];
      if (!file) return;
      setThresholdVisible(false);
      battleAudioPresets.forEach((b) => b.classList.remove('active'));
      if (battleImportUrl) URL.revokeObjectURL(battleImportUrl);
      battleImportUrl = URL.createObjectURL(file);
      battleAudioFile.value = '';
      if (battleAudioMsg) battleAudioMsg.textContent = '正在读取音频，生成波形与数据…';
      try {
        const buffer = await file.arrayBuffer();
        await loadBattleAudio(buffer, file.name, battleImportUrl, battleAddFileBtn, '');
      } catch (err) {
        if (battleAudioMsg) battleAudioMsg.textContent = '无法读取该文件，请重试。';
      }
    });
  }

  // 调整红方参数或点击“随机开局”时，回到原来的模拟 AM 信号
  ['bFs', 'bMod', 'bFc', 'bNoise'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('input', () => { if (importedAudio) clearImportedAudio(); });
  });

  /* ==================================================================
     八、限时任务
     ================================================================== */
  const timerBtn = $('missionTimerBtn');
  const timerDisplay = $('missionTimer');
  const secondsInput = $('missionSeconds');
  let missionTimer = null;

  const readSeconds = () => {
    const v = parseInt(secondsInput ? secondsInput.value : '30', 10);
    return Number.isFinite(v) && v > 0 ? Math.min(v, 300) : 30;
  };

  if (timerBtn && timerDisplay) {
    if (secondsInput) {
      secondsInput.addEventListener('input', () => {
        if (!missionTimer) timerDisplay.textContent = readSeconds() + ' s';
      });
    }
    timerBtn.addEventListener('click', () => {
      if (missionTimer) { clearInterval(missionTimer); missionTimer = null; }
      let left = readSeconds();
      timerDisplay.textContent = left + ' s';
      timerDisplay.style.color = '';
      timerBtn.textContent = '计时中…';
      missionTimer = setInterval(() => {
        left -= 1;
        timerDisplay.textContent = Math.max(left, 0) + ' s';
        if (left <= 5) timerDisplay.style.color = 'var(--red)';
        if (left <= 0) {
          clearInterval(missionTimer);
          missionTimer = null;
          timerDisplay.textContent = '时间到';
          timerBtn.textContent = '再次挑战';
        }
      }, 1000);
    });
  }

  /* ==================================================================
     九、导航、进度、入场动画
     ================================================================== */
  const menuBtn = $('menuBtn');
  const nav = document.querySelector('.nav');
  const closeNav = () => {
    if (!nav) return;
    nav.classList.remove('open');
    document.body.classList.remove('nav-open');
    menuBtn.setAttribute('aria-expanded', 'false');
  };
  if (menuBtn && nav) {
    menuBtn.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      document.body.classList.toggle('nav-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeNav));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeNav(); });
  }

  const sections = Array.from(document.querySelectorAll('#hero, .section'));
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06, rootMargin: '0px 0px -6% 0px' });
    sections.forEach((s) => observer.observe(s));
  } else {
    sections.forEach((s) => s.classList.add('visible'));
  }

  const progressBar = $('progressBar');
  const updateActiveNav = () => {
    const h = document.documentElement;
    let activeId = 'hero';
    if (h.scrollTop >= 120) {
      let best = null;
      sections.forEach((s) => {
        const top = s.getBoundingClientRect().top;
        if (top <= 140 && (!best || top > best.top)) best = { id: s.id, top };
      });
      if (best) activeId = best.id;
    }
    document.querySelectorAll('.nav a').forEach((a) => {
      const on = a.getAttribute('href') === '#' + activeId;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  };

  let scrollRaf = 0;
  window.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const h = document.documentElement;
      if (progressBar) progressBar.style.width = (h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight) * 100) + '%';
      updateActiveNav();
    });
  }, { passive: true });
  updateActiveNav();

  /* ==================================================================
     十、相干解调：同频，才能把频谱搬回原点
     ================================================================== */
  const cohLab = $('coherentLab');
  if (cohLab) {
    const cohRange = $('cohDelta');
    const cohDeltaVal = $('cohDeltaVal');
    const cohDeltaOut = $('cohDeltaOut');
    const cohState = $('cohState');
    const cohReadout = $('cohReadout');
    const cohOut = $('cohOut');
    const cohOutLabel = $('cohOutLabel');
    const cohLowLabel = $('cohLowLabel');
    const cohLeakLabel = $('cohLeakLabel');
    const cohCarrierNote = $('cohCarrierNote');
    const cohPresets = Array.from(document.querySelectorAll('.coh-preset'));
    const cohSweep = $('cohSweep');
    const cohCarrierLeft = $('cohCarrierLeft');
    const cohCarrierRight = $('cohCarrierRight');
    const cohLowLeft = $('cohLowLeft');
    const cohLowRight = $('cohLowRight');
    const cohHighLeft = $('cohHighLeft');
    const cohHighRight = $('cohHighRight');
    const COH_W0 = 230;
    const COH_2W0 = 360;
    const COH_SCALE = 30;
    let cohDelta = 0;
    let cohSweepRaf = 0;

    const drawCohOutput = (gain) => {
      if (!cohOut) return;
      const { ctx, w, h } = fitCanvas(cohOut);
      const mid = h / 2;
      const amp = h * 0.35;
      const cycles = 2.15;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#fbfcfe';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#e9edf3';
      ctx.lineWidth = 1;
      [0.25, 0.5, 0.75].forEach((k) => {
        ctx.beginPath();
        ctx.moveTo(0, h * k);
        ctx.lineTo(w, h * k);
        ctx.stroke();
      });
      const wave = (a, color, dash, width) => {
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash(dash || []);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        for (let x = 0; x <= w; x++) {
          const t = x / Math.max(1, w - 1);
          const y = mid - Math.sin(t * Math.PI * 2 * cycles) * a;
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };
      if (gain > 0.001) wave(amp, 'rgba(45,108,223,.12)', [], 11);
      wave(amp, '#e7b36c', [6, 5], 1.8);
      wave(amp * gain, gain > 0.02 ? '#2d6cdf' : '#b9c4d2', [], 3.4);
    };

    const setCohDelta = (value) => {
      cohDelta = clamp(Number(value) || 0, 0, 8);
      const offset = cohDelta * COH_SCALE;
      const setT = (el, x, y) => { if (el) el.setAttribute('transform', `translate(${x} ${y})`); };
      setT(cohCarrierLeft, 600 - (COH_W0 + offset), 332);
      setT(cohCarrierRight, 600 + (COH_W0 + offset), 332);
      setT(cohLowLeft, 600 - offset, 560);
      setT(cohLowRight, 600 + offset, 560);
      setT(cohHighLeft, 600 - (COH_2W0 + offset), 560);
      setT(cohHighRight, 600 + (COH_2W0 + offset), 560);
      const off = cohDelta > 0.0001;
      // Δf = 0 时两份基带副本完全重合，只画一份，避免看起来像“重影”
      if (cohLowLeft) cohLowLeft.style.display = off ? '' : 'none';
      if (cohRange && Math.abs(Number(cohRange.value) - cohDelta) > 0.001) cohRange.value = String(cohDelta);
      if (cohDeltaVal) cohDeltaVal.textContent = cohDelta.toFixed(1);
      if (cohDeltaOut) cohDeltaOut.textContent = cohDelta.toFixed(1) + ' kHz';
      if (cohState) cohState.textContent = off ? '失配 · 基带被移至 ±Δf' : '同频 · 基带落在原点';
      if (cohReadout) cohReadout.classList.toggle('is-off', off);
      if (cohLeakLabel) {
        cohLeakLabel.textContent = off
          ? (cohDelta <= 2.5 ? '基带副本正在滑出 LPF' : '基带副本已移出 LPF')
          : '两份基带副本叠加 → 落在 LPF 内';
        cohLeakLabel.setAttribute('fill', off ? '#d97706' : '#2d6cdf');
      }
      if (cohLowLabel) {
        cohLowLabel.textContent = off
          ? `Δf = ${cohDelta.toFixed(1)} kHz：基带已移至 ±Δf，LPF 在原点等不到它`
          : 'Δf = 0：两份基带副本在原点叠加为一份';
        cohLowLabel.setAttribute('fill', off ? '#d97706' : '#a45b16');
      }
      if (cohCarrierNote) {
        cohCarrierNote.textContent = off
          ? '失配 · 本振停在 ±(ω₀ + Δf)'
          : '同频时，两只“接站车”恰好停在 ±ω₀';
        cohCarrierNote.setAttribute('fill', off ? '#d97706' : '#8b5cc7');
      }
      const gain = clamp(1 - cohDelta / 3, 0, 1);
      drawCohOutput(gain);
      if (cohOutLabel) {
        cohOutLabel.textContent = cohDelta === 0 ? '完整还原 f(t)' : gain > 0.05 ? '幅度衰减 · 失真' : '几乎取不出 f(t)';
        cohOutLabel.style.color = cohDelta === 0 ? '#2d6cdf' : '#d97706';
      }
      cohPresets.forEach((b) => b.classList.toggle('is-active', Math.abs(parseFloat(b.dataset.delta) - cohDelta) < 0.01));
    };

    const stopCohSweep = () => {
      if (cohSweepRaf) {
        cancelAnimationFrame(cohSweepRaf);
        cohSweepRaf = 0;
      }
      if (cohSweep) {
        cohSweep.classList.remove('is-running');
        cohSweep.textContent = '▶ 自动扫频';
      }
    };

    if (cohRange) {
      cohRange.addEventListener('input', () => {
        stopCohSweep();
        setCohDelta(parseFloat(cohRange.value));
      });
    }
    cohPresets.forEach((btn) => {
      btn.addEventListener('click', () => {
        stopCohSweep();
        setCohDelta(parseFloat(btn.dataset.delta));
      });
    });
    if (cohSweep) {
      cohSweep.addEventListener('click', () => {
        if (cohSweepRaf) {
          stopCohSweep();
          return;
        }
        cohSweep.classList.add('is-running');
        cohSweep.textContent = '■ 停止扫频';
        setCohDelta(0);
        const start = performance.now();
        const tick = (now) => {
          const elapsed = (now - start) / 1000;
          const p = (Math.sin(elapsed * Math.PI * 2 / 6 - Math.PI / 2) + 1) / 2;
          const value = Math.round(6 * p / 0.5) * 0.5;
          setCohDelta(value);
          cohSweepRaf = requestAnimationFrame(tick);
        };
        cohSweepRaf = requestAnimationFrame(tick);
      });
    }
    window.addEventListener('resize', () => drawCohOutput(clamp(1 - cohDelta / 3, 0, 1)));
    setCohDelta(0);
  }

  /* ==================================================================
     十一、调制频谱搬移：与相干解调实验同款外观
     ================================================================== */
  const modShiftCard = $('modulationShift');
  if (modShiftCard) {
    const modShiftPlay = $('modShiftPlay');
    const modShiftCopies = [
      { el: $('modShiftCopyLeft'), start: 'translate(600 560) scale(.82)', end: 'translate(370 560) scale(.82)' },
      { el: $('modShiftCopyRight'), start: 'translate(600 560) scale(.82)', end: 'translate(830 560) scale(.82)' }
    ];
    const playModShift = () => {
      modShiftCard.classList.remove('is-shifting');
      modShiftCopies.forEach(({ el, start }) => { if (el) el.setAttribute('transform', start); });
      void modShiftCard.offsetWidth;
      modShiftCard.classList.add('is-shifting');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          modShiftCopies.forEach(({ el, end }) => { if (el) el.setAttribute('transform', end); });
        });
      });
      if (modShiftPlay) modShiftPlay.textContent = '↻ 重播调制动画';
    };
    if (modShiftPlay) modShiftPlay.addEventListener('click', playModShift);

    let modShiftPlayed = false;
    const reduceModShiftMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduceModShiftMotion && 'IntersectionObserver' in window) {
      const modShiftObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !modShiftPlayed) {
            modShiftPlayed = true;
            playModShift();
            modShiftObserver.disconnect();
          }
        });
      }, { threshold: 0.25 });
      modShiftObserver.observe(modShiftCard);
    }
  }

  /* ==================================================================
     十二、点击展开：复盘卡片与后测思维导图
     ================================================================== */
  const bindReveal = (el, handler) => {
    if (!el) return;
    el.addEventListener('click', handler);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler(e);
      }
    });
  };

  const reflectQuestion = $('reflectQuestion');
  const reflectAnswers = $('reflectAnswers');
  const reflectHint = $('reflectHint');
  if (reflectQuestion && reflectAnswers) {
    const setReflectOpen = (open) => {
      reflectAnswers.hidden = !open;
      reflectQuestion.setAttribute('aria-expanded', String(open));
      reflectQuestion.classList.toggle('is-open', open);
      if (reflectHint) reflectHint.textContent = open ? '点击收起' : '点击展开';
    };
    bindReveal(reflectQuestion, () => setReflectOpen(reflectAnswers.hidden));
  }

  const wrapupQuestion = $('wrapupQuestion');
  const mindmapTree = $('mindmapTree');
  const mmRoot = $('mmRoot');
  const mmTree = $('mmTree');
  const wrapupHint = $('wrapupHint');
  const wrapupTakeaway = $('wrapupTakeaway');
  if (wrapupQuestion && mindmapTree && mmRoot && mmTree) {
    const mmNodes = Array.from(mmTree.querySelectorAll('.mm-node[data-mm-next]'));
    const mmSteps = Array.from(mmTree.querySelectorAll('[data-mm], [data-mm-arrow]'));
    mmNodes.forEach((node) => node.setAttribute('aria-expanded', 'false'));

    const resetMindmap = () => {
      mmTree.hidden = true;
      mmRoot.classList.remove('is-opened');
      mmRoot.setAttribute('aria-expanded', 'false');
      mmSteps.forEach((el) => el.classList.add('mm-hidden'));
      mmNodes.forEach((node) => {
        node.classList.remove('is-opened');
        node.setAttribute('aria-expanded', 'false');
      });
      if (wrapupTakeaway) wrapupTakeaway.hidden = true;
    };

    const setWrapupOpen = (open) => {
      resetMindmap();
      mindmapTree.hidden = !open;
      wrapupQuestion.setAttribute('aria-expanded', String(open));
      wrapupQuestion.classList.toggle('is-open', open);
      if (wrapupHint) wrapupHint.textContent = open ? '点击收起' : '点击展开';
    };

    bindReveal(wrapupQuestion, () => setWrapupOpen(mindmapTree.hidden));

    bindReveal(mmRoot, () => {
      if (mmRoot.classList.contains('is-opened')) return;
      mmTree.hidden = false;
      mmRoot.classList.add('is-opened');
      mmRoot.setAttribute('aria-expanded', 'true');
    });

    mmTree.addEventListener('click', (e) => {
      const node = e.target.closest('.mm-node[data-mm-next]');
      if (!node || !mmTree.contains(node) || node.classList.contains('is-opened')) return;
      const key = node.dataset.mmNext;
      const child = mmTree.querySelector(`.mm-node[data-mm="${key}"]`);
      const arrow = mmTree.querySelector(`.mm-arrow[data-mm-arrow="${key}"]`);
      if (arrow) arrow.classList.remove('mm-hidden');
      if (child) {
        child.classList.remove('mm-hidden');
        child.focus({ preventScroll: true });
      }
      node.classList.add('is-opened');
      node.setAttribute('aria-expanded', 'true');
      if (wrapupTakeaway && !mmTree.querySelector('.mm-hidden')) wrapupTakeaway.hidden = false;
    });
  }

  /* ==================================================================
     十三、启动与节能
     ================================================================== */
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderAll, 120);
  });

  // 只在实验台可见、页面在前台、且未暂停时刷新频谱噪声底
  let labVisible = false;
  const labEl = $('lab');
  if (labEl && 'IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      entries.forEach((e) => { labVisible = e.isIntersecting; });
    }, { threshold: 0.05 }).observe(labEl);
  } else {
    labVisible = true;
  }

  setInterval(() => {
    if (!state.playing || !labVisible || document.hidden) return;
    specPhase += 1;
    drawSpectrum($('plotSpecCoh'), 'coh');
  }, 200);

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    state.playing = false;
    if (playBtn) playBtn.textContent = '播放动画';
  }

  renderExperiments();
  syncBattleInputs();
  renderAll();
})();
