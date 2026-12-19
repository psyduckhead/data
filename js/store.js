// 数据存储：本地缓存 + 站点 data/games.json + GitHub API 同步

const LS = {
  db: 'mj.db',          // {games, chipDays, pending:[id], deleted:[id]}
  settings: 'mj.settings',
  token: 'mj.token',
  geminiKey: 'mj.geminiKey',
  oldAnthropicKey: 'mj.apikey', // 旧版本的 Anthropic Key，启动时清除
};

/** 玩家名比较用的键：英文不区分大小写（与 scoring.js 的 nameKey 相同；这里不 import，避免模块版本号不一致） */
const nameKey = (n) => String(n ?? '').trim().toLowerCase();

/** 位置：旧数据没有位置，一律当作默认位置 */
export const DEFAULT_PLACE = '雀庄';
export const PRESET_PLACES = [DEFAULT_PLACE, '杭府', '梅府'];
export const placeOf = (x) => (x?.place && String(x.place).trim()) || DEFAULT_PLACE;

/** 每个「日期 + 位置」一条 chips 记录；默认位置沿用旧 id（chips-日期），旧记录不用迁移 */
export const chipDayId = (date, place = DEFAULT_PLACE) => (place === DEFAULT_PLACE ? `chips-${date}` : `chips-${date}@${place}`);

function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
function lsSet(key, val) {
  try {
    if (val == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(val));
  } catch (e) { console.warn('localStorage 不可用', e); }
}

