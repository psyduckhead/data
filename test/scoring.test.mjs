import assert from 'node:assert/strict';
import { DEFAULT_RULES as R, ranks, computePts, ptsToScores, gameResult, playerStats, headToHead } from '../js/scoring.js';
import { mergeGames } from '../js/store.js';

// 用户例子：1 位 50000 → (50000-30000)/1000 + 20 + 20 = +60.0
const s1 = [50000, 30000, 15000, 5000];
assert.deepEqual(computePts(s1, R), [60, 10, -25, -45]);
assert.equal(computePts(s1, R).reduce((a, b) => a + b, 0), 0);
// 马点 → 点数
assert.deepEqual(ptsToScores([60, 10, -25, -45], R), s1);
const s2 = [32100, 41000, 8400, 18500];
assert.deepEqual(ptsToScores(computePts(s2, R), R), s2);
assert.deepEqual(computePts(s2, R), [12.1, 51, -41.6, -21.5]);
// 负分
const s3 = [-3200, 61200, 22000, 20000];
assert.deepEqual(ptsToScores(computePts(s3, R), R), s3);
// 同点按座位
assert.deepEqual(ranks([30000, 30000, 20000, 20000]), [0, 1, 2, 3]);

const G = (players, scores, chips = [0, 0, 0, 0]) => ({ id: players.join() + scores, date: '2026-11-01', rules: R, players, scores, chips });
const games = [
  G(['A', 'B', 'C', 'D'], [50000, 30000, 15000, 5000], [3, -1, 0, -2]),
  G(['B', 'A', 'C', 'E'], [40000, 30000, 20000, 10000]),
  G(['C', 'D', 'A', 'B'], [40000, 30000, 20000, 10000]),
];
assert.equal(gameResult(games[0])[0].rank, 1);
const A = playerStats(games).find((s) => s.name === 'A');
assert.equal(A.games, 3); assert.equal(A.chips, 3); assert.deepEqual(A.rankCount, [1, 1, 1, 0]);
assert.equal(A.pt, 60 + 10 - 20);
// 榜单字段：top 率、避 4 率、最高分、top 次数
assert.equal(A.tops, 1); assert.equal(A.topRate, 1 / 3); assert.equal(A.avoid4Rate, 1);
assert.equal(A.maxScore, 50000); assert.equal(A.maxScoreDate, '2026-11-01');
const Bs = playerStats(games).find((s) => s.name === 'B');
assert.equal(Bs.tops, 1); assert.ok(Math.abs(Bs.avoid4Rate - 2 / 3) < 1e-9);
// 连对率 = (1 位 + 2 位) / 场数
assert.equal(A.rentaiRate, 2 / 3); assert.equal(Bs.rentaiRate, 2 / 3);
// 狗率：只按记了 chips 的场次算。games[0] 自带 chips（A +3）；11-01 另有当日 chips 记录（A +4 → 只计入 A 在当天没有自带 chips 的 2 场）
{
  const st = Object.fromEntries(playerStats(games, [{ date: '2026-11-01', players: ['A', 'E'], chips: [4, -4] }]).map((x) => [x.name, x]));
  assert.equal(st.A.chips, 7); assert.equal(st.A.chipGames, 3); assert.equal(st.A.dogRate, 7 / 3);
  assert.equal(st.E.chipGames, 1); assert.equal(st.E.dogRate, -4);
  assert.equal(st.C.chipGames, 1); assert.equal(st.C.dogRate, 0);     // 只有自带 chips 的那一场（0 枚）
  const noChips = playerStats([G(['A', 'B', 'C', 'D'], [40000, 30000, 20000, 10000])])[0];
  assert.equal(noChips.dogRate, null);
} assert.equal(Bs.maxScore, 40000);
// 当日 chips 记录与旧的每场 chips 一起计入
const withDay = Object.fromEntries(playerStats(games, [{ date: '2026-11-01', players: ['A', 'B', 'Z'], chips: [5, -3, -2] }]).map((x) => [x.name, x]));
assert.equal(withDay.A.chips, 8); assert.equal(withDay.B.chips, -4);
assert.equal(withDay.Z, undefined); // 没有对局的玩家不进排行榜
const h = Object.fromEntries(headToHead(games, 'A').map((x) => [x.name, x]));
assert.equal(h.B.games, 3); assert.equal(h.B.wins, 2); assert.equal(h.B.losses, 1);
assert.equal(h.C.games, 3); assert.equal(h.C.wins, 2);
assert.equal(h.E.games, 1); assert.equal(h.E.winRate, 1);
assert.equal(h.D.wins, 1); assert.equal(h.D.games, 2);

