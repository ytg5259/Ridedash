const B = require('./ble.js'), assert = require('assert');
const dv = a => new DataView(new Uint8Array(a).buffer);
assert.strictEqual(B.parseHeartRate(dv([0, 142])), 142);
assert.strictEqual(B.parseHeartRate(dv([1, 0x2c, 0x01])), 300);
// 파워 250W, 크랭크 데이터 포함(flags 0x20): revs=10, time=1024
let p = B.parseCyclingPower(dv([0x20, 0, 250, 0, 10, 0, 0, 4]));
assert.deepStrictEqual(p, { power: 250, crank: { revs: 10, time: 1024 }, left: null });
// 좌우 균형: flags 0x03, 값 104(=52%), 기준=왼쪽
p = B.parseCyclingPower(dv([0x03, 0, 200, 0, 104]));
assert.strictEqual(p.left, 52);
assert.deepStrictEqual([...B.ftmsCmd.targetPower(150)], [5, 150, 0]);
assert.deepStrictEqual([...B.ftmsCmd.simulate(1)], [0x11, 0, 0, 100, 0, 40, 51]);
// 1초에 1.5회전 => 90rpm
assert.strictEqual(B.crankCadence({ revs: 10, time: 0 }, 11, 683).rpm, 90);
// FTMS: speed 30.00km/h, cadence 90rpm(180), power 200W
const f = B.parseBikeData(dv([0x44, 0, 0xb8, 0x0b, 180, 0, 200, 0]));
assert.deepStrictEqual(f, { speed: 30, cadence: 90, power: 200 });
console.log('ble parsers OK');
