(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const TAU = Math.PI * 2;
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
    updateImportedModeUI();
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
    const sc = $('syncControls');
    if (sc) sc.classList.toggle('hidden', state.method !== 'coherent');
  }));

  function judge() {
    // 发起挑战即接管当前声音：停止正在播放的试听，并让尚未完成的异步试听不再自动响起。
    stopAudio();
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

  const conclusionRevealBtn = $('conclusionRevealBtn');
  const conclusionPanel = $('conclusionPanel');
  if (conclusionRevealBtn && conclusionPanel) {
    const conclusionTitle = conclusionRevealBtn.querySelector('b');
    const conclusionHint = conclusionRevealBtn.querySelector('small');
    const conclusionCards = Array.from(conclusionPanel.querySelectorAll('.conclusion-card'));
    const conclusionHints = ['点击逐条展开 · 共 2 条', '再点一下 · 查看第二条', '已显示两条 · 再点收起'];
    let conclusionStep = 0;
    const setConclusionStep = (step) => {
      conclusionStep = clamp(step, 0, conclusionCards.length);
      conclusionPanel.hidden = conclusionStep === 0;
      conclusionPanel.classList.toggle('is-single', conclusionStep === 1);
      conclusionCards.forEach((card, index) => { card.hidden = index >= conclusionStep; });
      conclusionRevealBtn.setAttribute('aria-expanded', String(conclusionStep > 0));
      conclusionRevealBtn.classList.toggle('is-open', conclusionStep > 0);
      if (conclusionTitle) conclusionTitle.textContent = '实验结论';
      if (conclusionHint) conclusionHint.textContent = conclusionHints[conclusionStep] || conclusionHints[0];
    };
    conclusionRevealBtn.addEventListener('click', () => {
      setConclusionStep(conclusionStep >= conclusionCards.length ? 0 : conclusionStep + 1);
    });
    setConclusionStep(0);
  }

  const q2Toggle = $('q2Toggle');
  const hearingRangeAnswer = $('hearingRangeAnswer');
  if (q2Toggle && hearingRangeAnswer) {
    const q2Hint = $('q2Hint');
    q2Toggle.addEventListener('click', () => {
      const open = q2Toggle.getAttribute('aria-expanded') !== 'true';
      q2Toggle.setAttribute('aria-expanded', String(open));
      hearingRangeAnswer.hidden = !open;
      if (q2Hint) q2Hint.textContent = open ? '收起答案要点' : '点击查看答案要点';
    });
  }

  const randomBtn = $('randomBtn');
  if (randomBtn) {
    randomBtn.addEventListener('click', () => {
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
  let battlePreviewToken = 0;
  let battlePlaybackToken = 0;
  const coherentBaseCache = {};

  function clearPlaybackIndicators() {
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.remove('playing'));
    document.querySelectorAll('.battle-audio-preset').forEach((b) => b.classList.remove('is-playing'));
  }

  function stopAudio() {
    coherentPlayToken++;
    battlePlaybackToken++;
    if (currentSource) { try { currentSource.stop(); } catch (_) {} currentSource = null; }
    if (coherentOsc) { try { coherentOsc.stop(); } catch (_) {} coherentOsc = null; }
    if (fileAudio) { fileAudio.pause(); fileAudio.currentTime = 0; fileAudio = null; }
    clearPlaybackIndicators();
  }

  function playFile(src, btn) {
    stopAudio();
    const audio = new Audio(src);
    fileAudio = audio;
    audio.play().catch(() => {});
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.toggle('playing', b === btn));
    document.querySelectorAll('.battle-audio-preset').forEach((b) => b.classList.toggle('is-playing', b === btn));
    audio.onended = () => {
      if (fileAudio === audio) { fileAudio = null; if (btn) btn.classList.remove('playing', 'is-playing'); }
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
    const caption = $('audioGraphCaption');
    if (caption) {
      caption.classList.toggle('hidden', !isAudio);
      caption.textContent = isAudio ? importedAudio.name : '';
    }
    const title = $('redCardTitle');
    if (title) title.textContent = isAudio ? '导入音频 · 波形' : '设定发射参数，生成 AM 信号';
  }

  function clearImportedAudio() {
    if (!importedAudio) return;
    importedAudio = null;
    battleAudioPresets.forEach((b) => b.classList.remove('active'));
    if (battleAudioMsg) battleAudioMsg.textContent = '';
    stopAudio();
    updateImportedModeUI();
  }

  // 红蓝预设的波形图沿用原始 WAV 的采样；网页播放文件另行压缩，互不混用。
  const BUILTIN_AUDIO_PLOT_DATA = {
    audio1: [0, -0.1009, -0.2018, -0.3026, -0.4035, -0.5044, -0.6053, -0.7062, -0.6997, -0.552, -0.4042, -0.2565, -0.1087, 0.0391, 0.1868, 0.3346, 0.3866, 0.4234, 0.4602, 0.497, 0.5338, 0.5706, 0.6075, 0.5829, 0.4117, 0.2404, 0.0692, -0.1021, -0.2734, -0.4446, -0.6159, -0.6328, -0.5916, -0.5503, -0.5091, -0.4679, -0.4266, -0.3854, -0.3257, -0.1676, -0.0095, 0.1486, 0.3068, 0.4649, 0.623, 0.7811, 0.7779, 0.6623, 0.5468, 0.4312, 0.3157, 0.2001, 0.0846, -0.0309, -0.1399, -0.2489, -0.3579, -0.467, -0.576, -0.685, -0.794, -0.7775, -0.6091, -0.4407, -0.2723, -0.1039, 0.0645, 0.2329, 0.4013, 0.4508, 0.4847, 0.5186, 0.5524, 0.5863, 0.6202, 0.6541, 0.6182, 0.4312, 0.2441, 0.057, -0.13, -0.3171, -0.5041, -0.6912, -0.7001, -0.6489, -0.5976, -0.5463, -0.4951, -0.4438, -0.3925, -0.3206, -0.154, 0.0126, 0.1792, 0.3458, 0.5124, 0.6791, 0.8457, 0.8322, 0.7039, 0.5755, 0.4472, 0.3188, 0.1905, 0.0621, -0.0654, -0.1757, -0.286, -0.3963, -0.5066, -0.6169, -0.7272, -0.8375, -0.8101, -0.6295, -0.449, -0.2685, -0.0879, 0.0926, 0.2731, 0.4536, 0.497, 0.5261, 0.5552, 0.5842, 0.6133, 0.6424, 0.6714, 0.6248, 0.4291, 0.2335, 0.0378, -0.1578, -0.3535, -0.5491, -0.7448, -0.744, -0.6839, -0.6239, -0.5639, -0.5038, -0.4438, -0.3838, -0.3018, -0.1324, 0.0371, 0.2066, 0.3761, 0.5455, 0.715, 0.8845, 0.8601, 0.7226, 0.5851, 0.4476, 0.3101, 0.1726, 0.0351, -0.1004, -0.2077, -0.315, -0.4223, -0.5296, -0.6369, -0.7441, -0.8514, -0.8134, -0.6271, -0.4407, -0.2544, -0.068, 0.1184, 0.3047, 0.4911, 0.5257, 0.5483, 0.5708, 0.5934, 0.6159, 0.6385, 0.661, 0.6052, 0.4089, 0.2126, 0.0163, -0.1801, -0.3764, -0.5727, -0.769, -0.7578, -0.6912, -0.6246, -0.558, -0.4914, -0.4248, -0.3582, -0.2697, -0.1041, 0.0614, 0.227, 0.3925, 0.5581, 0.7236, 0.8891, 0.8543, 0.7129, 0.5715, 0.43, 0.2886, 0.1471, 0.0057, -0.1323, -0.2329, -0.3335, -0.4341, -0.5347, -0.6353, -0.7359, -0.8365, -0.7893, -0.6032, -0.4171, -0.231, -0.0449, 0.1412, 0.3273, 0.5134, 0.5378, 0.5532, 0.5687, 0.5841, 0.5995, 0.6149, 0.6303, 0.5676, 0.3768, 0.186, -0.0048, -0.1957, -0.3865, -0.5773, -0.7681, -0.7467, -0.6757, -0.6047, -0.5337, -0.4626, -0.3916, -0.3206, -0.2293, -0.0744, 0.0805, 0.2353, 0.3902, 0.5451, 0.7, 0.8549, 0.8119, 0.673, 0.5342, 0.3953, 0.2565, 0.1176, -0.0212, -0.1547, -0.2425, -0.3303, -0.4181, -0.5059, -0.5937, -0.6815, -0.7692, -0.717, -0.544, -0.371, -0.1979, -0.0249, 0.1481, 0.3212, 0.4942, 0.5063, 0.5132, 0.5201, 0.527, 0.5339, 0.5408, 0.5477, 0.4847, 0.3169, 0.1491, -0.0187, -0.1865, -0.3543, -0.5221, -0.6899, -0.6617, -0.5939, -0.526, -0.4581, -0.3902, -0.3224, -0.2545, -0.1708, -0.0428, 0.0852, 0.2132, 0.3412, 0.4692, 0.5972, 0.7252, 0.6809, 0.5609, 0.4409, 0.3209, 0.2009, 0.0809, -0.0391, -0.1524, -0.2189, -0.2855, -0.3521, -0.4186, -0.4852, -0.5517, -0.6183, -0.5693, -0.4287, -0.2882, -0.1477, -0.0071, 0.1334, 0.274, 0.4145, 0.416, 0.416, 0.416, 0.416, 0.416, 0.4159, 0.4159, 0.3615, 0.2321, 0.1027, -0.0266, -0.156, -0.2854, -0.4147, -0.5441, -0.5151, -0.4587, -0.4023, -0.3459, -0.2895, -0.2331, -0.1767, -0.1097, -0.0158, 0.0781, 0.172, 0.2659, 0.3599, 0.4538, 0.5477, 0.5083, 0.4159, 0.3235, 0.2311, 0.1388, 0.0464, -0.046, -0.1315, -0.1775, -0.2235, -0.2695, -0.3154, -0.3614, -0.4074, -0.4534, -0.4119, -0.3069, -0.2019, -0.0969, 0.0081, 0.1131, 0.2181, 0.322, 0.319, 0.316, 0.313, 0.3101, 0.3071, 0.3041, 0.3011, 0.2564, 0.159, 0.0615, -0.0359, -0.1334, -0.2308, -0.3282, -0.4257, -0.3981, -0.3525, -0.3069, -0.2612, -0.2156, -0.17, -0.1244, -0.0698, 0.0052, 0.0801, 0.1551, 0.23, 0.305, 0.3799, 0.4549, 0.4163, 0.3372, 0.258, 0.1789, 0.0998, 0.0206, -0.0585, -0.1312, -0.1721, -0.2129, -0.2538, -0.2947, -0.3355, -0.3764, -0.4172, -0.3727, -0.2712, -0.1696, -0.0681, 0.0334, 0.1349, 0.2365, 0.3347, 0.3311, 0.3274, 0.3238, 0.3202, 0.3166, 0.313, 0.3094, 0.2575, 0.1496, 0.0418, -0.0661, -0.1739, -0.2817, -0.3896, -0.4974, -0.4597, -0.4049, -0.35, -0.2951, -0.2403, -0.1854, -0.1306, -0.0638, 0.0276, 0.119, 0.2104, 0.3017, 0.3931, 0.4845, 0.5759, 0.52, 0.4172, 0.3143, 0.2114, 0.1085, 0.0056, -0.0973, -0.1901, -0.2399, -0.2896, -0.3394, -0.3892, -0.4389, -0.4887, -0.5385, -0.4744, -0.341, -0.2076, -0.0742, 0.0592, 0.1927, 0.3261, 0.452, 0.4419, 0.4319, 0.4218, 0.4118, 0.4017, 0.3917, 0.3816, 0.311, 0.1758, 0.0406, -0.0946, -0.2298, -0.365, -0.5002, -0.6353, -0.5796, -0.5062, -0.4329, -0.3596, -0.2862, -0.2129, -0.1395, -0.0549, 0.051, 0.1569, 0.2628, 0.3688, 0.4747, 0.5806, 0.6865, 0.6129, 0.4883, 0.3638, 0.2392, 0.1147, -0.0099, -0.1344, -0.2436, -0.2954, -0.3472, -0.3991, -0.4509, -0.5027, -0.5545, -0.6063, -0.5269, -0.3744, -0.2219, -0.0694, 0.0832, 0.2357, 0.3882, 0.5282, 0.5115, 0.4948, 0.4781, 0.4614, 0.4447, 0.428, 0.4113, 0.3269, 0.1762, 0.0255, -0.1253, -0.276, -0.4267, -0.5775, -0.7282, -0.656, -0.5689, -0.4817, -0.3945, -0.3073, -0.2202, -0.133, -0.035, 0.0816, 0.1982, 0.3148, 0.4314, 0.548, 0.6645, 0.7811, 0.6887, 0.5439, 0.3992, 0.2545, 0.1097, -0.035, -0.1797, -0.3034, -0.357, -0.4107, -0.4644, -0.518, -0.5717, -0.6254, -0.679, -0.5818, -0.4079, -0.2341, -0.0602, 0.1136, 0.2875, 0.4614, 0.6164, 0.591, 0.5657, 0.5403, 0.515, 0.4896, 0.4643, 0.4389, 0.3402, 0.1755, 0.0108, -0.1539, -0.3186, -0.4834, -0.6481, -0.8128, -0.7231, -0.6222, -0.5213, -0.4203, -0.3194, -0.2185, -0.1176, -0.0097, 0.1091, 0.228, 0.3468, 0.4657, 0.5845, 0.7033, 0.8222, 0.7166, 0.562, 0.4075, 0.253, 0.0984, -0.0561, -0.2106, -0.3383, -0.3865, -0.4347, -0.4829, -0.5311, -0.5793, -0.6275, -0.6757, -0.5707, -0.3951, -0.2195, -0.0439, 0.1317, 0.3073, 0.4829, 0.6346, 0.6032, 0.5718, 0.5404, 0.5089, 0.4775, 0.4461, 0.4147, 0.312, 0.1503, -0.0114, -0.1731, -0.3348, -0.4965, -0.6582, -0.8199, -0.7204, -0.6153, -0.5103, -0.4052, -0.3001, -0.195, -0.0899, 0.0194, 0.1348, 0.2502, 0.3656, 0.481, 0.5964, 0.7118, 0.8272, 0.7116, 0.5526, 0.3936, 0.2346, 0.0756, -0.0835, -0.2425, -0.37, -0.4141, -0.4582, -0.5023, -0.5464, -0.5904, -0.6345, -0.6786, -0.5642, -0.3835, -0.2029, -0.0222, 0.1584, 0.3391, 0.5198, 0.6705, 0.6322, 0.594, 0.5558, 0.5176, 0.4794, 0.4411, 0.4029, 0.2937, 0.1306, -0.0324, -0.1955, -0.3586, -0.5217, -0.6848, -0.8478],
    audio2: [0.9606, 0.8265, 0.6924, 0.5582, 0.4241, 0.2899, 0.1558, 0.0217, -0.1125, -0.2466, -0.3808, -0.5149, -0.5551, -0.5292, -0.5033, -0.4774, -0.4516, -0.4257, -0.3998, -0.374, -0.3481, -0.3222, -0.2963, -0.2574, -0.1569, -0.0564, 0.0441, 0.1446, 0.2451, 0.3456, 0.4461, 0.5466, 0.6471, 0.7476, 0.8481, 0.7643, 0.6229, 0.4815, 0.3401, 0.1987, 0.0573, -0.0841, -0.2255, -0.3669, -0.5083, -0.6497, -0.7177, -0.6491, -0.5805, -0.5118, -0.4432, -0.3746, -0.306, -0.2373, -0.1687, -0.1001, -0.0314, 0.0372, 0.0887, 0.1392, 0.1896, 0.24, 0.2904, 0.3408, 0.3912, 0.4416, 0.492, 0.5424, 0.5928, 0.5551, 0.4373, 0.3195, 0.2017, 0.0839, -0.0339, -0.1517, -0.2695, -0.3873, -0.5051, -0.6229, -0.7179, -0.6303, -0.5427, -0.4552, -0.3676, -0.28, -0.1925, -0.1049, -0.0173, 0.0702, 0.1578, 0.2454, 0.2767, 0.2836, 0.2906, 0.2976, 0.3046, 0.3115, 0.3185, 0.3255, 0.3325, 0.3395, 0.3464, 0.3259, 0.2364, 0.147, 0.0576, -0.0319, -0.1213, -0.2108, -0.3002, -0.3896, -0.4791, -0.5685, -0.6579, -0.5833, -0.4848, -0.3862, -0.2877, -0.1892, -0.0907, 0.0078, 0.1063, 0.2048, 0.3034, 0.4019, 0.4422, 0.4142, 0.3863, 0.3583, 0.3304, 0.3024, 0.2745, 0.2465, 0.2186, 0.1906, 0.1627, 0.1327, 0.0631, -0.0066, -0.0763, -0.146, -0.2157, -0.2853, -0.355, -0.4247, -0.4944, -0.564, -0.6337, -0.5848, -0.4676, -0.3504, -0.2333, -0.1161, 0.001, 0.1182, 0.2354, 0.3525, 0.4697, 0.5869, 0.6625, 0.5926, 0.5228, 0.4529, 0.3831, 0.3133, 0.2434, 0.1736, 0.1038, 0.0339, -0.0359, -0.1057, -0.1534, -0.1958, -0.2382, -0.2807, -0.3231, -0.3655, -0.4079, -0.4504, -0.4928, -0.5352, -0.5777, -0.5517, -0.4219, -0.292, -0.1622, -0.0323, 0.0975, 0.2274, 0.3572, 0.4871, 0.6169, 0.7468, 0.8766, 0.7658, 0.6511, 0.5364, 0.4217, 0.307, 0.1922, 0.0775, -0.0372, -0.1519, -0.2666, -0.3813, -0.4287, -0.4257, -0.4226, -0.4196, -0.4165, -0.4135, -0.4104, -0.4074, -0.4043, -0.4013, -0.3982, -0.3775, -0.2635, -0.1494, -0.0354, 0.0787, 0.1927, 0.3068, 0.4208, 0.5349, 0.6489, 0.763, 0.877, 0.8027, 0.6642, 0.5257, 0.3873, 0.2488, 0.1104, -0.0281, -0.1666, -0.305, -0.4435, -0.582, -0.6571, -0.6057, -0.5542, -0.5028, -0.4513, -0.3998, -0.3484, -0.2969, -0.2455, -0.194, -0.1425, -0.0911, -0.0203, 0.0521, 0.1245, 0.1969, 0.2693, 0.3418, 0.4142, 0.4866, 0.559, 0.6314, 0.7039, 0.6721, 0.5394, 0.4068, 0.2741, 0.1414, 0.0087, -0.1239, -0.2566, -0.3893, -0.5219, -0.6546, -0.7665, -0.6812, -0.5958, -0.5104, -0.425, -0.3397, -0.2543, -0.1689, -0.0836, 0.0018, 0.0872, 0.1725, 0.2186, 0.2464, 0.2742, 0.302, 0.3299, 0.3577, 0.3855, 0.4133, 0.4411, 0.4689, 0.4967, 0.4854, 0.3685, 0.2515, 0.1346, 0.0177, -0.0993, -0.2162, -0.3332, -0.4501, -0.5671, -0.684, -0.801, -0.7216, -0.6095, -0.4975, -0.3854, -0.2733, -0.1612, -0.0491, 0.0629, 0.175, 0.2871, 0.3992, 0.4546, 0.4391, 0.4237, 0.4082, 0.3928, 0.3773, 0.3619, 0.3464, 0.331, 0.3155, 0.3001, 0.282, 0.1849, 0.0878, -0.0093, -0.1064, -0.2035, -0.3006, -0.3977, -0.4948, -0.5919, -0.689, -0.7861, -0.7407, -0.6076, -0.4745, -0.3414, -0.2082, -0.0751, 0.058, 0.1911, 0.3242, 0.4573, 0.5904, 0.6834, 0.6224, 0.5615, 0.5005, 0.4395, 0.3785, 0.3175, 0.2565, 0.1955, 0.1346, 0.0736, 0.0126, -0.0472, -0.1067, -0.1662, -0.2257, -0.2852, -0.3447, -0.4042, -0.4637, -0.5232, -0.5827, -0.6422, -0.6302, -0.502, -0.3737, -0.2455, -0.1172, 0.011, 0.1392, 0.2675, 0.3957, 0.5239, 0.6522, 0.7804, 0.6953, 0.6033, 0.5112, 0.4191, 0.3271, 0.235, 0.1429, 0.0508, -0.0412, -0.1333, -0.2254, -0.274, -0.2879, -0.3019, -0.3158, -0.3297, -0.3436, -0.3575, -0.3714, -0.3854, -0.3993, -0.4132, -0.4104, -0.3074, -0.2045, -0.1015, 0.0015, 0.1045, 0.2074, 0.3104, 0.4134, 0.5164, 0.6193, 0.7223, 0.6716, 0.564, 0.4564, 0.3489, 0.2413, 0.1337, 0.0262, -0.0814, -0.189, -0.2965, -0.4041, -0.4694, -0.444, -0.4186, -0.3932, -0.3678, -0.3423, -0.3169, -0.2915, -0.2661, -0.2407, -0.2152, -0.1898, -0.1137, -0.0322, 0.0493, 0.1308, 0.2123, 0.2938, 0.3753, 0.4568, 0.5383, 0.6198, 0.7013, 0.6795, 0.5511, 0.4227, 0.2943, 0.1659, 0.0375, -0.0909, -0.2193, -0.3477, -0.4761, -0.6045, -0.7171, -0.6462, -0.5754, -0.5045, -0.4336, -0.3627, -0.2919, -0.221, -0.1501, -0.0793, -0.0084, 0.0625, 0.1201, 0.1712, 0.2223, 0.2734, 0.3245, 0.3756, 0.4267, 0.4778, 0.5288, 0.5799, 0.631, 0.6344, 0.4975, 0.3606, 0.2238, 0.0869, -0.0499, -0.1868, -0.3237, -0.4605, -0.5974, -0.7342, -0.8711, -0.7987, -0.6868, -0.5749, -0.463, -0.3511, -0.2392, -0.1273, -0.0154, 0.0966, 0.2085, 0.3204, 0.3853, 0.3877, 0.39, 0.3923, 0.3947, 0.397, 0.3994, 0.4017, 0.4041, 0.4064, 0.4087, 0.4093, 0.3008, 0.1923, 0.0837, -0.0248, -0.1333, -0.2419, -0.3504, -0.4589, -0.5674, -0.676, -0.7845, -0.7539, -0.6318, -0.5096, -0.3875, -0.2654, -0.1432, -0.0211, 0.101, 0.2232, 0.3453, 0.4674, 0.5587, 0.519, 0.4793, 0.4396, 0.3999, 0.3602, 0.3205, 0.2809, 0.2412, 0.2015, 0.1618, 0.1221, 0.0602, -0.008, -0.0762, -0.1444, -0.2126, -0.2808, -0.349, -0.4172, -0.4854, -0.5537, -0.6219, -0.6222, -0.5047, -0.3871, -0.2696, -0.152, -0.0344, 0.0831, 0.2007, 0.3182, 0.4358, 0.5534, 0.6709, 0.6078, 0.5357, 0.4636, 0.3914, 0.3193, 0.2472, 0.175, 0.1029, 0.0308, -0.0413, -0.1135, -0.1639, -0.1959, -0.2278, -0.2597, -0.2917, -0.3236, -0.3556, -0.3875, -0.4195, -0.4514, -0.4834, -0.497, -0.3849, -0.2727, -0.1606, -0.0484, 0.0637, 0.1759, 0.288, 0.4002, 0.5123, 0.6245, 0.7366, 0.6954, 0.5927, 0.4901, 0.3875, 0.2849, 0.1823, 0.0797, -0.0229, -0.1255, -0.2282, -0.3308, -0.3998, -0.3911, -0.3824, -0.3737, -0.365, -0.3563, -0.3476, -0.3389, -0.3302, -0.3216, -0.3129, -0.3042, -0.219, -0.1243, -0.0295, 0.0652, 0.1599, 0.2547, 0.3494, 0.4441, 0.5389, 0.6336, 0.7283, 0.7193, 0.5961, 0.4728, 0.3496, 0.2264, 0.1032, -0.0201, -0.1433, -0.2665, -0.3897, -0.513, -0.6251, -0.5736, -0.5221, -0.4706, -0.419, -0.3675, -0.316, -0.2645, -0.213, -0.1615, -0.11, -0.0585, 0.0016, 0.0661, 0.1307, 0.1953, 0.2598, 0.3244, 0.389, 0.4535, 0.5181, 0.5827, 0.6472, 0.6652, 0.5343, 0.4034, 0.2725, 0.1416, 0.0107, -0.1202, -0.2512, -0.3821, -0.513, -0.6439, -0.7748, -0.7221, -0.6306, -0.539, -0.4475, -0.356, -0.2644, -0.1729, -0.0813, 0.0102, 0.1017, 0.1933, 0.2564, 0.279, 0.3015, 0.3241, 0.3467, 0.3693, 0.3919, 0.4145, 0.4371, 0.4597, 0.4823, 0.5049],
    audio3: [-0.3756, -0.3378, -0.2999, -0.262, -0.2241, -0.1862, -0.1484, -0.1105, -0.0726, -0.0347, 0.0032, 0.041, 0.0789, 0.1168, 0.1547, 0.1926, 0.205, 0.2067, 0.2084, 0.21, 0.2117, 0.2134, 0.215, 0.2167, 0.2184, 0.22, 0.2217, 0.2234, 0.225, 0.2267, 0.2284, 0.218, 0.1898, 0.1617, 0.1335, 0.1054, 0.0773, 0.0491, 0.021, -0.0072, -0.0353, -0.0635, -0.0916, -0.1198, -0.1479, -0.1761, -0.202, -0.2088, -0.2156, -0.2224, -0.2292, -0.236, -0.2428, -0.2496, -0.2564, -0.2632, -0.27, -0.2768, -0.2836, -0.2904, -0.2972, -0.304, -0.2606, -0.2054, -0.1501, -0.0949, -0.0396, 0.0156, 0.0709, 0.1261, 0.1814, 0.2366, 0.2919, 0.3471, 0.4024, 0.4576, 0.5129, 0.5163, 0.4702, 0.424, 0.3778, 0.3317, 0.2855, 0.2394, 0.1932, 0.147, 0.1009, 0.0547, 0.0086, -0.0376, -0.0838, -0.1299, -0.1677, -0.1742, -0.1808, -0.1874, -0.194, -0.2006, -0.2071, -0.2137, -0.2203, -0.2269, -0.2335, -0.24, -0.2466, -0.2532, -0.2598, -0.2663, -0.2365, -0.2032, -0.17, -0.1367, -0.1035, -0.0702, -0.037, -0.0037, 0.0295, 0.0628, 0.096, 0.1292, 0.1625, 0.1957, 0.229, 0.2321, 0.2165, 0.2009, 0.1853, 0.1697, 0.1541, 0.1385, 0.1229, 0.1073, 0.0916, 0.076, 0.0604, 0.0448, 0.0292, 0.0136, 0.0026, 0.0012, -0.0001, -0.0015, -0.0029, -0.0042, -0.0056, -0.0069, -0.0083, -0.0096, -0.011, -0.0123, -0.0137, -0.015, -0.0164, -0.0178, -0.0238, -0.0297, -0.0357, -0.0416, -0.0476, -0.0536, -0.0595, -0.0655, -0.0714, -0.0774, -0.0833, -0.0893, -0.0952, -0.1012, -0.1071, -0.1021, -0.0929, -0.0837, -0.0745, -0.0653, -0.0561, -0.0469, -0.0376, -0.0284, -0.0192, -0.01, -0.0008, 0.0084, 0.0176, 0.0268, 0.0361, 0.0455, 0.0549, 0.0644, 0.0738, 0.0832, 0.0926, 0.102, 0.1114, 0.1208, 0.1302, 0.1396, 0.149, 0.1584, 0.1678, 0.1729, 0.1486, 0.1242, 0.0999, 0.0756, 0.0512, 0.0269, 0.0025, -0.0218, -0.0462, -0.0705, -0.0948, -0.1192, -0.1435, -0.1679, -0.1922, -0.18, -0.1603, -0.1406, -0.1209, -0.1012, -0.0815, -0.0618, -0.0421, -0.0224, -0.0027, 0.017, 0.0367, 0.0564, 0.0761, 0.0958, 0.0923, 0.0683, 0.0443, 0.0203, -0.0037, -0.0277, -0.0517, -0.0757, -0.0997, -0.1237, -0.1477, -0.1717, -0.1957, -0.2197, -0.2437, -0.2487, -0.1917, -0.1347, -0.0777, -0.0207, 0.0364, 0.0934, 0.1504, 0.2074, 0.2644, 0.3215, 0.3785, 0.4355, 0.4925, 0.5495, 0.6066, 0.5309, 0.4463, 0.3616, 0.2769, 0.1923, 0.1076, 0.0229, -0.0617, -0.1464, -0.231, -0.3157, -0.4004, -0.485, -0.5697, -0.6544, -0.64, -0.5694, -0.4988, -0.4283, -0.3577, -0.2871, -0.2166, -0.146, -0.0754, -0.0049, 0.0657, 0.1363, 0.2068, 0.2774, 0.348, 0.3813, 0.3426, 0.3039, 0.2653, 0.2266, 0.1879, 0.1492, 0.1105, 0.0718, 0.0331, -0.0056, -0.0443, -0.083, -0.1217, -0.1604, -0.196, -0.1627, -0.1294, -0.096, -0.0627, -0.0294, 0.0039, 0.0373, 0.0706, 0.1039, 0.1372, 0.1706, 0.2039, 0.2372, 0.2705, 0.3039, 0.2812, 0.2393, 0.1975, 0.1556, 0.1137, 0.0718, 0.03, -0.0119, -0.0538, -0.0957, -0.1375, -0.1794, -0.2213, -0.2631, -0.305, -0.3208, -0.3041, -0.2875, -0.2709, -0.2542, -0.2376, -0.221, -0.2043, -0.1877, -0.1711, -0.1544, -0.1378, -0.1212, -0.1045, -0.0879, -0.0679, -0.029, 0.0099, 0.0488, 0.0877, 0.1266, 0.1655, 0.2044, 0.2433, 0.2822, 0.3211, 0.36, 0.3989, 0.4378, 0.4768, 0.5157, 0.4643, 0.3971, 0.3298, 0.2626, 0.1954, 0.1282, 0.061, -0.0062, -0.0734, -0.1406, -0.2078, -0.275, -0.3422, -0.4094, -0.4766, -0.4829, -0.44, -0.3971, -0.3542, -0.3113, -0.2684, -0.2255, -0.1826, -0.1397, -0.0968, -0.0539, -0.011, 0.0319, 0.0748, 0.1177, 0.1481, 0.1419, 0.1357, 0.1295, 0.1233, 0.1171, 0.1109, 0.1047, 0.0985, 0.0923, 0.0861, 0.0799, 0.0737, 0.0675, 0.0613, 0.0551, 0.0526, 0.0503, 0.048, 0.0456, 0.0433, 0.041, 0.0386, 0.0363, 0.0339, 0.0316, 0.0293, 0.0269, 0.0246, 0.0223, 0.0199, 0.0143, 0.007, -0.0003, -0.0076, -0.015, -0.0223, -0.0296, -0.0369, -0.0442, -0.0515, -0.0589, -0.0662, -0.0735, -0.0808, -0.0881, -0.0904, -0.0837, -0.077, -0.0703, -0.0636, -0.0569, -0.0502, -0.0435, -0.0369, -0.0302, -0.0235, -0.0168, -0.0101, -0.0034, 0.0033, 0.0099, 0.0157, 0.0216, 0.0274, 0.0332, 0.039, 0.0449, 0.0507, 0.0565, 0.0623, 0.0681, 0.074, 0.0798, 0.0856, 0.0914, 0.0972, 0.0892, 0.0768, 0.0645, 0.0522, 0.0398, 0.0275, 0.0152, 0.0029, -0.0095, -0.0218, -0.0341, -0.0465, -0.0588, -0.0711, -0.0834, -0.0881, -0.084, -0.0799, -0.0758, -0.0717, -0.0676, -0.0635, -0.0594, -0.0553, -0.0512, -0.0471, -0.043, -0.0389, -0.0348, -0.0307, -0.0253, -0.0136, -0.002, 0.0097, 0.0214, 0.0331, 0.0447, 0.0564, 0.0681, 0.0798, 0.0914, 0.1031, 0.1148, 0.1265, 0.1381, 0.1498, 0.1343, 0.1149, 0.0954, 0.076, 0.0565, 0.0371, 0.0176, -0.0018, -0.0213, -0.0408, -0.0602, -0.0797, -0.0991, -0.1186, -0.138, -0.1422, -0.135, -0.1278, -0.1206, -0.1134, -0.1062, -0.099, -0.0918, -0.0846, -0.0774, -0.0702, -0.063, -0.0558, -0.0487, -0.0415, -0.0315, -0.0145, 0.0025, 0.0196, 0.0366, 0.0537, 0.0707, 0.0878, 0.1048, 0.1218, 0.1389, 0.1559, 0.173, 0.19, 0.2071, 0.2241, 0.1974, 0.1698, 0.1421, 0.1145, 0.0868, 0.0592, 0.0315, 0.0039, -0.0238, -0.0514, -0.0791, -0.1067, -0.1344, -0.162, -0.1897, -0.1886, -0.174, -0.1595, -0.1449, -0.1304, -0.1158, -0.1013, -0.0867, -0.0722, -0.0576, -0.0431, -0.0285, -0.014, 0.0006, 0.0151, 0.0248, 0.0267, 0.0286, 0.0305, 0.0324, 0.0343, 0.0362, 0.0381, 0.04, 0.0419, 0.0438, 0.0457, 0.0477, 0.0496, 0.0515, 0.0526, 0.0461, 0.0396, 0.0331, 0.0265, 0.02, 0.0135, 0.0069, 0.0004, -0.0061, -0.0126, -0.0192, -0.0257, -0.0322, -0.0387, -0.0453, -0.034, -0.0178, -0.0017, 0.0145, 0.0306, 0.0468, 0.0629, 0.0791, 0.0952, 0.1114, 0.1275, 0.1436, 0.1598, 0.1759, 0.1921, 0.1781, 0.1328, 0.0875, 0.0422, -0.0031, -0.0484, -0.0938, -0.1391, -0.1844, -0.2297, -0.275, -0.3203, -0.3656, -0.411, -0.4563, -0.4793, -0.4082, -0.3371, -0.2661, -0.195, -0.1239, -0.0528, 0.0183, 0.0893, 0.1604, 0.2315, 0.3026, 0.3737, 0.4447, 0.5158, 0.5869, 0.5353, 0.4692, 0.403, 0.3368, 0.2706, 0.2045, 0.1383, 0.0721, 0.006, -0.0602, -0.1264, -0.1926, -0.2587, -0.3249, -0.3911, -0.3903, -0.344, -0.2977, -0.2515, -0.2052, -0.159, -0.1127, -0.0665, -0.0202, 0.0261, 0.0723, 0.1186, 0.1648, 0.2111, 0.2573, 0.276, 0.2297, 0.1834, 0.1371, 0.0908, 0.0445, -0.0018, -0.0481, -0.0944, -0.1407, -0.187, -0.2333, -0.2796, -0.3259, -0.3722, -0.4185],
  };

  function buildAudioPlotData(info) {
    // 预设音频的播放文件已为轻量 MP3；这一段波形必须继续来自原始 WAV 采样，
    // 才能保持原来的载波疏密、幅度和噪声细节。用户导入的文件仍走原有解码逻辑。
    const restored = info.key ? BUILTIN_AUDIO_PLOT_DATA[info.key] : null;
    if (restored) {
      info.plotWindowMs = 0.5;
      return restored;
    }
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
    // 音频3 是带噪挑战音频：在原始采样上叠加确定性的细小毛刺，让红色波形一眼可见“带有噪声”。
    if (info.key === 'audio3') {
      const rawTrace = info.plotData;
      const noisyTrace = new Float32Array(rawTrace.length);
      for (let i = 0; i < rawTrace.length; i++) {
        noisyTrace[i] = rawTrace[i] + .11 * hashNoise(i * 7919 + 101) + .035 * hashNoise(i * 104729 + 37);
      }
      info.plotData = noisyTrace;
    }
    if (battleAudioMsg) battleAudioMsg.textContent = '波形与数据已就绪 · 仅在本机处理';
    updateImportedModeUI();
    scheduleRender();
  }

  async function loadBattleAudio(arrayBuffer, name, playSrc, btn, param, key, requestToken, playToken) {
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
      if (requestToken != null && requestToken !== battlePreviewToken) return;
      setImportedAudio(info);
      if (playSrc && (requestToken == null || playToken === battlePlaybackToken)) {
        playFile(playSrc, btn || battleAddFileBtn);
      }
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
      stopAudio();
      applyAudioPresetParams(btn);
      battleAudioPresets.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const requestToken = ++battlePreviewToken;
      // 切换预设时 applyAudioPresetParams 可能触发 clearImportedAudio() -> stopAudio()，
      // 因此播放令牌要在参数同步完成后再取，避免误把本次试听判为已取消。
      const playToken = battlePlaybackToken;
      if (battleAudioMsg) battleAudioMsg.textContent = '正在读取音频，生成波形与数据…';
      try {
        const response = await fetch(src);
        const buffer = await response.arrayBuffer();
        if (requestToken !== battlePreviewToken) return;
        await loadBattleAudio(buffer, btn.textContent.trim(), src, btn, btn.dataset.param || '', key, requestToken, playToken);
      } catch (err) {
        if (requestToken === battlePreviewToken && battleAudioMsg) battleAudioMsg.textContent = '无法读取音频：请稍后重试。';
      }
    });
  });

  const pauseAudioBtn = $('pauseAudioBtn');
  if (pauseAudioBtn) {
    pauseAudioBtn.addEventListener('click', () => {
      stopAudio();
      if (battleAudioMsg) battleAudioMsg.textContent = '已暂停音乐 · 可重新点选音频或发起解调挑战。';
    });
  }

  if (battleAddFileBtn && battleAudioFile) {
    battleAddFileBtn.addEventListener('click', () => battleAudioFile.click());
    battleAudioFile.addEventListener('change', async () => {
      const file = battleAudioFile.files && battleAudioFile.files[0];
      if (!file) return;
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

  // 波形追问：答案默认收起，点击对应问题后才揭晓。
  document.querySelectorAll('.lec-q-card').forEach((card) => {
    const answer = document.getElementById(card.getAttribute('aria-controls') || '');
    const hint = card.querySelector('.lec-q-hint');
    if (!answer) return;
    card.addEventListener('click', () => {
      const open = answer.hidden;
      answer.hidden = !open;
      card.setAttribute('aria-expanded', String(open));
      if (hint) hint.textContent = open ? '点击收起' : '点击揭晓';
    });
  });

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

  /* ==================================================================
     十三、PPT 第19页动画复刻：相干解调——把频谱搬回原点
     ================================================================== */
  const p19Card = $('ppt19Card');
  if (p19Card) {
    const p19Svg = $('ppt19Svg');
    const p19Next = $('ppt19Next');
    const p19Play = $('ppt19Play');
    const p19Reset = $('ppt19Reset');
    const p19StepLabel = $('ppt19StepLabel');
    const p19Hint = $('ppt19Hint');
    const p19TopOrig = $('ppt19TopOrig');
    const p19TopLeft = $('ppt19TopLeft');
    const p19TopRight = $('ppt19TopRight');
    const p19OuterLeft = $('ppt19BottomOuterLeft');
    const p19OuterRight = $('ppt19BottomOuterRight');
    const p19InnerLeft = $('ppt19BottomInnerLeft');
    const p19InnerRight = $('ppt19BottomInnerRight');
    const p19Merged = $('ppt19BottomMerged');
    const p19LabelF = $('ppt19LabelF');
    const p19TopLabelReveal = $('ppt19TopLabelReveal');
    const p19BoxReveal = $('ppt19BoxReveal');
    const p19Reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const p19Labels = [
      '初始 · 调制回顾',
      '第1步 / 3 · 调制搬到 ±ω₀',
      '第2步 / 3 · 再乘载波，搬回原点',
      '第3步 / 3 · LPF 取出基带'
    ];
    const p19Hints = [
      'F(ω) + 2πA₀δω 与 C(ω) 卷积：在 −ω₀ 和 +ω₀ 各出现一份已调信号频谱。',
      '第一段：基带频谱复制成两份，从 0 分别搬到 −ω₀、+ω₀，成为 S_AM(ω)。',
      '第二段：S_AM(ω) 再与 C(ω) 相乘，−2ω₀、0、+2ω₀ 各有一份；原点处两份基带副本叠加。',
      '第三段：虚线框（LPF）只留下原点附近的基带副本，高频副本被滤除——频谱搬回原点。'
    ];
    let p19Step = 0;
    let p19Busy = false;
    let p19Token = 0;

    const p19SetCopy = (el, x, y, sy, opacity) => {
      if (!el) return;
      el.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(1 ' + sy + ')');
      el.setAttribute('opacity', String(opacity));
    };
    const p19Ease = (p) => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const p19Tween = (token, duration, step) => new Promise((resolve) => {
      let start = 0;
      const tick = (now) => {
        if (token !== p19Token) { resolve(false); return; }
        if (!start) start = now;
        const p = Math.min(1, (now - start) / duration);
        step(p);
        if (p < 1) window.requestAnimationFrame(tick); else resolve(true);
      };
      window.requestAnimationFrame(tick);
    });
    const p19Wait = (ms, token) => new Promise((resolve) => {
      window.setTimeout(() => resolve(token === p19Token), ms);
    });

    function p19ApplyState(st) {
      if (st < 1) {
        p19SetCopy(p19TopOrig, 279, 300, 1, 1);
        p19SetCopy(p19TopLeft, 279, 300, .65, 0);
        p19SetCopy(p19TopRight, 279, 300, .65, 0);
        p19LabelF.setAttribute('opacity', '1');
        p19TopLabelReveal.setAttribute('height', '0');
      } else {
        p19SetCopy(p19TopOrig, 279, 300, .65, 0);
        p19SetCopy(p19TopLeft, 145, 300, .65, 1);
        p19SetCopy(p19TopRight, 413, 300, .65, 1);
        p19LabelF.setAttribute('opacity', '0');
        p19TopLabelReveal.setAttribute('height', '47');
      }
      if (st < 2) {
        p19SetCopy(p19OuterLeft, 438.5, 502, 1, 1);
        p19SetCopy(p19OuterRight, 761.8, 502, 1, 1);
        p19SetCopy(p19InnerLeft, 438.5, 502, .65, 0);
        p19SetCopy(p19InnerRight, 761.8, 502, .65, 0);
        p19SetCopy(p19Merged, 600, 502, .55, 0);
      } else {
        p19SetCopy(p19OuterLeft, 274.2, 502, .65, 1);
        p19SetCopy(p19OuterRight, 925.7, 502, .65, 1);
        p19SetCopy(p19InnerLeft, 600, 502, .65, 0);
        p19SetCopy(p19InnerRight, 600, 502, .65, 0);
        p19SetCopy(p19Merged, 600, 502, 1, 1);
      }
      p19BoxReveal.setAttribute('height', st >= 3 ? '90' : '0');
    }

    function p19Sync() {
      p19StepLabel.textContent = p19Labels[p19Step];
      p19Hint.textContent = p19Hints[p19Step];
      p19Next.disabled = p19Busy || p19Step >= 3;
      p19Play.disabled = p19Busy;
      p19Play.textContent = p19Busy ? '播放中…' : (p19Step >= 3 ? '↻ 再播整段' : '▶ 播放整段');
    }

    /* 本振频差实验：四步观察 S_AM(ω) → 同频相乘 → 频差 2 MHz → 频差 5 MHz。 */
    const p19DfLab = $('p19DfLab');
    const p19DfButtons = Array.from(document.querySelectorAll('.p19-df-btn'));
    const p19DfNodes = {
      outerLeft: $('p19DfOuterLeft'),
      outerRight: $('p19DfOuterRight'),
      innerLeft: $('p19DfInnerLeft'),
      innerRight: $('p19DfInnerRight'),
      merged: $('p19DfMerged')
    };
    const p19DfBadge = $('p19DfBadge');
    const p19DfMsg = $('p19DfMsg');
    const p19DfVerdict = $('p19DfVerdict');
    const p19DfSvgDesc = $('p19DfSvgDesc');
    const p19DfTickLines = [0, 1, 2, 3, 4].map((i) => $('p19DfTickLine' + i));
    const p19DfTickTexts = [0, 1, 2, 3, 4].map((i) => $('p19DfTickText' + i));
    const p19DfTickRef = { xs: [264, 432, 600, 768, 936], labels: ['−2ω₀', '−ω₀', '0', 'ω₀', '2ω₀'] };
    const p19DfTickShiftedLabels = ['−(2ω₀+Δf)', '−Δf', '0', '+Δf', '+(2ω₀+Δf)'];
    const p19DfProfiles = {
      init: {
        badge: '初始 · 调制后的频谱',
        msg: 'AM 已调信号占据两个边带：两份频谱副本分别位于 −ω₀ 与 +ω₀。',
        verdict: '观察：两份边带',
        tone: 'note',
        detuned: false,
        desc: '初始状态：AM 已调信号的两份频谱副本分别位于 −ω₀ 和 +ω₀。'
      },
      same: {
        badge: '同频 · Δf = 0',
        msg: '与同频本地载波相乘：谱峰移到 −2ω₀、0、+2ω₀，原点处两份基带副本叠加。',
        verdict: '基带落在原点',
        tone: 'ok',
        detuned: false,
        desc: '同频相乘后，频谱出现在 −2ω₀、0、+2ω₀，其中原点处由两份基带副本叠加。'
      },
      '2': {
        badge: '频差 Δf = 2 MHz',
        msg: '内圈两份基带副本移到 −2 MHz 与 +2 MHz，外圈副本移到 −(2ω₀+Δf) 与 +(2ω₀+Δf)；四份副本互不叠加，波形保持单份幅度。',
        verdict: '原点没有基带分量',
        tone: 'blocked',
        detuned: true,
        desc: '频率差为 2 MHz 时，相乘后的四份频谱副本分别位于 −(2ω₀+2 MHz)、−2 MHz、+2 MHz、+(2ω₀+2 MHz)。'
      },
      '5': {
        badge: '频差 Δf = 5 MHz',
        msg: '内圈两份基带副本移到 −5 MHz 与 +5 MHz，离原点更远；外圈副本也随之外移。四份副本互不叠加，波形保持单份幅度。',
        verdict: '原点没有基带分量',
        tone: 'blocked',
        detuned: true,
        desc: '频率差为 5 MHz 时，相乘后的四份频谱副本分别位于 −(2ω₀+5 MHz)、−5 MHz、+5 MHz、+(2ω₀+5 MHz)。'
      }
    };
    // 示意取 f0=6 MHz，比例 28 单位/MHz，中心在 x=600。
    const p19DfLayouts = {
      init: {
        outerLeft: { x: 432, sy: 1, op: 1 }, outerRight: { x: 768, sy: 1, op: 1 },
        innerLeft: { x: 432, sy: 1, op: 0 }, innerRight: { x: 768, sy: 1, op: 0 }, merged: { x: 600, sy: 1, op: 0 }
      },
      same: {
        outerLeft: { x: 264, sy: .65, op: 1 }, outerRight: { x: 936, sy: .65, op: 1 },
        innerLeft: { x: 600, sy: .65, op: 0 }, innerRight: { x: 600, sy: .65, op: 0 }, merged: { x: 600, sy: 1, op: 1 }
      },
      '2': {
        outerLeft: { x: 208, sy: .65, op: 1 }, outerRight: { x: 992, sy: .65, op: 1 },
        innerLeft: { x: 544, sy: .65, op: 1 }, innerRight: { x: 656, sy: .65, op: 1 }, merged: { x: 600, sy: 1, op: 0 }
      },
      '5': {
        outerLeft: { x: 124, sy: .65, op: 1 }, outerRight: { x: 1076, sy: .65, op: 1 },
        innerLeft: { x: 460, sy: .65, op: 1 }, innerRight: { x: 740, sy: .65, op: 1 }, merged: { x: 600, sy: 1, op: 0 }
      }
    };
    const p19DfCloneLayout = (layout) => {
      const out = {};
      Object.keys(layout).forEach((key) => { out[key] = Object.assign({}, layout[key]); });
      return out;
    };
    const p19DfState = { key: 'init', token: 0, layout: p19DfCloneLayout(p19DfLayouts.init) };

    function p19DfPaint(layout) {
      Object.keys(p19DfNodes).forEach((key) => {
        const el = p19DfNodes[key];
        const v = layout[key];
        if (!el || !v) return;
        el.setAttribute('transform', 'translate(' + v.x + ' 190)' + (v.sy === 1 ? '' : ' scale(1 ' + v.sy + ')'));
        el.setAttribute('opacity', String(v.op));
      });
    }

    function p19DfDescribe(key) {
      const profile = p19DfProfiles[key];
      if (!profile) return;
      if (p19DfBadge) p19DfBadge.textContent = profile.badge;
      if (p19DfMsg) p19DfMsg.textContent = profile.msg;
      if (p19DfVerdict) {
        p19DfVerdict.textContent = profile.verdict;
        p19DfVerdict.classList.toggle('is-blocked', profile.tone === 'blocked');
        p19DfVerdict.classList.toggle('is-ok', profile.tone === 'ok');
        p19DfVerdict.classList.toggle('is-note', profile.tone === 'note');
      }
      if (p19DfLab) {
        p19DfLab.classList.toggle('is-detuned', profile.detuned);
        p19DfLab.classList.toggle('is-same', key === 'same');
      }
      if (p19DfSvgDesc) p19DfSvgDesc.textContent = profile.desc;
      const tickLayout = key === 'init' || key === 'same'
        ? p19DfTickRef
        : { xs: [p19DfLayouts[key].outerLeft.x, p19DfLayouts[key].innerLeft.x, 600, p19DfLayouts[key].innerRight.x, p19DfLayouts[key].outerRight.x], labels: p19DfTickShiftedLabels };
      tickLayout.xs.forEach((x, i) => {
        if (p19DfTickLines[i]) {
          p19DfTickLines[i].setAttribute('x1', String(x));
          p19DfTickLines[i].setAttribute('x2', String(x));
        }
        if (p19DfTickTexts[i]) {
          p19DfTickTexts[i].setAttribute('x', String(x));
          p19DfTickTexts[i].textContent = tickLayout.labels[i];
          p19DfTickTexts[i].classList.toggle('p19-df-edge-label', (key === '2' || key === '5') && (i === 0 || i === 4));
        }
      });
      p19DfButtons.forEach((btn) => {
        const on = btn.dataset.df === key;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    }

    function p19DfReveal(instant) {
      const stage = p19DfSvg ? p19DfSvg.parentElement : null;
      if (!stage || stage.scrollWidth <= stage.clientWidth + 2) return;
      const target = (stage.scrollWidth - stage.clientWidth) / 2;
      stage.scrollTo({ left: target, behavior: instant || p19Reduce ? 'auto' : 'smooth' });
    }

    function p19DfSet(key, animate) {
      const target = p19DfLayouts[key];
      if (!target) return;
      const token = ++p19DfState.token;
      p19DfState.key = key;
      p19DfDescribe(key);
      p19DfReveal(!animate);
      if (!animate || p19Reduce || key === 'init') {
        p19DfState.layout = p19DfCloneLayout(target);
        p19DfPaint(p19DfState.layout);
        return;
      }
      // 同频、频差 2 MHz、频差 5 MHz 都从初始的两份基带副本开始，走同一套搬移动画。
      const from = p19DfLayouts.init;
      p19DfState.layout = p19DfCloneLayout(from);
      p19DfPaint(p19DfState.layout);
      const start = performance.now();
      // 复刻主卡片的节奏：先压扁 250 ms，再搬移 2000 ms，最后 500 ms 生长/叠合。
      const squashMs = 250, moveMs = 2000, settleMs = 500;
      const duration = squashMs + moveMs + settleMs;
      const tick = (now) => {
        if (token !== p19DfState.token) return;
        const elapsed = now - start;
        let layout;
        if (elapsed < squashMs) {
          const e = p19Ease(elapsed / squashMs);
          const sy = 1 - .35 * e;
          layout = p19DfCloneLayout(target);
          layout.outerLeft = { x: from.outerLeft.x, sy, op: 1 };
          layout.outerRight = { x: from.outerRight.x, sy, op: 1 };
          layout.innerLeft = { x: from.innerLeft.x, sy, op: e };
          layout.innerRight = { x: from.innerRight.x, sy, op: e };
          layout.merged = { x: 600, sy: .55, op: 0 };
        } else if (elapsed < squashMs + moveMs) {
          const e = p19Ease((elapsed - squashMs) / moveMs);
          layout = p19DfCloneLayout(target);
          layout.outerLeft = { x: from.outerLeft.x + (target.outerLeft.x - from.outerLeft.x) * e, sy: .65, op: 1 };
          layout.outerRight = { x: from.outerRight.x + (target.outerRight.x - from.outerRight.x) * e, sy: .65, op: 1 };
          layout.innerLeft = { x: from.innerLeft.x + (target.innerLeft.x - from.innerLeft.x) * e, sy: .65, op: 1 };
          layout.innerRight = { x: from.innerRight.x + (target.innerRight.x - from.innerRight.x) * e, sy: .65, op: 1 };
          layout.merged = { x: 600, sy: .55, op: 0 };
        } else {
          const e = p19Ease(Math.min(1, (elapsed - squashMs - moveMs) / settleMs));
          layout = p19DfCloneLayout(target);
          layout.outerLeft = Object.assign({}, target.outerLeft);
          layout.outerRight = Object.assign({}, target.outerRight);
          if (key === 'same') {
            // 同频：内圈两份在原点消失，叠合成的中心谱峰由小变大。
            layout.innerLeft = { x: 600, sy: .65, op: 0 };
            layout.innerRight = { x: 600, sy: .65, op: 0 };
            layout.merged = { x: 600, sy: .55 + .45 * e, op: e };
          }
          // 有频差：四份副本互不叠加，移动到 ±Δf 后保持单份幅度，不再放大。
        }
        p19DfState.layout = layout;
        p19DfPaint(p19DfState.layout);
        if (elapsed < duration) window.requestAnimationFrame(tick);
        else {
          p19DfState.layout = p19DfCloneLayout(target);
          p19DfPaint(p19DfState.layout);
        }
      };
      window.requestAnimationFrame(tick);
    }

    p19DfButtons.forEach((btn) => {
      btn.addEventListener('click', () => p19DfSet(btn.dataset.df, true));
    });
    if (p19Reset) p19Reset.addEventListener('click', () => p19DfSet('init', false));
    window.addEventListener('resize', () => p19DfReveal(true));
    p19DfSet('init', false);

    async function p19Phase1(token) {
      p19TopLabelReveal.setAttribute('height', '0');
      let ok = await p19Tween(token, 1000, (p) => {
        const e = p19Ease(p);
        const sy = 1 - .35 * e;
        p19SetCopy(p19TopOrig, 279, 300, sy, 1 - p);
        p19SetCopy(p19TopLeft, 279, 300, sy, p);
        p19SetCopy(p19TopRight, 279, 300, sy, p);
        // PPT 中左侧 F(ω)+… 的公式标签由“擦除”先退场，频谱副本随后才分开。
        p19LabelF.setAttribute('opacity', String(Math.max(0, 1 - p / .32)));
      });
      if (!ok) return false;
      p19SetCopy(p19TopOrig, 279, 300, .65, 0);
      p19LabelF.setAttribute('opacity', '0');
      const moving = p19Tween(token, 1000, (p) => {
        const e = p19Ease(p);
        p19SetCopy(p19TopLeft, 279 + (145 - 279) * e, 300, .65, 1);
        p19SetCopy(p19TopRight, 279 + (413 - 279) * e, 300, .65, 1);
      });
      const revealing = p19Tween(token, 500, (p) => {
        p19TopLabelReveal.setAttribute('height', String(47 * p19Ease(p)));
      });
      ok = await moving;
      if (!ok) return false;
      ok = await revealing;
      return ok;
    }

    async function p19Phase2(token) {
      // 原图：上下两处副本先纵向压扁，作为四份新副本的起点。
      let ok = await p19Tween(token, 250, (p) => {
        const e = p19Ease(p);
        const sy = 1 - .35 * e;
        p19SetCopy(p19OuterLeft, 438.5, 502, sy, 1);
        p19SetCopy(p19OuterRight, 761.8, 502, sy, 1);
        p19SetCopy(p19InnerLeft, 438.5, 502, sy, e);
        p19SetCopy(p19InnerRight, 761.8, 502, sy, e);
      });
      if (!ok) return false;
      // S_AM × C：左边一份向左到 −2ω₀、一份向右到 0；右边镜像。
      ok = await p19Tween(token, 2000, (p) => {
        const e = p19Ease(p);
        p19SetCopy(p19OuterLeft, 438.5 + (274.2 - 438.5) * e, 502, .65, 1);
        p19SetCopy(p19OuterRight, 761.8 + (925.7 - 761.8) * e, 502, .65, 1);
        p19SetCopy(p19InnerLeft, 438.5 + (600 - 438.5) * e, 502, .65, 1);
        p19SetCopy(p19InnerRight, 761.8 + (600 - 761.8) * e, 502, .65, 1);
      });
      if (!ok) return false;
      // 原点两份叠加：由小到大浮现为一份完整的基带副本。
      p19SetCopy(p19InnerLeft, 600, 502, .65, 0);
      p19SetCopy(p19InnerRight, 600, 502, .65, 0);
      ok = await p19Tween(token, 500, (p) => {
        const e = p19Ease(p);
        p19SetCopy(p19Merged, 600, 502, .55 + .45 * e, e);
      });
      return ok;
    }

    async function p19Phase3(token) {
      return p19Tween(token, 500, (p) => {
        p19BoxReveal.setAttribute('height', String(90 * p19Ease(p)));
      });
    }

    async function p19NextStep() {
      if (p19Busy || p19Step >= 3) return;
      const token = ++p19Token;
      const from = p19Step;
      p19Busy = true;
      p19Sync();
      let ok = false;
      if (from === 0) ok = await p19Phase1(token);
      else if (from === 1) ok = await p19Phase2(token);
      else ok = await p19Phase3(token);
      if (!ok || token !== p19Token) return;
      p19Step = from + 1;
      p19ApplyState(p19Step);
      p19Busy = false;
      p19Sync();
    }

    async function p19PlayAll() {
      if (p19Busy) return;
      const token = ++p19Token;
      p19Busy = true;
      p19Step = 0;
      p19ApplyState(0);
      p19Sync();
      let ok = await p19Phase1(token);
      if (!ok) return;
      p19Step = 1;
      p19ApplyState(1);
      p19Sync();
      if (!(await p19Wait(450, token))) return;
      ok = await p19Phase2(token);
      if (!ok) return;
      p19Step = 2;
      p19ApplyState(2);
      p19Sync();
      if (!(await p19Wait(300, token))) return;
      ok = await p19Phase3(token);
      if (!ok) return;
      p19Step = 3;
      p19ApplyState(3);
      p19Busy = false;
      p19Sync();
    }

    function p19ResetAll() {
      p19Token += 1;
      p19Busy = false;
      p19Step = 0;
      p19ApplyState(0);
      p19Sync();
    }

    if (p19Reduce) {
      p19Next.addEventListener('click', () => {
        if (p19Busy || p19Step >= 3) return;
        p19Step += 1;
        p19ApplyState(p19Step);
        p19Sync();
      });
      p19Play.addEventListener('click', () => {
        p19Token += 1;
        p19Busy = false;
        p19Step = 3;
        p19ApplyState(3);
        p19Sync();
      });
      p19Reset.addEventListener('click', p19ResetAll);
    } else {
      p19Next.addEventListener('click', p19NextStep);
      p19Play.addEventListener('click', p19PlayAll);
      p19Reset.addEventListener('click', p19ResetAll);
    }
    p19ApplyState(0);
    p19Sync();
  }

  renderExperiments();
  syncBattleInputs();
  renderAll();
})();