const merged = mergeGames([{ id: 'a', updatedAt: '1' }, { id: 'b' }], [{ id: 'a', updatedAt: '2', x: 1 }], new Set(['a']), new Set(['b']));
assert.deepEqual(merged, [{ id: 'a', updatedAt: '2', x: 1 }]);
console.log('all tests passed');

// 照片识别验算
{
  const { verifyRecognized } = await import('../js/scoring.js');
  const P = (names, vals) => names.map((name, i) => ({ name, value: vals[i] }));
  const N = ['A', 'B', 'C', 'D'];
  const res = {
    games: [
      { kind: 'pt', players: P(N, [60, 10, -25, -45]) },
      { kind: 'score', players: P(N, [30000, 40000, 20000, 10000]) }, // pt: 10, 50, -20, -40
      { kind: 'pt', players: P(N, [10, 10, -20, 1]) },                 // 合计不为 0
    ],
    totals: P(N, [80, 70, -65, -84]),                                  // 各场马点按人累加
  };
  const v = verifyRecognized(res, R);
  assert.deepEqual(v.games.map((g) => g.ok), [true, true, false]);
  assert.equal(v.games[2].diff, 1);
  assert.deepEqual(v.totals.map((t) => t.ok), [true, true, true, true]);
  const bad = verifyRecognized({ games: res.games.slice(0, 2), totals: P(N, [70, 60, -45, -80]) }, R);
  assert.deepEqual(bad.totals.map((t) => t.ok), [true, true, true, false]);
  assert.equal(bad.totals[3].computed, -85);
  assert.equal(bad.allOk, false);
  // 合计按原始点数简写（千点）也能吻合
  const raw = verifyRecognized({ games: [res.games[1]], totals: P(N, [30, 40, 20, 10]) }, R);
  assert.ok(raw.totals.every((t) => t.ok));
}
console.log('verify tests passed');

// 识别结果 → 对局；批量改名
{
  const { recognizedToGame, renameRecognized } = await import('../js/scoring.js');
  const P = (names, vals) => names.map((name, i) => ({ name, value: vals[i] }));
  assert.deepEqual(recognizedToGame({ kind: 'pt', players: P(['A', 'B', 'C', 'D'], [60, 10, -25, -45]) }, R),
    { players: ['A', 'B', 'C', 'D'], scores: [50000, 30000, 15000, 5000] });
  assert.deepEqual(recognizedToGame({ kind: 'score', players: P(['A', 'B', 'C', 'D'], [50000, 30000, 15000, 5000]) }, R).scores, [50000, 30000, 15000, 5000]);
  assert.equal(recognizedToGame({ kind: 'pt', players: P(['A', 'B', 'C', 'D'], [60, 10, -25, -44]) }, R).error, '马点合计不为 0');
  assert.equal(recognizedToGame({ kind: 'score', players: P(['A', 'A', 'C', 'D'], [50000, 30000, 15000, 5000]) }, R).error, '玩家名重复');
  assert.equal(recognizedToGame({ kind: 'score', players: P(['A', 'B', 'C'], [50000, 30000, 20000]) }, R).error, '只有 3 人');
  const res = { games: [{ kind: 'pt', players: P(['小明', '小江', 'C', 'D'], [1, 2, 3, -6]) }], chips: [{ name: '小江', count: 2 }], totals: P(['小江'], [2]), money: [] };
  const rn = renameRecognized(res, { 小江: '小红', 小明: '' });
  assert.deepEqual(rn.games[0].players.map((p) => p.name), ['小明', '小红', 'C', 'D']);
  assert.equal(rn.chips[0].name, '小红'); assert.equal(rn.totals[0].name, '小红');
  assert.equal(res.chips[0].name, '小江'); // 不修改原对象
}
console.log('recognize helpers tests passed');

