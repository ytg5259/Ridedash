// 블루투스(BLE) 표준 프로필 해석. 브라우저/노드 양쪽에서 사용 가능.
(function (root) {
  const U = {
    hr: 0x180d, hrMeasure: 0x2a37,
    power: 0x1818, powerMeasure: 0x2a63,
    csc: 0x1816, cscMeasure: 0x2a5b,
    ftms: 0x1826, bikeData: 0x2ad2,
  };

  function parseHeartRate(dv) {
    const f = dv.getUint8(0);
    return (f & 1) ? dv.getUint16(1, true) : dv.getUint8(1);
  }

  // 크랭크 회전수 변화량 -> 케이던스(rpm). 시간 단위 1/1024초.
  function crankCadence(prev, revs, time) {
    let rpm = null;
    if (prev && time !== prev.time) {
      const dr = (revs - prev.revs + 65536) % 65536;
      const dt = ((time - prev.time + 65536) % 65536) / 1024;
      if (dt > 0 && dt < 3) rpm = Math.round((dr / dt) * 60);
    }
    return { rpm, state: { revs, time } };
  }

  function parseCyclingPower(dv) {
    const flags = dv.getUint16(0, true);
    const power = dv.getInt16(2, true);
    let o = 4, crank = null, left = null;
    if (flags & 0x01) {            // 좌우 균형(0.5% 단위). 기준 비트(0x02)가 1이면 값은 왼쪽 비율
      const v = dv.getUint8(o) / 2; left = (flags & 0x02) ? v : 100 - v; o += 1;
    }
    if (flags & 0x04) o += 2;      // 누적 토크
    if (flags & 0x10) o += 6;      // 휠 회전 데이터
    if (flags & 0x20) { crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true) }; }
    return { power, crank, left };
  }

  function parseCsc(dv) {
    const flags = dv.getUint8(0);
    let o = 1, crank = null;
    if (flags & 0x01) o += 6;
    if (flags & 0x02) crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true) };
    return { crank };
  }

  // FTMS 실내 자전거 데이터(스마트 트레이너/자전거)
  function parseBikeData(dv) {
    const f = dv.getUint16(0, true);
    let o = 2;
    const r = {};
    if (!(f & 0x0001)) { r.speed = dv.getUint16(o, true) / 100; o += 2; }
    if (f & 0x0002) o += 2;
    if (f & 0x0004) { r.cadence = dv.getUint16(o, true) / 2; o += 2; }
    if (f & 0x0008) o += 2;
    if (f & 0x0010) o += 3;
    if (f & 0x0020) o += 2;
    if (f & 0x0040) { r.power = dv.getInt16(o, true); o += 2; }
    if (f & 0x0080) o += 2;
    if (f & 0x0100) o += 5;
    if (f & 0x0200) { r.hr = dv.getUint8(o); o += 1; }
    return r;
  }

    // FTMS 제어: 트레이너 제어권 요청 / ERG 목표 파워 / 경사(시뮬레이션)
  const ftmsCmd = {
    request: () => new Uint8Array([0x00]),
    start: () => new Uint8Array([0x07]),
    targetPower: w => { const b = new DataView(new ArrayBuffer(3)); b.setUint8(0, 0x05); b.setInt16(1, Math.round(w), true); return new Uint8Array(b.buffer); },
    simulate: gradePct => { const b = new DataView(new ArrayBuffer(7)); b.setUint8(0, 0x11); b.setInt16(1, 0, true); b.setInt16(3, Math.round(gradePct * 100), true); b.setUint8(5, 40); b.setUint8(6, 51); return new Uint8Array(b.buffer); },
  };
  U.ftmsControl = 0x2ad9;

  root.RideBLE = { ftmsCmd, U, parseHeartRate, parseCyclingPower, parseCsc, parseBikeData, crankCadence };
  if (typeof module !== 'undefined') module.exports = root.RideBLE;
})(typeof window !== 'undefined' ? window : globalThis);
