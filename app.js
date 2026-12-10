(() => {
  const B = window.RideBLE;
  const $ = id => document.getElementById(id);
  const cfgKey = 'ridedash.cfg', lastKey = 'ridedash.last';
  const cfg = Object.assign({ ftp: 200, kg: 70, erg: 150 }, JSON.parse(localStorage.getItem(cfgKey) || '{}'));
  const live = { pm: null, trainer: null, hr: null, cad: null, left: null };
  const win = [];
  let samples = [], startIso = null, max3 = 0, demoTimer = null;
  let gear = 6, erg = false, ctl = null, ctlMsg = '', lastResp = null;
  const prev = { pm: null, csc: null };

  const fmtT = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const gradeOf = g => (g - 5) * 1.0;

  // ---------- 전체화면 / 화면 켜짐 / 가로 고정 ----------
  async function immersive() {
    try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch {}
    try { window._wl = await navigator.wakeLock.request('screen'); } catch {}
  }
  addEventListener('pointerdown', immersive, { once: true });
  document.addEventListener('visibilitychange', async () => { if (!document.hidden) { try { window._wl = await navigator.wakeLock.request('screen'); } catch {} } });

  // ---------- 블루투스 ----------
  const opt = [B.U.power, B.U.csc, B.U.hr, B.U.ftms];
  const conn = new Map();                       // 기기 id -> GATT 서버 (한 기기를 여러 용도로 쓸 때 재사용)
  const slots = { pm: null, tr: null, hr: null }; // 연결된 기기: 파워미터 / 트레이너 / 심박계
  const seen = { pm: 0, tr: 0, hr: 0 };          // 마지막 데이터 수신 시각
  const watched = new Set();
  const pick = service => navigator.bluetooth.requestDevice({ filters: [{ services: [service] }], optionalServices: opt });
  const pickAll = () => navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: opt });
  async function gatt(dev) {
    if (conn.has(dev.id) && conn.get(dev.id).connected) return conn.get(dev.id);
    const srv = await dev.gatt.connect(); conn.set(dev.id, srv); return srv;
  }
  async function notify(srv, svc, chr, fn) {
    try { const s = await srv.getPrimaryService(svc), c = await s.getCharacteristic(chr);
      c.addEventListener('characteristicvaluechanged', e => fn(e.target.value)); await c.startNotifications(); return c; }
    catch { return null; }
  }
  const cadFrom = (key, crank) => { if (!crank) return; const c = B.crankCadence(prev[key], crank.revs, crank.time); prev[key] = c.state; if (c.rpm != null) live.cad = c.rpm; };

  // 연결 상태: 회색=미연결, 주황=연결됐지만 데이터 없음, 초록=데이터 수신 중
  function state(k) { if (!slots[k]) return 'off'; return Date.now() - seen[k] < 4000 ? 'on' : 'warn'; }
  function render() {
    const dot = { pm: 'dPm', tr: 'dTr', hr: 'dHr' };
    for (const k of ['pm', 'tr', 'hr']) {
      const s = slots[k], stt = state(k), st = $('st_' + k);
      const txt = { off: '미연결', on: `연결됨 · ${s && s.name} · 데이터 수신 중`, warn: `연결됨 · ${s && s.name} · 데이터 없음 ` + (k === 'hr' ? '(심박계 착용을 확인하세요)' : '(페달을 돌려 보세요)') }[stt];
      st.textContent = txt + (k === 'tr' && s && ctlMsg ? ` / 제어: ${ctlMsg}` : ''); st.className = 'st ' + stt;
      $('bt_' + k).textContent = s ? '해제' : '연결';
      $(dot[k]).className = 'dot ' + stt;
    }
    $('trStat').textContent = slots.tr ? (ctl ? (ctlMsg ? '트레이너 제어 오류' : '트레이너 연결됨') : '트레이너 연결(제어 불가)') : '트레이너 미연결';
  }
  function clearSlot(k) {
    slots[k] = null;
    if (k === 'pm') { live.pm = null; prev.pm = null; }
    if (k === 'tr') { live.trainer = null; ctl = null; }
    if (k === 'hr') live.hr = null;
  }
  function release(k) {
    const s = slots[k]; if (!s) return;
    clearSlot(k);
    if (!Object.values(slots).some(x => x && x.dev.id === s.dev.id)) { try { s.dev.gatt.disconnect(); } catch {} conn.delete(s.dev.id); }
    render();
  }
  function register(k, dev) {
    slots[k] = { dev, name: dev.name || '이름 없음' };
    if (!watched.has(dev)) {
      watched.add(dev);
      dev.addEventListener('gattserverdisconnected', () => { conn.delete(dev.id); for (const x of ['pm', 'tr', 'hr']) if (slots[x] && slots[x].dev === dev) clearSlot(x); render(); });
    }
    render();
  }
  const err = e => { if (e && e.name !== 'NotFoundError') alert('연결 실패: ' + (e.message || e)); };

  async function connectPm() {
    const dev = await pick(B.U.power), srv = await gatt(dev); register('pm', dev);
    await notify(srv, B.U.power, B.U.powerMeasure, dv => { if (!slots.pm) return; seen.pm = Date.now(); const r = B.parseCyclingPower(dv); live.pm = Math.max(0, r.power); if (r.left != null) live.left = r.left; cadFrom('pm', r.crank); });
  }
  async function connectHr() {
    const dev = await pick(B.U.hr), srv = await gatt(dev); register('hr', dev);
    await notify(srv, B.U.hr, B.U.hrMeasure, dv => { if (slots.hr) { seen.hr = Date.now(); live.hr = B.parseHeartRate(dv); } });
  }
  async function connectTrainer() {
    const dev = await pickAll(), srv = await gatt(dev); register('tr', dev);
    await notify(srv, B.U.ftms, B.U.bikeData, dv => {
      if (!slots.tr) return; seen.tr = Date.now(); const r = B.parseBikeData(dv);
      if (r.power != null) live.trainer = Math.max(0, r.power);
      if (r.cadence != null && !slots.pm) live.cad = Math.round(r.cadence);
      if (r.hr && !slots.hr) live.hr = r.hr;
    });
    ctlMsg = '';
    try {
      const s = await srv.getPrimaryService(B.U.ftms); ctl = await s.getCharacteristic(B.U.ftmsControl);
      ctl.addEventListener('characteristicvaluechanged', e => { const v = e.target.value; if (v.byteLength >= 3 && v.getUint8(0) === 0x80) lastResp = { op: v.getUint8(1), code: v.getUint8(2) }; });
      try { await ctl.startNotifications(); } catch (e) { ctlMsg = '응답 알림 켜기 실패: ' + e.message; }
      await sendCmd(B.ftmsCmd.request(), 0x00);
      await sendCmd(B.ftmsCmd.start(), 0x07);
      applyTrainer();
    } catch (e) { ctl = null; ctlMsg = `${e.name}: ${e.message}`; }
    render();
  }
  const connectors = { pm: connectPm, tr: connectTrainer, hr: connectHr };
  async function toggle(k) {
    if (slots[k]) return release(k);
    try { await connectors[k](); } catch (e) { if (slots[k]) release(k); err(e); }
  }

  // 트레이너에 명령을 보내고 응답 코드(1=성공)를 확인한다. 실패하면 이유를 남긴다.
  const CODES = { 2: '지원 안 함', 3: '값이 잘못됨', 4: '실행 실패', 5: '제어 권한 없음(다른 앱이 제어 중일 수 있음)' };
  async function sendCmd(cmd, op) {
    lastResp = null;
    await ctl.writeValueWithResponse(cmd);
    for (let i = 0; i < 15 && !(lastResp && lastResp.op === op); i++) await new Promise(r => setTimeout(r, 100));
    if (lastResp && lastResp.op === op && lastResp.code !== 1) throw new Error(`명령 0x${op.toString(16)} 거부: ${CODES[lastResp.code] || '코드 ' + lastResp.code}`);
  }
  async function applyTrainer() {
    if (!ctl) return;
    try { erg ? await sendCmd(B.ftmsCmd.targetPower(cfg.erg), 0x05) : await sendCmd(B.ftmsCmd.simulate(gradeOf(gear)), 0x11); ctlMsg = ''; }
    catch (e) { ctlMsg = `${e.name}: ${e.message}`; }
    render();
  }

  // ---------- 기어 / ERG ----------
  function drawGear() {
    if (erg) { $('gLbl').textContent = '목표'; $('gVal').textContent = cfg.erg; $('gSub').textContent = 'W'; $('gDn').textContent = '− 10W'; $('gUp').textContent = '+ 10W'; }
    else { const g = gradeOf(gear); $('gLbl').textContent = '기어'; $('gVal').textContent = `${gear}/20`; $('gSub').textContent = `${g >= 0 ? '+' : ''}${g.toFixed(1)}%`; $('gDn').textContent = '− 쉽게'; $('gUp').textContent = '+ 무겁게'; }
  }
  function shift(d) {
    if (erg) cfg.erg = Math.min(800, Math.max(30, cfg.erg + d * 10)), saveCfg();
    else gear = Math.min(20, Math.max(1, gear + d));
    drawGear(); applyTrainer();
  }
  $('gDn').onclick = () => shift(-1); $('gUp').onclick = () => shift(1);
  $('tog').onclick = () => { erg = !erg; $('tog').classList.toggle('on', erg); drawGear(); applyTrainer(); };

  // ---------- 데모 ----------
  function demo() {
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null; $('btnDemo').textContent = '데모'; live.pm = live.hr = live.cad = live.left = null; return; }
    $('btnDemo').textContent = '데모 끄기'; let t = 0;
    demoTimer = setInterval(() => {
      t++; live.pm = Math.max(0, Math.round(190 + 60 * Math.sin(t / 20) + (Math.random() - .5) * 40));
      live.hr = Math.round(130 + 25 * Math.sin(t / 60) + Math.random() * 3);
      live.cad = Math.round(88 + 6 * Math.sin(t / 15) + Math.random() * 3);
      live.left = 49 + Math.round(Math.sin(t / 9) * 3);
    }, 1000);
  }

  // ---------- 1초 갱신 ----------
  function tick() {
    render();
    const p = live.pm ?? live.trainer;
    if (p != null) { win.push(p); if (win.length > 3) win.shift(); }
    const a3 = win.length ? Math.round(avg(win)) : 0;
    $('power').textContent = a3;
    $('cad').textContent = live.cad ?? '--';
    $('hr').textContent = live.hr ?? '--';
    if (win.length === 3) max3 = Math.max(max3, a3);
    if (!startIso && p > 0) startIso = new Date().toISOString();
    if (startIso) samples.push({ t: samples.length, p: p ?? '', h: live.hr ?? '', c: live.cad ?? '' });
    const ps = samples.map(s => s.p).filter(x => x !== ''), ap = avg(ps);
    $('time').textContent = fmtT(samples.length);
    $('avgp').textContent = ap.toFixed(1); $('wkg').textContent = (ap / cfg.kg).toFixed(1);
    $('max3').textContent = max3; $('kj').textContent = Math.round(ps.reduce((x, y) => x + y, 0) / 1000);
    $('pftp').textContent = Math.round(a3 / cfg.ftp * 100);
    const L = live.left; $('lv').textContent = L == null ? '--' : Math.round(L); $('rv').textContent = L == null ? '--' : Math.round(100 - L);
    $('barL').style.width = (L ?? 50) + '%';
  }
  setInterval(tick, 1000); tick();

  // ---------- 리셋 / 저장 / 설정 ----------
  function reset() {
    if (samples.length > 10) localStorage.setItem(lastKey, JSON.stringify({ start: startIso, samples }));
    samples = []; startIso = null; max3 = 0; win.length = 0; tick();
  }
  function saveCfg() { localStorage.setItem(cfgKey, JSON.stringify(cfg)); $('cfg').textContent = `FTP ${cfg.ftp} W · ${cfg.kg.toFixed(1)} kg`; }
  saveCfg(); drawGear();
  const last = () => { if (samples.length > 10) return { start: startIso, samples }; return JSON.parse(localStorage.getItem(lastKey) || 'null'); };
  const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); };
  const csv = r => 'sec,power_w,hr_bpm,cadence_rpm\n' + r.samples.map(s => [s.t, s.p, s.h, s.c].join(',')).join('\n');
  function tcx(r) {
    const t0 = new Date(r.start).getTime();
    const pts = r.samples.map(s => `<Trackpoint><Time>${new Date(t0 + s.t * 1000).toISOString()}</Time>` + (s.h !== '' ? `<HeartRateBpm><Value>${s.h}</Value></HeartRateBpm>` : '') + (s.c !== '' ? `<Cadence>${s.c}</Cadence>` : '') + (s.p !== '' ? `<Extensions><TPX xmlns="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Watts>${s.p}</Watts></TPX></Extensions>` : '') + `</Trackpoint>`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Id>${r.start}</Id><Lap StartTime="${r.start}"><TotalTimeSeconds>${r.samples.length}</TotalTimeSeconds><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track>${pts}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
  }
  const ex = f => { const r = last(); if (!r) return alert('저장된 기록이 없습니다.'); f(r); };
  $('exCsv').onclick = () => ex(r => download(`ride-${r.start.slice(0, 10)}.csv`, csv(r), 'text/csv'));
  $('exTcx').onclick = () => ex(r => download(`ride-${r.start.slice(0, 10)}.tcx`, tcx(r), 'application/xml'));
  $('btnSet').onclick = () => { $('iFtp').value = cfg.ftp; $('iKg').value = cfg.kg; $('iErg').value = cfg.erg; $('dlg').showModal(); };
  $('dlgOk').onclick = () => { cfg.ftp = +$('iFtp').value || 200; cfg.kg = +$('iKg').value || 70; cfg.erg = +$('iErg').value || 150; saveCfg(); drawGear(); applyTrainer(); $('dlg').close(); };
  $('fs').onclick = () => { $('dlg').close(); immersive(); };
  $('btnReset').onclick = () => { if (!samples.length || confirm('기록을 저장하고 리셋할까요?')) reset(); };
  $('btnDemo').onclick = demo;
  if (!navigator.bluetooth) $('warn').textContent = '이 브라우저는 블루투스(Web Bluetooth)를 지원하지 않습니다. 안드로이드 Chrome에서 열어 주세요.';
  for (const k of ['pm', 'tr', 'hr']) $('bt_' + k).onclick = () => toggle(k);
  $('btnPm').onclick = () => toggle('pm'); $('btnHr').onclick = () => toggle('hr'); $('btnTr').onclick = () => toggle('tr'); $('btnTrTop').onclick = () => toggle('tr');
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