// 合并当日 chips（移动日期时用）
{
  const { mergeChipDays } = await import('../js/store.js');
  assert.deepEqual(mergeChipDays({ players: ['A', 'B'], chips: [3, -3] }, { players: ['B', 'C'], chips: [2, -2] }),
    { players: ['A', 'B', 'C'], chips: [3, -1, -2] });
  assert.deepEqual(mergeChipDays(undefined, { players: ['A'], chips: [1] }), { players: ['A'], chips: [1] });
}
console.log('chip merge tests passed');

// pt 走势；名字不区分大小写
{
  const { ptTrend, nameKey, recognizedToGame } = await import('../js/scoring.js');
  const T = (date, players, scores) => ({ id: date + players + scores, date, rules: R, players, scores });
  const tg = [
    T('2026-11-02', ['A', 'B', 'C', 'D'], [50000, 30000, 15000, 5000]),   // A +60, B +10
    T('2026-11-01', ['A', 'B', 'C', 'D'], [40000, 30000, 20000, 10000]),  // A +50, B +10
    T('2026-11-01', ['B', 'A', 'C', 'D'], [40000, 30000, 20000, 10000]),  // A +10, B +50
    T('2026-11-05', ['B', 'C', 'D', 'E'], [40000, 30000, 20000, 10000]),  // B +50（A 未出场）
  ];
  const tr = ptTrend(tg, ['A', 'B', 'Z']);
  assert.deepEqual(tr.dates, ['2026-11-01', '2026-11-02', '2026-11-05']);
  assert.deepEqual(tr.series[0].points, [
    { date: '2026-11-01', day: 60, cum: 60, games: 2 },
    { date: '2026-11-02', day: 60, cum: 120, games: 1 },
  ]);
  assert.deepEqual(tr.series[1].points.map((p) => p.cum), [60, 70, 120]);
  assert.deepEqual(tr.series[2].points, []);
  assert.equal(nameKey(' SKY '), 'sky');
  const P = (names) => names.map((name, i) => ({ name, value: [50000, 30000, 15000, 5000][i] }));
  assert.equal(recognizedToGame({ kind: 'score', players: P(['sky', 'SKY', 'C', 'D']) }, R).error, '玩家名重复');
}
console.log('trend & name tests passed');

// store：名字统一写法
{
  const { store } = await import('../js/store.js');
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  store.games = [
    { id: 'g1', date: '2026-11-01', players: ['SKY', 'b', 'c', 'd'], scores: [1, 2, 3, 4] },
    { id: 'g2', date: '2026-11-02', players: ['SKY', 'b', 'c', 'd'], scores: [1, 2, 3, 4] },
    { id: 'g3', date: '2026-11-03', players: ['sky', 'B', 'c', 'd'], scores: [1, 2, 3, 4] },
  ];
  store.chipDays = [{ id: 'chips-2026-11-03', date: '2026-11-03', players: ['sky', 'SKY', 'c'], chips: [2, 3, -5] }];
  store.pending = new Set(); store.deleted = new Set();
  assert.equal(store.normalizeNames(), 2);
  assert.deepEqual(store.games[2].players, ['SKY', 'b', 'c', 'd']);
  assert.deepEqual(store.chipDays[0].players, ['SKY', 'c']); assert.deepEqual(store.chipDays[0].chips, [5, -5]);
  assert.deepEqual([...store.pending].sort(), ['chips-2026-11-03', 'g3']);
  assert.deepEqual(store.players(), ['SKY', 'b', 'c', 'd']);
  assert.equal(store.canonical(' Sky '), 'SKY'); assert.equal(store.canonical('新人'), '新人');
}
console.log('store name tests passed');

