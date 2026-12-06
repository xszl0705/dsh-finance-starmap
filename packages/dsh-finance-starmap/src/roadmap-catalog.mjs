/**
 * 命题宇宙单一事实源加载、三元组校验与只读索引服务。
 *
 * 供宿主只读路由、状态存储与 finance_roadmap 工具共用：
 *  - 校验 catalog 的 version / sourceSha256 / catalogSha256；
 *  - 失配时抛带结构化差异的 CATALOG_VERSION_MISMATCH，拒绝提供目录数据；
 *  - 提供 NFKC 全角兼容检索、星系/路线阶段/闸门/实验反向索引与 DSH 文本摘要生成。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CATALOG_PATH = path.join(PACKAGE_ROOT, 'knowledge', 'roadmap-catalog.json');
export const DEFAULT_META_PATH = path.join(PACKAGE_ROOT, 'knowledge', 'catalog-meta.json');

export const STATUSES = Object.freeze(['unclaimed', 'developing', 'carded', 'feedback', 'rejected']);
export const STATUS_LABELS = Object.freeze({
  unclaimed: '未领取',
  developing: '展开中',
  carded: '已成卡',
  feedback: '已回灌',
  rejected: '已推翻',
});

export function makeError(code, message, details = {}, httpStatus = 400) {
  const err = new Error(message);
  err.code = code;
  err.details = details;
  err.httpStatus = httpStatus;
  return err;
}

export function normalizeId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFKC').trim().toUpperCase();
}

export function compareCatalogKeys(expected, actual, scope = 'package') {
  const differences = [];
  for (const field of ['version', 'sourceSha256', 'catalogSha256']) {
    const exp = expected?.[field] ?? null;
    const act = actual?.[field] ?? null;
    if (exp !== act) {
      differences.push({ field, expected: exp, actual: act });
    }
  }
  if (differences.length > 0) {
    return makeError(
      'CATALOG_VERSION_MISMATCH',
      `命题宇宙目录三元组不匹配（${scope}）：${differences.map((d) => d.field).join(', ')}`,
      { scope, differences },
      409,
    );
  }
  return null;
}

/** 展开闸门链接对应的原始/派生命题 ID 集合。 */
function expandGateLinks(links, propositionsByGalaxy, propositionIds) {
  const ids = new Set();
  for (const link of links || []) {
    if (link.type === 'proposition') {
      const id = normalizeId(link.id);
      if (propositionIds.has(id)) ids.add(id);
    } else if (link.type === 'galaxy') {
      const list = propositionsByGalaxy.get(normalizeId(link.id)) || [];
      for (const p of list) ids.add(p.id);
    } else if (link.type === 'range') {
      const list = propositionsByGalaxy.get(normalizeId(link.id)) || [];
      const count = Number(link.count) || 0;
      const slice = link.side === '后' ? list.slice(-count) : list.slice(0, count);
      for (const p of slice) ids.add(p.id);
    }
  }
  return ids;
}

