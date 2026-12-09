(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const TAU = Math.PI * 2;
  const DEFAULTS = { fs: 2, amp: 1, fc: 40, carrierAmp: 1, mod: 0.7, noise: 0.08, phase: 0, ferr: 0, lpf: 8 };
  const state = { ...DEFAULTS, playing: true, stage: 0, method: 'noncoherent', blueScore: 0, redScore: 0, expTab: 'noncoherent' };
  const stageNames = ['调制：生成已调信号', '信道：叠加噪声与传输', '非相干：提取包络', '相干：乘法搬移 + 低通'];
  const stageHints = ['学生观察：包络如何跟随基带？', '学生观察：噪声先破坏哪一部分？', '学生观察：门限附近发生了什么？', '学生观察：失同步时频谱去哪了？'];

  // ---------- Signal generation ----------
  const rng = (() => { let s = 20261207; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  let noiseSeedCache = new Map();
  function noiseAt(i, seed) {
    const key = i + ':' + seed;
    if (!noiseSeedCache.has(key)) noiseSeedCache.set(key, (rng() + rng() + rng() + rng() - 2) / 2);
    if (noiseSeedCache.size > 20000) noiseSeedCache = new Map();
    return noiseSeedCache.get(key);
  }
  function signalAt(t, p = state) {
    const base = p.amp * (Math.sin(TAU * p.fs * t) + 0.32 * Math.sin(TAU * p.fs * 1.8 * t + 0.6));
    const a0 = Math.max(0.05, p.amp * p.mod);
    const am = (a0 + base) * Math.cos(TAU * p.fc * t);
    const noise = p.noise * noiseAt(Math.floor(t * 6000), p.noise === 0 ? 0 : 1);
    const received = am + noise;
    const envelope = Math.abs(a0 + base + noise * 0.7);
    const coherentRaw = received * Math.cos(TAU * (p.fc + p.ferr) * t + p.phase);
    const coherent = lowpass(coherentRaw, t, p.lpf, p);
    return { base, am, received, envelope, coherentRaw, coherent, a0 };
  }
  function lowpass(fn, t, cutoff, p) {
    let sum = 0, n = 0;
    const span = Math.min(0.09, 1 / Math.max(2, cutoff));
    for (let k = -4; k <= 4; k++) {
      const tt = t + k * span / 8;
      const b = p.amp * (Math.sin(TAU * p.fs * tt) + 0.32 * Math.sin(TAU * p.fs * 1.8 * tt + 0.6));
      sum += b * Math.cos(TAU * p.ferr * tt + p.phase);
      n++;
    }
    return sum / n;
  }

  // ---------- Canvas plotting ----------
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  function setupCanvas(canvas) {
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || parseInt(canvas.getAttribute('height'), 10) || 180;
    canvas.width = Math.round(w * DPR);
    canvas.height = Math.round(h * DPR);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    return { ctx, w, h };
  }
  function plot(canvas, opts) {
    const { ctx, w, h } = setupCanvas(canvas);
    const pad = { l: 34, r: 10, t: 10, b: 22 };
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfcfe'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e9edf3'; ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const y = pad.t + ih * k / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    }
    ctx.strokeStyle = '#cfd7e2'; ctx.beginPath(); ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b); ctx.stroke();
    ctx.fillStyle = '#96a2b2'; ctx.font = '12px sans-serif';
    ctx.fillText(opts.unit || '幅度', 6, 13); ctx.fillText('t', w - 15, h - 7);
    const max = opts.max || 2.4;
    const yOf = (v) => pad.t + ih / 2 - clamp(v / max, -1, 1) * ih / 2;
    const N = Math.max(240, Math.floor(iw));
    const timeSpan = opts.timeSpan || 0.5;
    const drawSeries = (key, color, width = 1.5, dash = []) => {
      ctx.save(); ctx.beginPath(); ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = width;
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * timeSpan;
        const v = opts.sample ? opts.sample(t)[key] : 0;
        const x = pad.l + i / N * iw, y = yOf(v);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke(); ctx.restore();
    };
    (opts.series || []).forEach((s) => drawSeries(s.key, s.color, s.width, s.dash));
    if (opts.marker) {
      const x = pad.l + iw * opts.marker;
      ctx.strokeStyle = '#f0a03c'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke(); ctx.setLineDash([]);
    }
    if (opts.threshold != null) {
      const color = opts.thresholdColor || '#c98a2e';
      const yTop = yOf(opts.threshold), yBottom = yOf(-opts.threshold);
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(pad.l, yTop); ctx.lineTo(w - pad.r, yTop); ctx.moveTo(pad.l, yBottom); ctx.lineTo(w - pad.r, yBottom); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color; ctx.font = '12px sans-serif';
      ctx.fillText(`门限 ±${opts.threshold.toFixed(2)}`, pad.l + 5, yTop - 4);
      if (opts.thresholdLabel) ctx.fillText(opts.thresholdLabel, pad.l + 5, pad.t + 11);
      ctx.restore();
    }
  }
  function plotSpectrum(canvas, kind) {
    const { ctx, w, h } = setupCanvas(canvas);
    const pad = { l: 34, r: 12, t: 12, b: 24 };
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#fbfcfe'; ctx.fillRect(0, 0, w, h);
    const mid = pad.t + ih / 2;
    ctx.strokeStyle = '#e9edf3';
    for (let k = 0; k <= 4; k++) { const y = pad.t + ih * k / 4; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke(); }
    ctx.strokeStyle = '#cfd7e2'; ctx.beginPath(); ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b); ctx.stroke();
    ctx.fillStyle = '#96a2b2'; ctx.font = '12px sans-serif'; ctx.fillText('|S(ω)|', 6, 13); ctx.fillText('ω', w - 16, h - 7); ctx.fillText('0', pad.l - 5, mid + 4);
    const maxF = 140;
    const xOf = (f) => pad.l + (f + maxF) / (2 * maxF) * iw;
    const bar = (f, height, color, width = 9) => {
      const x = xOf(f); if (x < pad.l || x > w - pad.r) return;
      ctx.fillStyle = color; ctx.fillRect(x - width / 2, mid - height, width, height * 2);
    };
    const carrier = state.fc;
    const sc = clamp(state.carrierAmp * (state.amp * state.mod + 0.4), .2, 1.5);
    const side = clamp(state.amp * state.mod / 2 + 0.12, .08, .8);
    if (kind === 'am') {
      bar(0, 8, '#b8c2d0');
      [-1, 1].forEach((sign) => {
        bar(sign * carrier, 42 * sc, '#d94b45');
        bar(sign * (carrier - state.fs), 22 * side, '#e8a19d');
        bar(sign * (carrier + state.fs), 22 * side, '#e8a19d');
      });
      ctx.fillStyle = '#8d99a8'; ctx.font = '12px sans-serif'; ctx.fillText('−ω₀', xOf(-carrier) - 12, h - 7); ctx.fillText('ω₀', xOf(carrier) - 8, h - 7);
    } else {
      const shifted = [0, state.ferr, -state.ferr];
      const syncErr = Math.abs(state.ferr) + state.phase / 2;
      shifted.forEach((off) => {
        const alpha = off === 0 ? 1 : clamp(0.7 - syncErr / 5, 0.05, 0.7);
        ctx.globalAlpha = alpha;
        bar(off, 40 * sc, '#2d6cdf');
        bar(off + state.fs, 24 * side, '#8db3f0');
        bar(off - state.fs, 24 * side, '#8db3f0');
        ctx.globalAlpha = 1;
      });
      for (let f = -maxF; f <= maxF; f += 4) bar(f, state.noise * 13 * Math.random(), '#cbd5e2', 2);
      ctx.fillStyle = syncErr > 1.6 ? '#d94b45' : '#2d6cdf'; ctx.font = '12px sans-serif';
      ctx.fillText(syncErr > 1.6 ? '失同步：频谱偏移 / 崩塌' : '同频同相：完整搬回原点', pad.l + 10, pad.t + 15);
    }
  }

  function updateBattleCalc() {
    const a0 = state.amp * state.mod;
    const limit = a0 / Math.SQRT2;
    $('calcMod').textContent = state.mod.toFixed(2);
    $('calcAmp').textContent = state.amp.toFixed(2);
    $('calcA0').textContent = a0.toFixed(2);
    $('calcTh').textContent = limit.toFixed(2);
    $('calcNoise').textContent = state.noise.toFixed(2);
    const inside = state.noise <= limit;
    $('calcJudge').textContent = inside ? '门限内' : '触发门限效应';
    $('calcJudge').style.color = inside ? '#1c7a52' : '#a63935';
  }

  function drawAll() {
    updateBattleCalc();
    const sample = (t) => signalAt(t);
    const stage = state.stage;
    $('plotBase').dataset.stage = stage;
    plot($('plotBase'), { sample, series: [{ key: 'base', color: '#17243a', width: 2 }], max: 2.2 });
    plot($('plotAM'), {
      sample, max: 2.6,
      series: stage >= 1 ? [{ key: 'received', color: '#d94b45', width: 1 }] : [{ key: 'am', color: '#d94b45', width: 1 }],
      marker: stage >= 1 ? 0.42 : null
    });
    plot($('plotEnv'), {
      sample, max: 2.6,
      series: stage >= 2 ? [{ key: 'envelope', color: '#c98a2e', width: 2 }, { key: 'base', color: '#17243a', width: 1.4, dash: [5, 4] }] : [{ key: 'base', color: '#c9d2de', width: 1.2 }],
      marker: stage >= 2 ? 0.42 : null
    });
    plot($('plotCoh'), {
      sample, max: 2.6,
      series: stage >= 3 ? [{ key: 'coherent', color: '#2d6cdf', width: 2 }, { key: 'base', color: '#17243a', width: 1.2, dash: [5, 4] }] : [{ key: 'base', color: '#c9d2de', width: 1.2 }],
      marker: stage >= 3 ? 0.42 : null
    });
    plotSpectrum($('plotSpecAM'), 'am');
    plotSpectrum($('plotSpecCoh'), 'coh');
    const battleLimit = state.amp * state.mod / Math.SQRT2;
    const overLimit = state.noise > battleLimit;
    plot($('battleWave'), {
      sample, series: [{ key: 'received', color: '#d94b45', width: 1 }], max: 2.6, timeSpan: .3,
      threshold: battleLimit,
      thresholdColor: overLimit ? '#d94b45' : '#1c7a52',
      thresholdLabel: `噪声 n = ${state.noise.toFixed(2)} · ${overLimit ? '已超门限' : '在门限内'}`
    });
    plot($('heroWave'), { sample, series: [{ key: 'am', color: '#79a7ff', width: 1.2 }, { key: 'envelope', color: '#f2a44e', width: 1.6, dash: [5, 4] }], max: 2.6, timeSpan: .25 });
  }

  // ---------- Binding ----------
  const sliders = [
    ['fs', 'fsVal', (v) => v.toFixed(1)], ['amp', 'ampVal', (v) => v.toFixed(2)],
    ['fc', 'fcVal', (v) => v.toFixed(0)], ['carrierAmp', 'carrierAmpVal', (v) => v.toFixed(2)],
    ['mod', 'modVal', (v) => v.toFixed(2)], ['noise', 'noiseVal', (v) => v.toFixed(2)],
    ['phase', 'phaseVal', (v) => v.toFixed(2)], ['ferr', 'ferrVal', (v) => v.toFixed(0)],
    ['lpf', 'lpfVal', (v) => v.toFixed(0)]
  ];
  sliders.forEach(([id, out, fmt]) => {
    const el = $(id);
    el.addEventListener('input', () => { state[id] = +el.value; $(out).textContent = fmt(+el.value); drawAll(); });
  });
  const battleSliders = [
    ['bFs', 'bFsVal', 'fs', (v) => v.toFixed(1)], ['bMod', 'bModVal', 'mod', (v) => v.toFixed(2)],
    ['bFc', 'bFcVal', 'fc', (v) => v.toFixed(0)], ['bNoise', 'bNoiseVal', 'noise', (v) => v.toFixed(2)],
    ['bSyncF', 'bSyncFVal', null, (v) => v.toFixed(0)], ['bSyncP', 'bSyncPVal', null, (v) => v.toFixed(2)]
  ];
  battleSliders.forEach(([id, out, key, fmt]) => {
    const el = $(id);
    el.addEventListener('input', () => {
      if (key) state[key] = +el.value;
      $(out).textContent = fmt(+el.value);
      drawAll();
    });
  });

  $('resetBtn').addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    sliders.forEach(([id, out, fmt]) => { $(id).value = state[id]; $(out).textContent = fmt(state[id]); });
    [['bFs','bFsVal','fs'],['bMod','bModVal','mod'],['bFc','bFcVal','fc'],['bNoise','bNoiseVal','noise']].forEach(([id,out,key]) => { $(id).value = state[key]; $(out).textContent = (+state[key]).toFixed(id === 'bFs' ? 1 : id === 'bFc' ? 0 : 2); });
    $('bSyncF').value = clamp(state.fc - 15, 20, 80); $('bSyncFVal').textContent = $('bSyncF').value; $('bSyncP').value = 1; $('bSyncPVal').textContent = '1.00';
    drawAll();
  });
  $('playBtn').addEventListener('click', () => {
    state.playing = !state.playing;
    $('playBtn').textContent = state.playing ? '暂停动画' : '播放动画';
    $('playBtn').classList.toggle('active', !state.playing);
  });
  function changeStage(delta) {
    state.stage = clamp(state.stage + delta, 0, 3);
    $('labStageName').textContent = stageNames[state.stage];
    $('labHint').textContent = stageHints[state.stage];
    drawAll();
  }
  $('stepPrevBtn').addEventListener('click', () => changeStage(-1));
  $('stepNextBtn').addEventListener('click', () => changeStage(1));
  $('toggleNoteBtn').addEventListener('click', () => $('formulaNote').classList.toggle('hidden'));

  // ---------- Battle ----------
  document.querySelectorAll('.choice').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('.choice').forEach((b) => b.classList.toggle('active', b === btn));
    state.method = btn.dataset.method;
    $('syncControls').classList.toggle('hidden', state.method !== 'coherent');
  }));
  function judge() {
    const syncF = +$('bSyncF').value, syncP = +$('bSyncP').value;
    const a0 = state.amp * state.mod;
    const limit = a0 / Math.SQRT2;
    const df = Math.abs(syncF - state.fc);
    const eta = state.method === 'noncoherent'
      ? clamp(1 - state.noise / limit, 0, 1)
      : clamp(1 - df / 2 - syncP / 0.2, 0, 1);
    const blueGain = Math.round(10 * eta), redGain = 10 - blueGain;
    const success = eta > 0;
    const scoreText = `本轮 η = ${eta.toFixed(2)}，蓝方 +${blueGain} 分，红方 +${redGain} 分。`;
    let title, reason;
    if (state.method === 'noncoherent') {
      title = success ? '蓝方胜 · 包络被成功取出' : '红方胜 · 门限效应触发';
      reason = success
        ? `由 s_AM(t) = [A₀ + f(t)]cos(ω₀t) 得 A₀ = m·A_f = ${state.mod.toFixed(2)}×${state.amp.toFixed(2)} = ${a0.toFixed(2)}，n = ${state.noise.toFixed(2)} ≤ A₀/√2 = ${limit.toFixed(2)}，η = 1 − ${state.noise.toFixed(2)}/${limit.toFixed(2)} > 0，包络可被跟随，二极管 + RC 还原出基带。`
        : `由公式得 A₀ = ${a0.toFixed(2)}，A₀/√2 = ${limit.toFixed(2)}；当前 n = ${state.noise.toFixed(2)} 已超过门限，η = 0。噪声与载波相当、包络被淹没，输出突然严重失真——这就是门限效应，包络检波的固有短板。`;
    } else {
      title = success ? '蓝方胜 · 频谱完整搬回原点' : '红方胜 · 本地载波失同步';
      reason = success
        ? `本地载波 ${syncF} Hz、相位误差 ${syncP.toFixed(2)} rad，与发送端 ${state.fc} Hz 同频同相：η = 1 − ${df}/2 − ${syncP.toFixed(2)}/0.2 = ${eta.toFixed(2)} > 0，频谱完整搬回原点。`
        : `本地载波 ${syncF} Hz / 发送 ${state.fc} Hz（|Δf| = ${df} Hz），相位误差 ${syncP.toFixed(2)} rad，η = 0。不同频同相 → 频谱无法搬回原点，乘法输出失真。`;
    }
    const box = $('battleResult');
    box.className = 'battle-result ' + (success ? 'success' : 'fail');
    box.innerHTML = `<b>${title}</b><span>${reason}${scoreText}</span>`;
    state.blueScore += blueGain; state.redScore += redGain;
    $('blueScore').textContent = state.blueScore; $('redScore').textContent = state.redScore;
    state.stage = state.method === 'noncoherent' ? 2 : 3;
    $('labStageName').textContent = stageNames[state.stage];
    $('labHint').textContent = reason;
    drawAll();
  }
  $('attackBtn').addEventListener('click', judge);
  $('resetScoresBtn').addEventListener('click', () => {
    state.blueScore = 0; state.redScore = 0;
    $('blueScore').textContent = '0'; $('redScore').textContent = '0';
  });
  $('randomBtn').addEventListener('click', () => {
    const pick = (id, lo, hi, step) => { const n = Math.round((lo + Math.random() * (hi - lo)) / step) * step; $(id).value = n; $(id).dispatchEvent(new Event('input')); };
    pick('bFs', 1, 5, .5); pick('bMod', .4, 1, .05); pick('bFc', 20, 80, 5); pick('bNoise', 0, .8, .02);
    $('bSyncF').value = clamp(state.fc - 15, 20, 80); $('bSyncFVal').textContent = $('bSyncF').value; $('bSyncP').value = 1; $('bSyncPVal').textContent = '1.00';
    $('battleResult').className = 'battle-result idle'; $('battleResult').innerHTML = '<b>新的一局</b><span>红方参数已随机。相干方案请重新校准本地载波。</span>';
    drawAll();
  });
  const toggleParamsBtn = $('toggleParamsBtn');
  const controlGrid = document.querySelector('.red-card .control-grid');
  if (toggleParamsBtn && controlGrid) {
    toggleParamsBtn.addEventListener('click', () => {
      const hidden = controlGrid.classList.toggle('hidden');
      toggleParamsBtn.textContent = hidden ? '显示发射参数' : '隐藏发射参数';
      toggleParamsBtn.setAttribute('aria-expanded', String(!hidden));
    });
  }

  // ---------- Experiments ----------
  const experiments = {
    noncoherent: [
      { title: '维度 1 · 载波频率', desc: '固定噪声与信号频率，切换 fc = 40 → 80 → 100，看包络形状与幅度。', vals: [['fc',40],['fc',80],['fc',100]], conclusion: '载波频率变化，对解调核心效果无影响。' },
      { title: '维度 2 · 原始信号频率', desc: '固定载波与噪声，切换 fs = 1 → 2，看解调波形与原始信号的匹配。', vals: [['fs',1],['fs',2]], conclusion: '原始信号频率在合理范围内，可准确还原。' },
      { title: '维度 3 · 噪声强度', desc: '切换 noise = 0 → 0.2 → 0.5 → 0.8，观察包络何时突然崩掉。', vals: [['noise',0],['noise',.2],['noise',.5],['noise',.8]], conclusion: '噪声越大失真越严重；超过阈值后突然严重失真，即门限效应，是包络检波的固有短板。' }
    ],
    coherent: [
      { title: '维度 1 · 载波频率', desc: 'fc = 40 → 80 → 100，时域波形与频谱保持稳定。', vals: [['fc',40],['fc',80],['fc',100]], conclusion: '载波频率变化不影响相干解调效果。' },
      { title: '维度 2 · 原始信号频率', desc: 'fs = 1 → 2，看基带频谱同步偏移与准确还原。', vals: [['fs',1],['fs',2]], conclusion: '原始信号频率改变，解调可准确还原，基带频谱同步偏移。' },
      { title: '维度 3 · 随机噪声', desc: 'noise = 0 → 0.2 → 0.5 → 0.8，对比频域噪声底与时域失真。', vals: [['noise',0],['noise',.2],['noise',.5],['noise',.8]], conclusion: '相干解调抗噪声性能显著优于包络检波，无明显门限效应。' },
      { title: '维度 4 · 同步误差', desc: '相位 0 → π/4 → π/2；频率误差 0 / 1 / 3 / 5 Hz。', vals: [['phase',0],['phase',Math.PI/4],['phase',Math.PI/2],['ferr',1],['ferr',3],['ferr',5]], conclusion: '同步是核心条件：相位 / 频率失同步引发波形失真与频谱崩塌，本地载波必须同频同相。' }
    ]
  };
  function renderExperiments() {
    const list = $('expList');
    list.innerHTML = '';
    experiments[state.expTab].forEach((exp, idx) => {
      const item = document.createElement('article');
      item.className = 'exp-item';
      const buttons = exp.vals.map(([key, val], i) => {
        const label = key === 'phase' ? (val === 0 ? '0' : val === Math.PI / 4 ? 'π/4' : 'π/2') : val;
        return `<button class="exp-btn" data-i="${idx}" data-v="${i}">${key} = ${label}</button>`;
      }).join('');
      item.innerHTML = `<div><h4>${exp.title}</h4><p>${exp.desc}</p></div><div>${buttons}<p class="fine exp-conclusion-inline">${exp.conclusion}</p></div>`;
      list.appendChild(item);
    });
  }
  $('expList').addEventListener('click', (e) => {
    const btn = e.target.closest('.exp-btn'); if (!btn) return;
    const exp = experiments[state.expTab][+btn.dataset.i];
    const [key, val] = exp.vals[+btn.dataset.v];
    if (key === 'phase' || key === 'ferr') { state[key] = val; $(key).value = val; $(key + 'Val').textContent = key === 'phase' ? val.toFixed(2) : val.toFixed(0); }
    else { state[key] = val; $(key).value = val; $(key + 'Val').textContent = key === 'noise' ? val.toFixed(2) : val.toFixed(0); }
    state.stage = state.expTab === 'noncoherent' ? 2 : 3;
    $('labStageName').textContent = stageNames[state.stage];
    drawAll();
    $('lab').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    state.expTab = tab.dataset.lab; renderExperiments();
  }));

  // ---------- Block diagram ----------
  const nodeNotes = {
    noncoherent: ['AM 输入：高频载波的幅度轮廓携带基带信息。', 'BPF：先滤除带外噪声，减轻包络失真。', '包络检波：二极管只留正向峰，RC 跟随慢变化的包络。', 'LPF：平滑纹波，去除直流 A₀ 后得到 f(t)。', '输出：e(t) ≈ A₀ + f(t)，去直流即得原始基带。'],
    coherent: ['AM 输入：频谱位于 ±ω₀ 附近。', 'BPF：保留有用频带，抑制带外干扰。', '乘法器：与本地载波相乘，把频谱搬回原点及 2ω₀ 附近。', 'LPF：滤除 2ω₀ 高频分量，只留基带。', '输出：必须同频同相，否则幅度衰减、频谱崩塌。']
  };
  document.querySelectorAll('.flow').forEach((flow) => flow.addEventListener('click', (e) => {
    const node = e.target.closest('.flow-node'); if (!node) return;
    flow.querySelectorAll('.flow-node').forEach((n) => n.classList.toggle('active', n === node));
    const kind = flow.dataset.flow, i = +node.dataset.node;
    $(kind === 'noncoherent' ? 'nodeNoteEnv' : 'nodeNoteCoh').textContent = nodeNotes[kind][i];
    state.stage = Math.min(3, Math.max(kind === 'noncoherent' ? 2 : 1, i - 1));
    $('labStageName').textContent = stageNames[state.stage];
    drawAll();
  }));

  // ---------- Audio (synthesized demo + PPT audio) ----------
  let audioCtx = null, currentSource = null, fileAudio = null;
  function stopAudio() {
    if (currentSource) { try { currentSource.stop(); } catch (_) {} currentSource = null; }
    if (fileAudio) { fileAudio.pause(); fileAudio.currentTime = 0; fileAudio = null; }
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.remove('playing'));
  }
  function playFile(src, btn) {
    stopAudio();
    const audio = new Audio(src);
    fileAudio = audio;
    audio.play().catch(() => {});
    document.querySelectorAll('.audio-btn').forEach((b) => b.classList.toggle('playing', b === btn));
    audio.onended = () => { if (fileAudio === audio) { fileAudio = null; btn.classList.remove('playing'); } };
  }
  function toneAudio(kind) {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    stopAudio();
    const duration = 4, sr = audioCtx.sampleRate;
    const buffer = audioCtx.createBuffer(1, sr * duration, sr);
    const data = buffer.getChannelData(0);
    const notes = [220, 277.18, 329.63, 277.18, 246.94, 329.63, 392, 329.63];
    for (let i = 0; i < data.length; i++) {
      const t = i / sr;
      const note = notes[Math.floor(t * 2) % notes.length];
      const melody = .5 * Math.sin(TAU * note * t) + .2 * Math.sin(TAU * note * 2 * t);
      if (kind === 'original') data[i] = melody * .55;
      else if (kind === 'modulated') data[i] = melody * .5 * Math.cos(TAU * 2000 * t);
      else data[i] = melody * .5 * (1 - state.phase / Math.PI * .35);
    }
    const src = audioCtx.createBufferSource(); src.buffer = buffer; src.connect(audioCtx.destination); src.start();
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

  // ---------- Field mission timer ----------
  const timerBtn = $('missionTimerBtn');
  const timerDisplay = $('missionTimer');
  const secondsInput = $('missionSeconds');
  let missionTimer = null, missionLeft = 30;
  const readSeconds = () => {
    const v = parseInt(secondsInput ? secondsInput.value : 30, 10);
    return Number.isFinite(v) && v > 0 ? Math.min(v, 300) : 30;
  };
  if (timerBtn && timerDisplay) {
    if (secondsInput) secondsInput.addEventListener('input', () => { if (!missionTimer) timerDisplay.textContent = readSeconds() + ' s'; });
    timerBtn.addEventListener('click', () => {
      if (missionTimer) { clearInterval(missionTimer); missionTimer = null; }
      missionLeft = readSeconds();
      timerDisplay.textContent = missionLeft + ' s';
      timerDisplay.style.color = '';
      timerBtn.textContent = '计时中…';
      missionTimer = setInterval(() => {
        missionLeft -= 1;
        timerDisplay.textContent = Math.max(missionLeft, 0) + ' s';
        if (missionLeft <= 5) timerDisplay.style.color = 'var(--red)';
        if (missionLeft <= 0) {
          clearInterval(missionTimer);
          missionTimer = null;
          timerDisplay.textContent = '时间到';
          timerBtn.textContent = '再次挑战';
        }
      }, 1000);
    });
  }

  // ---------- Navigation / reveal ----------
  document.querySelectorAll('[data-scroll]').forEach((btn) => btn.addEventListener('click', () => document.querySelector(btn.dataset.scroll).scrollIntoView({ behavior: 'smooth', block: 'center' })));
  const menuBtn = $('menuBtn');
  const nav = document.querySelector('.nav');
  const closeNav = () => { nav.classList.remove('open'); document.body.classList.remove('nav-open'); menuBtn.setAttribute('aria-expanded', 'false'); };
  menuBtn.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    document.body.classList.toggle('nav-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeNav));
  document.addEventListener('click', (e) => { if (e.target === document.body) closeNav(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeNav(); });
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => { if (entry.isIntersecting) entry.target.classList.add('visible'); });
  }, { threshold: .08 });
  document.querySelectorAll('.section, #hero').forEach((s) => observer.observe(s));
  const updateActiveNav = () => {
    const h = document.documentElement;
    let activeId = 'hero';
    if (h.scrollTop >= 120) {
      let best = null;
      document.querySelectorAll('#hero, .section').forEach((s) => {
        const top = s.getBoundingClientRect().top;
        if (top <= 120 && (!best || top > best.top)) best = { id: s.id, top };
      });
      if (best) activeId = best.id;
    }
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + activeId));
  };
  window.addEventListener('scroll', () => {
    const h = document.documentElement;
    $('progressBar').style.width = (h.scrollTop / (h.scrollHeight - h.clientHeight) * 100) + '%';
    updateActiveNav();
  }, { passive: true });
  updateActiveNav();
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawAll, 120); });

  renderExperiments();
  drawAll();
  setInterval(() => { if (state.playing) plotSpectrum($('plotSpecCoh'), 'coh'); }, 180);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) state.playing = false;
})();