// 钱数；位置
{
  const { recognizedMoney, moneyOf, DEFAULT_MONEY } = await import('../js/scoring.js');
  assert.equal(moneyOf(12.3, 2, DEFAULT_MONEY), 469);            // 12.3×30 + 2×50
  assert.equal(moneyOf(-45, -3, { rate: 100, chipValue: 200 }), -5100);
  const P = (names, vals) => names.map((name, i) => ({ name, value: vals[i] }));
  const res = {
    games: [
      { kind: 'pt', players: P(['A', 'B', 'C', 'D'], [60, 10, -25, -45]) },
      { kind: 'score', players: P(['a', 'B', 'C', 'D'], [30000, 40000, 20000, 10000]) },  // pt: 10, 50, -20, -40；a 与 A 同一人
    ],
    chips: [{ name: 'A', count: 3 }, { name: 'D', count: -3 }],
    money: P(['A', 'D'], [2250, -2600]),
  };
  const m = Object.fromEntries(recognizedMoney(res, R).map((x) => [x.name, x]));
  assert.equal(m.A.pt, 70); assert.equal(m.A.chips, 3); assert.equal(m.A.money, 2250); assert.equal(m.A.ok, true);
  assert.equal(m.D.money, -85 * 30 - 150); assert.equal(m.D.ok, false); assert.equal(m.D.written, -2600);
  assert.equal(m.B.written, null); assert.equal(m.B.money, 1800);
  const total = recognizedMoney(res, R).reduce((a, x) => a + x.money, 0);
  assert.equal(total, 0);

  const { store, chipDayId, placeOf } = await import('../js/store.js');
  assert.equal(chipDayId('2026-12-01'), 'chips-2026-12-01');
  assert.equal(chipDayId('2026-12-01', '杭府'), 'chips-2026-12-01@杭府');
  assert.equal(placeOf({}), '雀庄'); assert.equal(placeOf({ place: ' 梅府 ' }), '梅府');
  store.games = [
    { id: 'p1', date: '2026-12-01', players: ['A', 'B', 'C', 'D'], scores: [1, 2, 3, 4] },
    { id: 'p2', date: '2026-12-01', place: '杭府', players: ['E', 'F', 'G', 'H'], scores: [1, 2, 3, 4] },
  ];
  store.chipDays = [];
  store.pending = new Set(); store.deleted = new Set();
  store.saveChipDay({ date: '2026-12-01', players: ['A', 'B'], chips: [1, -1] });
  store.saveChipDay({ date: '2026-12-01', place: '杭府', players: ['E', 'F'], chips: [2, -2] });
  assert.equal(store.chipDays.length, 2);
  assert.deepEqual(store.getChipDay('2026-12-01').chips, [1, -1]);
  assert.deepEqual(store.getChipDay('2026-12-01', '杭府').chips, [2, -2]);
  assert.deepEqual(store.places().slice(0, 3), ['雀庄', '杭府', '梅府']);
  // 只移动杭府那一桌
  assert.equal(store.moveDay('2026-12-01', '2026-12-02', '杭府'), 1);
  assert.equal(store.games.find((g) => g.id === 'p2').date, '2026-12-02');
  assert.equal(store.games.find((g) => g.id === 'p1').date, '2026-12-01');
  assert.deepEqual(store.getChipDay('2026-12-02', '杭府').chips, [2, -2]);
  assert.equal(store.getChipDay('2026-12-01', '杭府'), undefined);
  assert.ok(store.getChipDay('2026-12-01'));
  // 同一天改位置：雀庄 → 梅府（对局和 chips 一起）
  assert.equal(store.moveDay('2026-12-01', '2026-12-01', '雀庄', '梅府'), 1);
  assert.equal(store.games.find((g) => g.id === 'p1').place, '梅府');
  assert.equal(store.getChipDay('2026-12-01'), undefined);
  assert.deepEqual(store.getChipDay('2026-12-01', '梅府').chips, [1, -1]);
  // 日期和位置都不变：什么都不做，chips 不会翻倍
  assert.equal(store.moveDay('2026-12-01', '2026-12-01', '梅府', '梅府'), 0);
  assert.deepEqual(store.getChipDay('2026-12-01', '梅府').chips, [1, -1]);
  // 同时改日期和位置，合并到已有 chips
  assert.equal(store.moveDay('2026-12-01', '2026-12-02', '梅府', '杭府'), 1);
  assert.deepEqual(store.getChipDay('2026-12-02', '杭府').players, ['E', 'F', 'A', 'B']);
  // 单场改位置
  assert.equal(store.moveGame('p1', '雀庄'), true);
  assert.equal(placeOf(store.getGame('p1')), '雀庄');
  assert.equal(store.moveGame('p1', '雀庄'), false);
  assert.equal(store.moveGame('p1', '  '), false);
}
console.log('money & place tests passed');