/** 从磁盘读取并校验目录，构建冻结索引。 */
export function loadCatalogService(options = {}) {
  const catalogPath = options.catalogPath || DEFAULT_CATALOG_PATH;
  const metaPath = options.metaPath || DEFAULT_META_PATH;
  const expectedMeta = options.expectedMeta || JSON.parse(fs.readFileSync(metaPath, 'utf8'));

  let rawBuffer;
  let parsed;
  try {
    rawBuffer = fs.readFileSync(catalogPath);
    parsed = JSON.parse(rawBuffer.toString('utf8'));
  } catch (err) {
    throw makeError('ROADMAP_UNAVAILABLE', `目录读取或解析失败：${err.message}`, {
      component: 'catalog',
      retryable: false,
    }, 503);
  }

  const actualKey = Object.freeze({
    version: typeof parsed?.version === 'string' ? parsed.version : null,
    sourceSha256: typeof parsed?.sourceSha256 === 'string' ? parsed.sourceSha256 : null,
    catalogSha256: crypto.createHash('sha256').update(rawBuffer).digest('hex'),
  });

  const mismatch = compareCatalogKeys(expectedMeta, actualKey, 'package');
  if (mismatch) throw mismatch;

  if (!Array.isArray(parsed.galaxies) || !Array.isArray(parsed.propositions) || !Array.isArray(parsed.gates) || !Array.isArray(parsed.tracks) || !Array.isArray(parsed.experiments)) {
    throw makeError('ROADMAP_UNAVAILABLE', '目录结构不完整', { component: 'catalog', retryable: false }, 503);
  }

  const galaxies = parsed.galaxies.map((g) => Object.freeze({ ...g }));
  const galaxiesById = new Map(galaxies.map((g) => [g.id, g]));
  const tracks = parsed.tracks.map((t) => Object.freeze({ ...t }));
  const tracksById = new Map(tracks.map((t) => [t.id, t]));
  const gates = parsed.gates.map((g) => Object.freeze({ ...g }));
  const gatesById = new Map(gates.map((g) => [g.id, g]));
  const axes = (parsed.axes || []).map((a) => Object.freeze({ ...a }));
  const experiments = parsed.experiments.map((e) => Object.freeze({ ...e }));
  const experimentsById = new Map();
  const branchById = new Map();

  for (const exp of experiments) {
    experimentsById.set(exp.id, exp);
    for (const b of exp.branches || []) {
      branchById.set(b.id, { experiment: exp, branch: b });
    }
  }

  const propositions = parsed.propositions.map((p) => Object.freeze({ ...p }));
  const propositionsById = new Map(propositions.map((p) => [p.id, p]));
  const propositionIds = new Set(propositionsById.keys());
  const propositionsByGalaxy = new Map();
  for (const g of galaxies) propositionsByGalaxy.set(g.id, []);
  for (const p of propositions) {
    if (p.galaxy && propositionsByGalaxy.has(p.galaxy)) {
      propositionsByGalaxy.get(p.galaxy).push(p);
    }
  }

  // 反向关联：每个命题关联的实验 ID（含主实验与子实验）
  const experimentsByProp = new Map();
  for (const p of propositions) {
    const set = new Set(Array.isArray(p.experiments) ? p.experiments : []);
    experimentsByProp.set(p.id, set);
  }
  for (const exp of experiments) {
    if (experimentsByProp.has(exp.proposition)) {
      experimentsByProp.get(exp.proposition).add(exp.id);
    }
    for (const b of exp.branches || []) {
      if (experimentsByProp.has(b.proposition)) {
        experimentsByProp.get(b.proposition).add(exp.id);
        experimentsByProp.get(b.proposition).add(b.id);
      }
    }
  }
  const sortedExperimentsByProp = new Map(
    [...experimentsByProp.entries()].map(([pid, set]) => [pid, Object.freeze([...set].sort())]),
  );

  // 反向关联：每个命题关联的闸门 ID
  const gatesByProp = new Map(propositions.map((p) => [p.id, new Set()]));
  for (const gate of gates) {
    for (const branch of gate.branches || []) {
      const covered = expandGateLinks(branch.links, propositionsByGalaxy, propositionIds);
      for (const pid of covered) {
        const p = propositionsById.get(pid);
        if (!p) continue;
        // 派生命题仅采用闸门直接登记的命题链接
        if (p.kind === 'derived') {
          const direct = (branch.links || []).some((l) => l.type === 'proposition' && normalizeId(l.id) === pid);
          if (!direct) continue;
        }
        gatesByProp.get(pid)?.add(gate.id);
      }
    }
  }
  const sortedGatesByProp = new Map(
    [...gatesByProp.entries()].map(([pid, set]) => [pid, Object.freeze([...set].sort())]),
  );

  // 路线覆盖索引（目录明示 track + 各 stage links）
  const trackPropIds = new Map();
  const trackStagePropIds = new Map();
  for (const track of tracks) {
    const tSet = new Set();
    for (const p of propositions) {
      if (p.track === track.id) tSet.add(p.id);
    }
    (track.stages || []).forEach((stage, idx) => {
      const sSet = new Set();
      for (const rawLink of stage.links || []) {
        const lid = normalizeId(rawLink);
        if (propositionIds.has(lid)) {
          sSet.add(lid);
          tSet.add(lid);
        }
      }
      if (stage.galaxy && Number.isInteger(stage.start) && Number.isInteger(stage.end)) {
        const gList = propositionsByGalaxy.get(normalizeId(stage.galaxy)) || [];
        for (let i = Math.max(0, stage.start - 1); i < Math.min(gList.length, stage.end); i++) {
          sSet.add(gList[i].id);
          tSet.add(gList[i].id);
        }
      }
      trackStagePropIds.set(`${track.id}:${idx + 1}`, sSet);
    });
    trackPropIds.set(track.id, tSet);
  }

  // 搜索索引预构建（NFKC + lowercase）
  const searchIndex = new Map();
  for (const p of propositions) {
    const g = p.galaxy ? galaxiesById.get(p.galaxy) : null;
    const expIds = sortedExperimentsByProp.get(p.id) || [];
    const headline = [p.id, p.title || '', p.galaxy || '', g?.name || '', p.card || '', p.track || '']
      .join(' ')
      .normalize('NFKC')
      .toLowerCase();
    const content = [
      p.judgment || '',
      p.impact || '',
      p.experiment || '',
      ...(p.related || []),
      ...expIds,
    ]
      .join(' ')
      .normalize('NFKC')
      .toLowerCase();
    searchIndex.set(p.id, { idLower: p.id.toLowerCase(), headline, content });
  }

  const originalCount = propositions.filter((p) => p.kind === 'original').length;
  const counts = Object.freeze({
    galaxies: galaxies.length,
    propositions: propositions.length,
    original: originalCount,
    derived: propositions.length - originalCount,
    gates: gates.length,
    tracks: tracks.length,
    experiments: experiments.length,
    axes: axes.length,
  });

  function effectiveState(proposition, overlayMap) {
    const rec = overlayMap?.[proposition.id];
    if (rec?.state) return rec.state;
    return {
      status: proposition.status,
      ref: null,
      lastChange: null,
    };
  }

  function toSummary(proposition, overlayMap) {
    const st = effectiveState(proposition, overlayMap);
    return {
      id: proposition.id,
      kind: proposition.kind,
      status: st.status,
      label: proposition.title || String(proposition.judgment || '').slice(0, 66),
      galaxy: proposition.galaxy ?? null,
      track: proposition.track ?? null,
      card: proposition.card ?? null,
      related: proposition.related || [],
      experimentCount: (sortedExperimentsByProp.get(proposition.id) || []).length,
    };
  }

  function statusCounts(overlayMap) {
    const out = { unclaimed: 0, developing: 0, carded: 0, feedback: 0, rejected: 0 };
    for (const p of propositions) {
      const s = effectiveState(p, overlayMap).status;
      if (Object.hasOwn(out, s)) out[s] += 1;
    }
    return out;
  }

  function queryPropositions(params = {}, overlayMap = {}) {
    const qRaw = params.q === undefined || params.q === null ? '' : String(params.q);
    if (qRaw.length > 64) {
      throw makeError('INVALID_ARGUMENT', '搜索词长度不能超过 64 字符', { field: 'q', reason: 'max_length_64' }, 400);
    }
    const qNorm = qRaw.normalize('NFKC').trim().toLowerCase();
    const terms = qNorm ? qNorm.split(/\s+/u).filter(Boolean) : [];

    const kind = params.kind ? String(params.kind).trim().toLowerCase() : '';
    if (kind && kind !== 'original' && kind !== 'derived') {
      throw makeError('INVALID_ARGUMENT', 'kind 仅支持 original 或 derived', { field: 'kind', reason: 'invalid_enum' }, 400);
    }

    const galaxy = params.galaxy ? normalizeId(String(params.galaxy)) : '';
    if (galaxy && !galaxiesById.has(galaxy)) {
      throw makeError('UNKNOWN_ID', `未知星系编号：${galaxy}`, { kind: 'galaxy', id: galaxy }, 404);
    }

    const status = params.status ? String(params.status).trim().toLowerCase() : '';
    if (status && !STATUSES.includes(status)) {
      throw makeError('INVALID_ARGUMENT', `非法状态筛选：${status}`, { field: 'status', reason: 'invalid_enum' }, 400);
    }

    const track = params.track ? normalizeId(String(params.track)) : '';
    if (track && !tracksById.has(track)) {
      throw makeError('UNKNOWN_ID', `未知路线编号：${track}`, { kind: 'track', id: track }, 404);
    }

    let stageSet = null;
    if (params.stage !== undefined && params.stage !== null && String(params.stage).trim() !== '') {
      if (!track) {
        throw makeError('INVALID_ARGUMENT', '使用 stage 时必须同时提供 track', { field: 'stage', reason: 'requires_track' }, 400);
      }
      const stageNum = Number(params.stage);
      const tObj = tracksById.get(track);
      if (!Number.isInteger(stageNum) || stageNum < 1 || stageNum > (tObj.stages?.length || 0)) {
        throw makeError('INVALID_ARGUMENT', `路线 ${track} 的 stage 索引越界`, { field: 'stage', reason: 'out_of_range' }, 400);
      }
      stageSet = trackStagePropIds.get(`${track}:${stageNum}`) || new Set();
    }

    const page = params.page === undefined || params.page === '' ? 1 : Number(params.page);
    const maxPageSize = propositions.length;
    const pageSize = params.pageSize === undefined || params.pageSize === '' ? 30 : Number(params.pageSize);
    if (!Number.isInteger(page) || page < 1) {
      throw makeError('INVALID_ARGUMENT', 'page 必须是 >= 1 的整数', { field: 'page', reason: 'invalid_integer' }, 400);
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
      throw makeError('INVALID_ARGUMENT', `pageSize 必须是 1 至 ${maxPageSize} 的整数`, { field: 'pageSize', reason: 'out_of_range' }, 400);
    }

    const trackSet = track ? trackPropIds.get(track) : null;
    const scored = [];
    for (const p of propositions) {
      if (kind && p.kind !== kind) continue;
      if (galaxy && p.galaxy !== galaxy) continue;
      const st = effectiveState(p, overlayMap);
      if (status && st.status !== status) continue;
      if (trackSet && !trackSet.has(p.id)) continue;
      if (stageSet && !stageSet.has(p.id)) continue;

      let rank = 0;
      if (terms.length > 0) {
        const idx = searchIndex.get(p.id);
        if (idx.idLower === qNorm) rank += 100;
        let allHit = true;
        for (const term of terms) {
          if (idx.headline.includes(term)) rank += 6;
          else if (idx.content.includes(term)) rank += 1;
          else {
            allHit = false;
            break;
          }
        }
        if (!allHit) continue;
      }
      scored.push({ p, rank });
    }

    scored.sort((a, b) => b.rank - a.rank || a.p.id.localeCompare(b.p.id));
    const total = scored.length;
    const offset = (page - 1) * pageSize;
    const slice = scored.slice(offset, offset + pageSize).map(({ p }) => toSummary(p, overlayMap));
    return { items: slice, total, page, pageSize };
  }

  function getPropositionDetail(rawId, overlayMap = {}, queueSet = new Set()) {
    const id = normalizeId(rawId);
    const p = propositionsById.get(id);
    if (!p) {
      throw makeError('UNKNOWN_ID', `命题编号未登记：${rawId}`, { kind: 'proposition', id: id || String(rawId) }, 404);
    }
    return {
      proposition: p,
      state: effectiveState(p, overlayMap),
      experimentIds: [...(sortedExperimentsByProp.get(p.id) || [])],
      gateIds: [...(sortedGatesByProp.get(p.id) || [])],
      inQueue: queueSet.has(p.id),
    };
  }

  function getGateDetail(rawId) {
    const id = normalizeId(rawId);
    const gate = gatesById.get(id);
    if (!gate) {
      throw makeError('UNKNOWN_ID', `闸门编号未登记：${rawId}`, { kind: 'gate', id: id || String(rawId) }, 404);
    }
    return { gate };
  }

  function getExperimentDetail(rawId) {
    const id = normalizeId(rawId);
    const exp = experimentsById.get(id);
    if (exp) return { experiment: exp, branch: null };
    const hit = branchById.get(id);
    if (hit) return { experiment: hit.experiment, branch: hit.branch };
    throw makeError('UNKNOWN_ID', `实验编号未登记：${rawId}`, { kind: 'experiment', id: id || String(rawId) }, 404);
  }

  function buildSummary(rawIds, overlayMap = {}, revision = 0) {
    if (!Array.isArray(rawIds) || rawIds.length < 1 || rawIds.length > propositions.length) {
      throw makeError('INVALID_ARGUMENT', `id 参数需要 1 至 ${propositions.length} 个有效命题编号`, {
        field: 'id',
        reason: 'invalid_count',
      }, 400);
    }
    const seen = new Set();
    const ordered = [];
    for (const raw of rawIds) {
      const id = normalizeId(String(raw));
      if (!id || !propositionsById.has(id)) {
        throw makeError('UNKNOWN_ID', `命题编号未登记：${raw}`, { kind: 'proposition', id: id || String(raw) }, 404);
      }
      if (seen.has(id)) {
        throw makeError('INVALID_ARGUMENT', `重复的命题编号：${id}`, { field: 'id', reason: 'duplicate_id' }, 400);
      }
      seen.add(id);
      ordered.push(propositionsById.get(id));
    }

    const lines = [
      '【金融星图模式 · 命题宇宙研究摘要】',
      `目录版本：v${actualKey.version} | sourceSha256: ${actualKey.sourceSha256} | catalogSha256: ${actualKey.catalogSha256} | revision: ${revision}`,
      `条目数：${ordered.length}`,
      '',
    ];
    for (const p of ordered) {
      const st = effectiveState(p, overlayMap);
      const exps = sortedExperimentsByProp.get(p.id) || [];
      const gs = sortedGatesByProp.get(p.id) || [];
      const gName = p.galaxy ? `${p.galaxy} ${galaxiesById.get(p.galaxy)?.name || ''}`.trim() : '派生宇宙';
      lines.push(`## ${p.id}${p.title ? ` · ${p.title}` : ''}`);
      lines.push(`- 类型：${p.kind === 'original' ? '原始命题' : '派生命题'} | 星系：${gName} | 有效状态：${STATUS_LABELS[st.status] || st.status}${st.ref ? `（${st.ref.kind}: ${st.ref.label}）` : p.card ? `（卡片 ${p.card}）` : ''}`);
      lines.push(`- 待检验判断：${p.judgment}`);
      if (p.impact) lines.push(`- 若成立影响：${p.impact}`);
      if (p.experiment) lines.push(`- 最小实验：${p.experiment}`);
      if (p.sourceLine) lines.push(`- 原文定位：路线文档第 ${p.sourceLine} 行`);
      if (gs.length) lines.push(`- 关联闸门：${gs.join('、')}`);
      if (exps.length) {
        const scopes = exps
          .map((eid) => experimentsById.get(eid)?.scope)
          .filter(Boolean)
          .slice(0, 2);
        lines.push(`- 关联实验：${exps.join('、')}${scopes.length ? `（范围：${scopes.join('；')}）` : ''}`);
      }
      lines.push('');
    }
    lines.push('请基于以上命题继续推进研究：明确可证伪条件、样本时点边界、可复验结果证据，并在结尾给出下一跳命题编号。');
    return {
      propositionIds: ordered.map((p) => p.id),
      format: 'text/plain',
      text: lines.join('\n'),
    };
  }

  return Object.freeze({
    catalogKey: actualKey,
    counts,
    galaxies,
    galaxiesById,
    tracks,
    tracksById,
    gates,
    gatesById,
    axes,
    propositions,
    propositionsById,
    propositionsByGalaxy,
    experiments,
    experimentsById,
    branchById,
    sortedExperimentsByProp,
    sortedGatesByProp,
    effectiveState,
    toSummary,
    statusCounts,
    queryPropositions,
    getPropositionDetail,
    getGateDetail,
    getExperimentDetail,
    buildSummary,
  });
}

let cachedDefault = null;
let cachedDefaultMtime = null;

export function getDefaultCatalogService() {
  const stat = fs.statSync(DEFAULT_CATALOG_PATH);
  if (!cachedDefault || cachedDefaultMtime !== stat.mtimeMs) {
    cachedDefault = loadCatalogService();
    cachedDefaultMtime = stat.mtimeMs;
  }
  return cachedDefault;
}

export function resetDefaultCatalogCache() {
  cachedDefault = null;
  cachedDefaultMtime = null;
}