export const store = {
  games: [],
  chipDays: [], // [{id, date, players:[], chips:[], updatedAt}]
  pending: new Set(),
  deleted: new Set(),
  remoteLoaded: false,

  async init() {
    lsSet(LS.oldAnthropicKey, null);
    const local = lsGet(LS.db, { games: [], chipDays: [], pending: [], deleted: [] });
    this.pending = new Set(local.pending || []);
    this.deleted = new Set(local.deleted || []);
    let remote = null;
    try {
      const res = await fetch(`data/games.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) remote = await res.json();
    } catch { /* 离线或本地打开 */ }
    if (remote) {
      this.remoteLoaded = true;
      this.games = mergeGames(remote.games || [], local.games || [], this.pending, this.deleted);
      this.chipDays = mergeGames(remote.chips || [], local.chipDays || [], this.pending, this.deleted);
    } else {
      this.games = local.games || [];
      this.chipDays = local.chipDays || [];
    }
    this.normalizeNames();
    this.persist();
  },

  // ---------- 玩家名：英文不区分大小写 ----------
  /** 每个名字键 → 最常用的写法（同样常用时取先出现的） */
  canonMap() {
    if (this._canon) return this._canon;
    const count = new Map();
    const add = (n) => { const t = String(n ?? '').trim(); if (t) count.set(t, (count.get(t) || 0) + 1); };
    this.games.forEach((g) => g.players.forEach(add));
    this.chipDays.forEach((d) => d.players.forEach(add));
    const best = new Map();
    for (const [name, c] of count) {
      const k = nameKey(name), cur = best.get(k);
      if (!cur || c > count.get(cur)) best.set(k, name);
    }
    return (this._canon = best);
  },

  /** 已有玩家的统一写法；新名字原样返回（去掉首尾空格） */
  canonical(name) {
    const t = String(name ?? '').trim();
    return this.canonMap().get(nameKey(t)) || t;
  },

  /** 把大小写不同的同名玩家统一成最常用的写法，改动的记录标为待同步 */
  normalizeNames() {
    this._canon = null;
    const now = new Date().toISOString();
    let n = 0;
    this.games = this.games.map((g) => {
      const players = g.players.map((p) => this.canonical(p));
      if (players.every((p, i) => p === g.players[i])) return g;
      if (new Set(players).size !== players.length) return g; // 同一场里出现两种写法：保持原样，避免变成重复玩家
      n++;
      this.pending.add(g.id);
      return { ...g, players, updatedAt: now };
    });
    this.chipDays = this.chipDays.map((d) => {
      const merged = mergeChipDays(undefined, { players: d.players.map((p) => this.canonical(p)), chips: d.chips });
      if (merged.players.length === d.players.length && merged.players.every((p, i) => p === d.players[i])) return d;
      n++;
      this.pending.add(d.id);
      return { ...d, ...merged, updatedAt: now };
    });
    this._canon = null;
    return n;
  },

  persist() {
    lsSet(LS.db, { games: this.games, chipDays: this.chipDays, pending: [...this.pending], deleted: [...this.deleted] });
  },

  get dirtyCount() { return this.pending.size + this.deleted.size; },

  getGame(id) { return this.games.find((g) => g.id === id); },

  saveGame(game) {
    game.players = game.players.map((p) => this.canonical(p));
    this._canon = null;
    game.updatedAt = new Date().toISOString();
    const i = this.games.findIndex((g) => g.id === game.id);
    if (i >= 0) this.games[i] = game; else this.games.push(game);
    this.pending.add(game.id);
    this.deleted.delete(game.id);
    this.persist();
  },

  deleteGame(id) {
    this.games = this.games.filter((g) => g.id !== id);
    this.pending.delete(id);
    this.deleted.add(id);
    this.persist();
  },

  getChipDay(date, place = DEFAULT_PLACE) { return this.chipDays.find((d) => d.date === date && placeOf(d) === place); },

  saveChipDay(rec) {
    // 统一写法；大小写不同的同一人合并相加
    Object.assign(rec, mergeChipDays(undefined, { players: rec.players.map((p) => this.canonical(p)), chips: rec.chips }));
    this._canon = null;
    rec.place = placeOf(rec);
    rec.id = chipDayId(rec.date, rec.place);
    rec.updatedAt = new Date().toISOString();
    this.chipDays = this.chipDays.filter((d) => d.id !== rec.id).concat(rec);
    this.pending.add(rec.id);
    this.deleted.delete(rec.id);
    this.persist();
  },

  deleteChipDay(date, place = DEFAULT_PLACE) {
    const id = chipDayId(date, place);
    this.chipDays = this.chipDays.filter((d) => d.id !== id);
    this.pending.delete(id);
    this.deleted.add(id);
    this.persist();
  },

  /**
   * 把某天（某个位置，不传则所有位置）的对局和当日 chips 移到另一天和/或另一个位置（toPlace 不传则位置不变）；
   * 目标日同一位置已有 chips 时按玩家相加。返回移动的场数
   */
  moveDay(from, to, place = null, toPlace = null) {
    toPlace = toPlace && String(toPlace).trim() ? String(toPlace).trim() : null;
    if (!from || !to) return 0;
    const match = (x) => x.date === from && (place == null || placeOf(x) === place);
    const target = (x) => toPlace || placeOf(x);
    const games = this.games.filter((g) => match(g) && (g.date !== to || placeOf(g) !== target(g)));
    games.forEach((g) => this.saveGame({ ...g, date: to, place: target(g) }));
    for (const src of this.chipDays.filter(match)) {
      const pl = placeOf(src), np = target(src);
      if (from === to && pl === np) continue;
      const merged = mergeChipDays(this.getChipDay(to, np), src);
      this.deleteChipDay(from, pl);
      this.saveChipDay({ date: to, place: np, ...merged });
    }
    return games.length;
  },

  /** 只改某一场的位置（当日 chips 不动） */
  moveGame(id, toPlace) {
    const g = this.getGame(id), np = String(toPlace ?? '').trim();
    if (!g || !np || placeOf(g) === np) return false;
    this.saveGame({ ...g, place: np });
    return true;
  },

  /** 所有用过的位置：预设在前，其余按出现次数 */
  places() {
    const count = new Map();
    [...this.games, ...this.chipDays].forEach((x) => { const p = placeOf(x); count.set(p, (count.get(p) || 0) + 1); });
    const others = [...count.keys()].filter((p) => !PRESET_PLACES.includes(p)).sort((a, b) => count.get(b) - count.get(a));
    return [...PRESET_PLACES, ...others];
  },

  /** 返回导入的条数（对局 + chips 记录） */
  importGames(list, chipList = []) {
    let n = 0;
    for (const g of list) {
      if (!g || !g.id || g.players?.length !== 4 || g.scores?.length !== 4) continue;
      const cur = this.getGame(g.id);
      if (!cur || (g.updatedAt || '') > (cur.updatedAt || '')) { this.saveGame({ ...g }); n++; }
    }
    for (const d of chipList) {
      if (!d || !d.date || !Array.isArray(d.players) || !Array.isArray(d.chips)) continue;
      const cur = this.getChipDay(d.date, placeOf(d));
      if (!cur || (d.updatedAt || '') > (cur.updatedAt || '')) {
        this.saveChipDay({ ...d });
        n++;
      }
    }
    return n;
  },

  sortedGames() {
    return this.games.slice().sort((a, b) => (a.date + (a.createdAt || '')).localeCompare(b.date + (b.createdAt || '')));
  },

  players() {
    return [...this.canonMap().values()].sort();
  },

  getSettings() { return lsGet(LS.settings, {}); },
  setSettings(s) { lsSet(LS.settings, s); },
  getToken() { return lsGet(LS.token, ''); },
  setToken(t) { lsSet(LS.token, t || null); },
  getApiKey() { return lsGet(LS.geminiKey, ''); },
  setApiKey(k) { lsSet(LS.geminiKey, k || null); },

  sortedChipDays() { return this.chipDays.slice().sort((a, b) => a.date.localeCompare(b.date)); },

  exportJSON() {
    return JSON.stringify({ version: 1, games: this.sortedGames(), chips: this.sortedChipDays() }, null, 2);
  },

  // ---------- GitHub 同步 ----------
  githubConfig() {
    const s = this.getSettings().github || {};
    const guess = guessRepo();
    return {
      owner: s.owner || guess.owner || '',
      repo: s.repo || guess.repo || '',
      branch: s.branch || 'main',
      path: s.path || 'data/games.json',
    };
  },

  canSync() {
    const c = this.githubConfig();
    return !!(this.getToken() && c.owner && c.repo);
  },

  async sync() {
    const cfg = this.githubConfig();
    const token = this.getToken();
    if (!token || !cfg.owner || !cfg.repo) throw new Error('请先在「设置」里填写 GitHub 仓库和 Token');
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, sha } = await ghRead(cfg, token);
      const merged = mergeGames(data.games || [], this.games, this.pending, this.deleted);
      merged.sort((a, b) => (a.date + (a.createdAt || '')).localeCompare(b.date + (b.createdAt || '')));
      const chips = mergeGames(data.chips || [], this.chipDays, this.pending, this.deleted);
      chips.sort((a, b) => a.date.localeCompare(b.date));
      const body = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), games: merged, chips }, null, 2) + '\n';
      const ok = await ghWrite(cfg, token, body, sha, `更新麻将记录（${merged.length} 场）`);
      if (ok) {
        this.games = merged;
        this.chipDays = chips;
        this.pending.clear();
        this.deleted.clear();
        this.persist();
        return merged.length;
      }
    }
    throw new Error('同步冲突，请稍后重试');
  },

  async testGithub() {
    const cfg = this.githubConfig();
    const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}`, { headers: ghHeaders(this.getToken()) });
    if (!res.ok) throw new Error(`无法访问仓库（HTTP ${res.status}）`);
    const info = await res.json();
    if (info.permissions && !info.permissions.push) throw new Error(`当前账号对 ${info.full_name} 没有写入权限`);
    // repo 信息里的 permissions 只反映账号权限；创建一个不被引用的 blob 来实际验证 Token 的 Contents 写权限
    // （不产生提交、不改动任何文件，GitHub 会自动清理）
    const w = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}/git/blobs`, {
      method: 'POST',
      headers: ghHeaders(this.getToken()),
      body: JSON.stringify({ content: 'write-check', encoding: 'utf-8' }),
    });
    if (w.status === 401) throw new Error('GitHub Token 无效或已过期');
    if (!w.ok) throw new Error(writeDeniedMsg(cfg));
    return `${info.full_name}，可以写入`;
  },
};

/** 合并两条当日 chips 记录（按玩家相加），返回 {players, chips} */
export function mergeChipDays(a, b) {
  const players = [], chips = [];
  for (const rec of [a, b]) {
    rec?.players.forEach((name, i) => {
      const k = players.indexOf(name);
      if (k >= 0) chips[k] += rec.chips[i] || 0;
      else { players.push(name); chips.push(rec.chips[i] || 0); }
    });
  }
  return { players, chips };
}

/** 以远端为基础，叠加本地待同步修改与删除 */
export function mergeGames(remoteGames, localGames, pending, deleted) {
  const map = new Map(remoteGames.map((g) => [g.id, g]));
  for (const g of localGames) {
    if (!pending.has(g.id)) continue;
    const r = map.get(g.id);
    if (!r || (g.updatedAt || '') >= (r.updatedAt || '')) map.set(g.id, g);
  }
  deleted.forEach((id) => map.delete(id));
  return [...map.values()];
}

function guessRepo() {
  const host = location.hostname;
  const m = host.match(/^([^.]+)\.github\.io$/i);
  if (!m) return {};
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return { owner: m[1], repo: seg && !seg.includes('.') ? seg : `${m[1]}.github.io` };
}

function ghHeaders(token) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

function contentsUrl(cfg) {
  return `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}`;
}

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function ghRead(cfg, token) {
  const url = `${contentsUrl(cfg)}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`;
  const res = await fetch(url, { headers: ghHeaders(token), cache: 'no-store' });
  if (res.status === 404) return { data: { games: [] }, sha: null };
  if (!res.ok) throw new Error(`读取 GitHub 失败（HTTP ${res.status}）`);
  const meta = await res.json();
  let text;
  if (meta.content && meta.encoding === 'base64') {
    text = b64decode(meta.content);
  } else {
    // 文件超过 1MB 时需要用 raw 方式读取
    const raw = await fetch(url, { headers: { ...ghHeaders(token), Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
    text = await raw.text();
  }
  return { data: text.trim() ? JSON.parse(text) : { games: [] }, sha: meta.sha };
}

function writeDeniedMsg(cfg) {
  return `Token 无法写入 ${cfg.owner}/${cfg.repo}（分支 ${cfg.branch}）。请确认：① 用户名/仓库名填写正确；`
    + `② Fine-grained token 的 Resource owner 是 ${cfg.owner}，且 Repository access 选中了 ${cfg.repo}；`
    + `③ 如果你是协作者而不是仓库主人，fine-grained token 不能写别人的个人仓库，请改用 Tokens (classic) 并勾选 public_repo`;
}

async function ghWrite(cfg, token, text, sha, message) {
  const body = { message, content: b64encode(text), branch: cfg.branch };
  if (sha) body.sha = sha;
  const res = await fetch(contentsUrl(cfg), { method: 'PUT', headers: ghHeaders(token), body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) return false;
  if (res.status === 403 || res.status === 404) {
    const j = await res.json().catch(() => ({}));
    if (/protected branch|rule/i.test(j.message || '')) throw new Error(`分支 ${cfg.branch} 有保护规则，禁止直接写入：${j.message}`);
    throw new Error(writeDeniedMsg(cfg));
  }
  if (res.status === 401) throw new Error('GitHub Token 无效或已过期，请在「设置」中重新填写');
  if (!res.ok) throw new Error(`写入 GitHub 失败（HTTP ${res.status}）`);
  return true;
}
