/**
 * 金融星图 v2.0 运行时协作引擎（纯 Node ESM，零外部依赖，确定性计算）。
 *
 * 四级本体模型：
 *   星点（Star · 思考方面）
 *     → 8 类有向相关性边（Links · 直接协作与对撞）
 *     → 三层星座（Tier 1 观测 / Tier 2 推演 / Tier 3 裁决）
 *     → 主星系（Primary · 常亮核心主干） / 分星系（Sub-Galaxy · 按需挂载 + 演化桥接）
 *     → 完整星图（Starmap）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_ANALYSIS_STARMAP_PATH = path.join(PACKAGE_ROOT, 'knowledge', 'analysis-starmap.json');

export const STARMAP_SCHEMA = 'starmap/v2';
export const TRACE_SCHEMA = 'starmap-trace/v2';

export const LINK_TYPES = Object.freeze([
  'depends_on',
  'supports',
  'propagates',
  'calibrates',
  'constrains',
  'contradicts',
  'falsifies',
  'synthesizes',
]);

export const LINK_TYPE_LABELS = Object.freeze({
  depends_on: '前置依赖',
  supports: '证据支撑',
  propagates: '冲击传导',
  calibrates: '参数校准',
  constrains: '边界约束',
  contradicts: '冲突对撞',
  falsifies: '证伪否决',
  synthesizes: '高阶合成',
});

export const GALAXY_KINDS = Object.freeze(['primary', 'sub_domain', 'sub_evolution']);

export const EPISTEMIC_STATUSES = Object.freeze([
  'verified',
  'provisional',
  'contested',
  'indeterminable',
  'skipped',
  'blocked',
]);

const VALID_TIERS = new Set([1, 2, 3]);
const VALID_TRIGGERS = new Set(['always', 'on_anomaly', 'on_conflict', 'on_missing_data', 'on_signal']);

const ROUTE_SUB_HINTS = Object.freeze({
  equity: ['SG4'],
  earnings: ['SG4', 'SG6'],
  valuation: [],
  macro: [],
  quant: ['SG1'],
  portfolio: ['SG3'],
  review: ['SG5'],
});

const LINK_TYPE_SET = new Set(LINK_TYPES);
const GALAXY_KIND_SET = new Set(GALAXY_KINDS);
const EPISTEMIC_SET = new Set(EPISTEMIC_STATUSES);

let cachedDefault = null;

function makeError(code, message, details = {}) {
  const err = new Error(message);
  err.code = code;
  err.details = details;
  return err;
}

function normalizeId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFKC').trim().toUpperCase();
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function detectDependsOnCycles(stars, links) {
  const adj = new Map();
  for (const s of stars) adj.set(s.id, []);
  for (const l of links) {
    if (l.type === 'depends_on' && adj.has(l.from) && adj.has(l.to)) {
      adj.get(l.from).push(l.to);
    }
  }
  const color = new Map(); // 0=unvisited, 1=visiting, 2=done
  const cycles = [];

  function dfs(node, stack) {
    color.set(node, 1);
    stack.push(node);
    for (const next of adj.get(node) || []) {
      const c = color.get(next) || 0;
      if (c === 1) {
        const idx = stack.indexOf(next);
        cycles.push([...stack.slice(idx), next]);
      } else if (c === 0) {
        dfs(next, stack);
      }
    }
    stack.pop();
    color.set(node, 2);
  }

  for (const s of stars) {
    if (!color.get(s.id)) dfs(s.id, []);
  }
  return cycles;
}

/** 校验星图四级拓扑结构完整性、边合法性与 depends_on DAG 无环约束。 */
export function validateStarmapGraph(graph) {
  const errors = [];
  const warnings = [];

  if (!graph || typeof graph !== 'object') {
    return { valid: false, errors: ['星图对象为空或非 JSON 对象'], warnings, stats: null };
  }
  if (graph.schema !== STARMAP_SCHEMA) {
    errors.push(`schema 不匹配：预期 ${STARMAP_SCHEMA}，实测 ${String(graph.schema)}`);
  }

  const galaxies = Array.isArray(graph.galaxies) ? graph.galaxies : [];
  const constellations = Array.isArray(graph.constellations) ? graph.constellations : [];
  const stars = Array.isArray(graph.stars) ? graph.stars : [];
  const links = Array.isArray(graph.links) ? graph.links : [];

  const galaxyMap = new Map();
  for (const g of galaxies) {
    if (!g?.id) { errors.push('存在缺少 id 的星系'); continue; }
    if (galaxyMap.has(g.id)) errors.push(`重复星系 ID: ${g.id}`);
    if (!GALAXY_KIND_SET.has(g.kind)) errors.push(`星系 ${g.id} 的 kind 非法: ${String(g.kind)}`);
    galaxyMap.set(g.id, g);
  }

  const primaryGalaxies = galaxies.filter((g) => g.kind === 'primary');
  if (primaryGalaxies.length === 0) {
    errors.push('星图必须至少包含 1 个主星系（kind="primary"）');
  }

  const constMap = new Map();
  const primaryTiers = new Set();
  for (const c of constellations) {
    if (!c?.id) { errors.push('存在缺少 id 的星座'); continue; }
    if (constMap.has(c.id)) errors.push(`重复星座 ID: ${c.id}`);
    const g = galaxyMap.get(c.galaxyId);
    if (!g) {
      errors.push(`星座 ${c.id} 引用了不存在的星系: ${String(c.galaxyId)}`);
    } else if (g.kind === 'primary' && VALID_TIERS.has(c.tier)) {
      primaryTiers.add(c.tier);
    }
    if (!VALID_TIERS.has(c.tier)) errors.push(`星座 ${c.id} 的 tier 必须为 1/2/3，实测 ${String(c.tier)}`);
    constMap.set(c.id, c);
  }

  for (const requiredTier of [1, 2, 3]) {
    if (!primaryTiers.has(requiredTier)) {
      errors.push(`主星系整体缺少 Tier ${requiredTier} 星座覆盖`);
    }
  }

  const starMap = new Map();
  for (const s of stars) {
    if (!s?.id) { errors.push('存在缺少 id 的星点'); continue; }
    if (starMap.has(s.id)) errors.push(`重复星点 ID: ${s.id}`);
    const c = constMap.get(s.constellationId);
    if (!c) errors.push(`星点 ${s.id} 引用了不存在的星座: ${String(s.constellationId)}`);
    if (!galaxyMap.has(s.galaxyId)) errors.push(`星点 ${s.id} 引用了不存在的星系: ${String(s.galaxyId)}`);
    if (c && c.galaxyId !== s.galaxyId) {
      errors.push(`星点 ${s.id} 的 galaxyId(${s.galaxyId}) 与所属星座 ${c.id}(${c.galaxyId}) 不一致`);
    }
    if (!s.aspect || typeof s.aspect !== 'string') {
      errors.push(`星点 ${s.id} 缺少思考方面问句 aspect`);
    }
    starMap.set(s.id, s);
  }

  // 反向校验 constellation.starIds 与 galaxy.constellationIds
  for (const g of galaxies) {
    for (const cid of g.constellationIds || []) {
      if (!constMap.has(cid)) errors.push(`星系 ${g.id} 引用了不存在的星座: ${cid}`);
    }
  }
  for (const c of constellations) {
    for (const sid of c.starIds || []) {
      if (!starMap.has(sid)) errors.push(`星座 ${c.id} 引用了不存在的星点: ${sid}`);
    }
  }

  const linkMap = new Map();
  const degree = new Map();
  for (const s of stars) degree.set(s.id, 0);

  for (const l of links) {
    if (!l?.id) { errors.push('存在缺少 id 的相关性边'); continue; }
    if (linkMap.has(l.id)) errors.push(`重复相关性边 ID: ${l.id}`);
    if (!starMap.has(l.from)) errors.push(`边 ${l.id} 起点不存在: ${String(l.from)}`);
    if (!starMap.has(l.to)) errors.push(`边 ${l.id} 终点不存在: ${String(l.to)}`);
    if (l.from && l.from === l.to) errors.push(`边 ${l.id} 存在自环: ${l.from}`);
    if (!LINK_TYPE_SET.has(l.type)) errors.push(`边 ${l.id} 类型非法: ${String(l.type)}`);
    if (typeof l.weight !== 'number' || l.weight <= 0 || l.weight > 1) {
      errors.push(`边 ${l.id} 权重必须落在 (0, 1]：${String(l.weight)}`);
    }
    if (l.trigger && !VALID_TRIGGERS.has(l.trigger)) {
      errors.push(`边 ${l.id} 的 trigger 非法: ${String(l.trigger)}`);
    }
    if (degree.has(l.from)) degree.set(l.from, degree.get(l.from) + 1);
    if (degree.has(l.to)) degree.set(l.to, degree.get(l.to) + 1);
    linkMap.set(l.id, l);
  }

  for (const [sid, deg] of degree.entries()) {
    if (deg === 0) warnings.push(`孤立星点（零相关性连边）：${sid}`);
  }

  const cycles = detectDependsOnCycles(stars, links);
  for (const cycle of cycles) {
    errors.push(`depends_on 存在循环依赖：${cycle.join(' -> ')}`);
  }

  const linkTypeCounts = {};
  for (const t of LINK_TYPES) linkTypeCounts[t] = 0;
  for (const l of links) {
    if (LINK_TYPE_SET.has(l.type)) linkTypeCounts[l.type] += 1;
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      galaxies: galaxies.length,
      primaryGalaxies: primaryGalaxies.length,
      subDomainGalaxies: galaxies.filter((g) => g.kind === 'sub_domain').length,
      subEvolutionGalaxies: galaxies.filter((g) => g.kind === 'sub_evolution').length,
      constellations: constellations.length,
      stars: stars.length,
      links: links.length,
      linkTypeCounts,
    },
  };
}

/** 从磁盘加载并校验分析星图（默认路径启用只读缓存）。 */
export function loadAnalysisStarmap(options = {}) {
  const filePath = options.starmapPath || DEFAULT_ANALYSIS_STARMAP_PATH;
  const useCache = !options.noCache && filePath === DEFAULT_ANALYSIS_STARMAP_PATH;
  if (useCache && cachedDefault) return cachedDefault;

  let rawBuffer;
  let parsed;
  try {
    rawBuffer = fs.readFileSync(filePath);
    parsed = JSON.parse(rawBuffer.toString('utf8'));
  } catch (err) {
    throw makeError('STARMAP_LOAD_FAILED', `无法读取金融分析星图：${err.message}`, { reason: err.code || 'read_error' });
  }

  const validation = validateStarmapGraph(parsed);
  if (!validation.valid) {
    throw makeError('STARMAP_INVALID', `金融分析星图校验失败（${validation.errors.length} 项错误）`, {
      errors: validation.errors,
      warnings: validation.warnings,
    });
  }

  const bundle = Object.freeze({
    starmap: parsed,
    meta: Object.freeze({
      schema: parsed.schema,
      version: parsed.version,
      domain: parsed.domain,
      sha256: sha256Hex(rawBuffer),
      counts: validation.stats,
    }),
    warnings: Object.freeze([...validation.warnings]),
  });

  if (useCache) cachedDefault = bundle;
  return bundle;
}

function resolveGraph(options = {}) {
  if (options.starmap && typeof options.starmap === 'object') {
    const check = validateStarmapGraph(options.starmap);
    if (!check.valid) {
      throw makeError('STARMAP_INVALID', `传入星图对象不合法：${check.errors[0]}`, { errors: check.errors });
    }
    return {
      starmap: options.starmap,
      meta: {
        schema: options.starmap.schema,
        version: options.starmap.version || '2.0.0',
        domain: options.starmap.domain || 'finance',
        sha256: sha256Hex(JSON.stringify(options.starmap)),
        counts: check.stats,
      },
    };
  }
  return loadAnalysisStarmap(options);
}

/** 输出面向工具与前端面板的干净拓扑摘要（绝不暴露本机绝对路径）。 */
export function summarizeStarmapTopology(options = {}) {
  const { starmap, meta } = resolveGraph(options);
  const primaryGalaxies = starmap.galaxies.filter((g) => g.kind === 'primary');
  const subGalaxies = starmap.galaxies.filter((g) => g.kind === 'sub_domain');
  const evolutionGalaxies = starmap.galaxies.filter((g) => g.kind === 'sub_evolution');

  return {
    meta,
    name: starmap.name,
    description: starmap.description,
    toolTiers: starmap.toolTiers || null,
    primaryGalaxies,
    subGalaxies,
    evolutionGalaxies,
    evolutionBridge: starmap.evolutionBridge || null,
    constellations: starmap.constellations,
    stars: starmap.stars,
    links: starmap.links,
    linkTypeLabels: LINK_TYPE_LABELS,
    stats: meta.counts,
  };
}

/** 对一组星点在给定 tier 内按 depends_on 边做确定性拓扑排序。 */
function topoSortTier(starIds, starsById, links) {
  const set = new Set(starIds);
  const indeg = new Map();
  const nextMap = new Map();
  for (const id of starIds) {
    indeg.set(id, 0);
    nextMap.set(id, []);
  }
  for (const l of links) {
    if (l.type === 'depends_on' && set.has(l.from) && set.has(l.to)) {
      nextMap.get(l.from).push(l.to);
      indeg.set(l.to, (indeg.get(l.to) || 0) + 1);
    }
  }
  const queue = [...starIds].filter((id) => indeg.get(id) === 0);
  const ordered = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    ordered.push(cur);
    for (const nxt of nextMap.get(cur) || []) {
      indeg.set(nxt, indeg.get(nxt) - 1);
      if (indeg.get(nxt) === 0) queue.push(nxt);
    }
  }
  // 兜底保留未入队的节点，保持确定性
  for (const id of starIds) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  return ordered.map((id) => ({
    id,
    name: starsById.get(id)?.name || id,
    galaxyId: starsById.get(id)?.galaxyId || null,
    constellationId: starsById.get(id)?.constellationId || null,
  }));
}

/**
 * 按任务意图、路由、标的与信号动态点亮星图：
 *  1. 总是点亮 5 大主星系核心骨架（MG1–MG5）；
 *  2. 按 route / intent 关键词 / signals 自动激活匹配的 6 大专业分星系（SG1–SG6）；
 *  3. 沿相关性边（depends_on / 匹配 signalKey / always）有限跳数（maxHops=3）追亮关联星点；
 *  4. 按 Tier 1 → Tier 2 → Tier 3 输出确定性执行计划。
 */
export function activateStarmap({
  intent = '',
  route = null,
  symbol = null,
  signals = [],
  depth = 'standard',
  maxHops = 3,
  starmap: explicitStarmap,
} = {}) {
  const { starmap, meta } = resolveGraph({ starmap: explicitStarmap });
  const galaxiesById = new Map(starmap.galaxies.map((g) => [g.id, g]));
  const constsById = new Map(starmap.constellations.map((c) => [c.id, c]));
  const starsById = new Map(starmap.stars.map((s) => [s.id, s]));

  const cleanIntent = typeof intent === 'string' ? intent.normalize('NFKC').toLowerCase() : '';
  const cleanRoute = typeof route === 'string' && route.trim() ? route.trim().toLowerCase() : null;
  const signalSet = new Set((Array.isArray(signals) ? signals : []).map((s) => String(s).trim()).filter(Boolean));

  const activatedGalaxySet = new Set();
  const activationReasons = {};

  // 1. 常亮全部主星系
  for (const g of starmap.galaxies) {
    if (g.kind === 'primary') {
      activatedGalaxySet.add(g.id);
      activationReasons[g.id] = ['主星系常亮骨架'];
    }
  }

  // 2. 按 route / intent / signals 激活专业分星系
  const routeSuggested = cleanRoute && ROUTE_SUB_HINTS[cleanRoute] ? ROUTE_SUB_HINTS[cleanRoute] : [];
  for (const gid of routeSuggested) {
    if (galaxiesById.has(gid)) {
      activatedGalaxySet.add(gid);
      (activationReasons[gid] ||= []).push(`路由 ${cleanRoute} 预设挂载`);
    }
  }

  for (const g of starmap.galaxies) {
    if (g.kind !== 'sub_domain') continue;
    const act = g.activation || {};
    const matchedReasons = activationReasons[g.id] ? [...activationReasons[g.id]] : [];

    if (cleanRoute && Array.isArray(act.routes) && act.routes.includes(cleanRoute)) {
      if (!matchedReasons.some((r) => r.includes(cleanRoute))) {
        matchedReasons.push(`匹配路由 ${cleanRoute}`);
      }
    }
    if (cleanIntent && Array.isArray(act.triggers)) {
      const hitKw = act.triggers.filter((kw) => cleanIntent.includes(String(kw).toLowerCase()));
      if (hitKw.length > 0) {
        matchedReasons.push(`命中关键词：${hitKw.slice(0, 3).join(' / ')}`);
      }
    }
    if (Array.isArray(act.signals)) {
      const hitSig = act.signals.filter((sig) => signalSet.has(sig));
      if (hitSig.length > 0) {
        matchedReasons.push(`命中动态信号：${hitSig.join(' / ')}`);
      }
    }
    if (depth === 'deep' && matchedReasons.length === 0 && g.id === 'SG6') {
      matchedReasons.push('深度对抗模式自动开启反事实边界');
    }

    if (matchedReasons.length > 0) {
      activatedGalaxySet.add(g.id);
      activationReasons[g.id] = matchedReasons;
    }
  }

  // 3. 初始活跃星点集合
  const activeStarSet = new Set();
  for (const s of starmap.stars) {
    const g = galaxiesById.get(s.galaxyId);
    if (!g || !activatedGalaxySet.has(g.id)) continue;
    if (g.kind === 'primary') {
      if (s.activationPolicy === 'always' || depth === 'deep') {
        activeStarSet.add(s.id);
      } else if (symbol && s.id === 'STAR-MG3-QUOTE') {
        activeStarSet.add(s.id);
      } else if (cleanRoute === 'macro' && s.id === 'STAR-MG4-POLICY-NEWS') {
        activeStarSet.add(s.id);
      } else if (cleanIntent && (cleanIntent.includes('政策') || cleanIntent.includes('央行') || cleanIntent.includes('宏观')) && s.id === 'STAR-MG4-POLICY-NEWS') {
        activeStarSet.add(s.id);
      } else if (cleanIntent && (cleanIntent.includes('核验') || cleanIntent.includes('传闻') || cleanIntent.includes('网页')) && s.id === 'STAR-MG1-LIVE-VERIFY') {
        activeStarSet.add(s.id);
      }
    } else if (g.kind === 'sub_domain') {
      activeStarSet.add(s.id);
    }
  }

  // 4. 沿相关性边有限跳数追亮（signalKey 命中 + depends_on 前置补全）
  const hopsLimit = Math.max(1, Math.min(6, Number(maxHops) || 3));
  for (let hop = 0; hop < hopsLimit; hop += 1) {
    let added = false;
    for (const l of starmap.links) {
      // 前置依赖：终点已亮则起点必亮
      if (l.type === 'depends_on' && activeStarSet.has(l.to) && !activeStarSet.has(l.from)) {
        activeStarSet.add(l.from);
        const fg = starsById.get(l.from)?.galaxyId;
        if (fg && !activatedGalaxySet.has(fg)) {
          activatedGalaxySet.add(fg);
          (activationReasons[fg] ||= []).push(`由前置依赖 ${l.id} 补全`);
        }
        added = true;
      }
      // 信号传导/校准/对撞追亮：起点已亮且命中信号则追亮终点
      if (activeStarSet.has(l.from) && l.signalKey && signalSet.has(l.signalKey) && !activeStarSet.has(l.to)) {
        activeStarSet.add(l.to);
        const tg = starsById.get(l.to)?.galaxyId;
        if (tg && !activatedGalaxySet.has(tg)) {
          activatedGalaxySet.add(tg);
          (activationReasons[tg] ||= []).push(`由边 ${l.id}(${l.type}) 信号 ${l.signalKey} 追亮`);
        }
        added = true;
      }
    }
    if (!added) break;
  }

  const activeConstSet = new Set();
  for (const sid of activeStarSet) {
    const cid = starsById.get(sid)?.constellationId;
    if (cid) activeConstSet.add(cid);
  }

  const activeLinks = starmap.links.filter((l) => activeStarSet.has(l.from) && activeStarSet.has(l.to));

  const byTier = { 1: [], 2: [], 3: [] };
  for (const sid of activeStarSet) {
    const star = starsById.get(sid);
    const tier = constsById.get(star.constellationId)?.tier || 2;
    byTier[tier].push(sid);
  }

  const executionOrderByTier = {
    1: topoSortTier(byTier[1], starsById, activeLinks),
    2: topoSortTier(byTier[2], starsById, activeLinks),
    3: topoSortTier(byTier[3], starsById, activeLinks),
  };

  const activatedGalaxies = starmap.galaxies
    .filter((g) => activatedGalaxySet.has(g.id))
    .map((g) => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      reasons: activationReasons[g.id] || [],
    }));

  const skippedSubGalaxies = starmap.galaxies
    .filter((g) => g.kind === 'sub_domain' && !activatedGalaxySet.has(g.id))
    .map((g) => ({ id: g.id, name: g.name, role: g.role }));

  const activatedConstellations = starmap.constellations
    .filter((c) => activeConstSet.has(c.id))
    .map((c) => ({
      id: c.id,
      galaxyId: c.galaxyId,
      name: c.name,
      tier: c.tier,
      tierRole: c.tierRole,
      activeStarIds: (c.starIds || []).filter((sid) => activeStarSet.has(sid)),
    }));

  const activeStars = starmap.stars
    .filter((s) => activeStarSet.has(s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      galaxyId: s.galaxyId,
      constellationId: s.constellationId,
      tier: constsById.get(s.constellationId)?.tier || 2,
      aspect: s.aspect,
      bindings: s.bindings,
    }));

  return {
    meta,
    seed: { intent: intent || '', route: cleanRoute, symbol: symbol || null, signals: [...signalSet], depth },
    activatedGalaxies,
    skippedSubGalaxies,
    activatedConstellations,
    activeStars,
    activeLinks,
    executionOrderByTier,
    activationReasons,
  };
}

/**
 * 执行相关性边协作评估：
 *  - 主星系活跃星点缺输入时不静默跳过，正式标为 `indeterminable` 并进入不可判定清单；
 *  - 沿 constrains / contradicts / falsifies / propagates / calibrates / synthesizes 计算级联效果；
 *  - 产生结构化冲突账本、证伪记录与命题宇宙回灌候选项。
 */
export function evaluateStarmapCollaboration({
  activation = null,
  starResults = {},
  signals = [],
  asOf = null,
  depth = 'standard',
  maxHops = 3,
  runId = null,
  starmap: explicitStarmap,
} = {}) {
  const { starmap, meta } = resolveGraph({ starmap: explicitStarmap });
  const act = activation || activateStarmap({ signals, depth, maxHops, starmap });
  const galaxiesById = new Map(starmap.galaxies.map((g) => [g.id, g]));
  const starsById = new Map(starmap.stars.map((s) => [s.id, s]));
  const signalSet = new Set([
    ...(act.seed?.signals || []),
    ...(Array.isArray(signals) ? signals : []),
  ].map((s) => String(s).trim()).filter(Boolean));

  const activeStarIds = new Set((act.activeStars || []).map((s) => s.id));
  const starStates = {};
  const indeterminables = [];
  const conflicts = [];
  const falsifications = [];
  const triggeredLinks = [];

  // 1. 归一化每个活跃星点的初始认知状态
  for (const sid of activeStarIds) {
    const star = starsById.get(sid);
    const g = galaxiesById.get(star.galaxyId);
    const input = starResults && typeof starResults === 'object' ? starResults[sid] : undefined;

    if (!input) {
      if (g?.kind === 'primary') {
        starStates[sid] = {
          starId: sid,
          name: star.name,
          galaxyId: star.galaxyId,
          status: 'indeterminable',
          summary: `缺少支撑「${star.name}」的核验输入，按星图纪律显式留白并标为不可判定`,
          evidenceIds: [],
          anomaly: false,
          missingInputs: true,
        };
        indeterminables.push({
          starId: sid,
          name: star.name,
          galaxyId: star.galaxyId,
          reason: '主星系思考维度缺少有效输入，禁止静默省略或瞎猜',
          neededTools: [...(star.bindings?.tools || []), ...(star.bindings?.enhancedTools || [])],
        });
      } else {
        starStates[sid] = {
          starId: sid,
          name: star.name,
          galaxyId: star.galaxyId,
          status: 'skipped',
          summary: '分星系维度暂无专项输入，已记录为未覆盖视角',
          evidenceIds: [],
          anomaly: false,
          missingInputs: true,
        };
      }
      continue;
    }

    const rawStatus = EPISTEMIC_SET.has(input.status) ? input.status : 'verified';
    starStates[sid] = {
      starId: sid,
      name: star.name,
      galaxyId: star.galaxyId,
      status: rawStatus,
      summary: String(input.summary || `${star.name} 已完成思考核验`),
      evidenceIds: Array.isArray(input.evidenceIds) ? [...input.evidenceIds] : [],
      anomaly: Boolean(input.anomaly),
      direction: input.direction || null, // 'bull' | 'bear' | 'neutral' | null
      missingInputs: Boolean(input.missingInputs),
      notes: Array.isArray(input.notes) ? [...input.notes] : [],
    };
    if (rawStatus === 'indeterminable') {
      indeterminables.push({
        starId: sid,
        name: star.name,
        galaxyId: star.galaxyId,
        reason: starStates[sid].summary,
        neededTools: [...(star.bindings?.tools || []), ...(star.bindings?.enhancedTools || [])],
      });
    }
  }

  // 2. 沿相关性边按有限跳数传播协作与对撞
  const hopsLimit = Math.max(1, Math.min(6, Number(maxHops) || 3));
  const firedLinkKeys = new Set();

  for (let hop = 0; hop < hopsLimit; hop += 1) {
    let changed = false;

    for (const link of starmap.links) {
      const fromState = starStates[link.from];
      if (!fromState) continue;

      const signalMatched = Boolean(link.signalKey && signalSet.has(link.signalKey));
      let toState = starStates[link.to];

      // 允许 propagates / calibrates / falsifies 在命中信号或异常时动态追亮未激活星点
      if (!toState && (signalMatched || fromState.anomaly) && ['propagates', 'calibrates', 'falsifies', 'contradicts', 'synthesizes'].includes(link.type)) {
        const targetStar = starsById.get(link.to);
        if (targetStar) {
          activeStarIds.add(link.to);
          toState = {
            starId: link.to,
            name: targetStar.name,
            galaxyId: targetStar.galaxyId,
            status: 'provisional',
            summary: `由上游 ${link.from} 沿 ${link.id}(${link.type}) 动态追亮待核`,
            evidenceIds: [],
            anomaly: false,
            reactiveActivated: true,
          };
          starStates[link.to] = toState;
          changed = true;
        }
      }
      if (!toState) continue;

      const linkKey = `${link.id}:${fromState.status}:${fromState.anomaly}:${signalMatched}`;
      if (firedLinkKeys.has(linkKey)) continue;

      if (link.type === 'constrains') {
        const shouldBlock = fromState.status === 'blocked' || fromState.anomaly || signalMatched;
        if (shouldBlock) {
          firedLinkKeys.add(linkKey);
          if (toState.status !== 'blocked') {
            toState.status = 'blocked';
            toState.summary = `[边界约束拦截] 上游 ${link.from} 触发 ${link.channel}：${fromState.summary}`;
            changed = true;
          }
          triggeredLinks.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            type: link.type,
            hop: hop + 1,
            effect: 'blocked_downstream',
            note: link.description,
          });
        }
      } else if (link.type === 'contradicts') {
        const oppositeDir = fromState.direction && toState.direction && fromState.direction !== 'neutral' && toState.direction !== 'neutral' && fromState.direction !== toState.direction;
        const shouldCollide = fromState.anomaly || signalMatched || oppositeDir;
        if (shouldCollide) {
          firedLinkKeys.add(linkKey);
          if (toState.status !== 'blocked' && toState.status !== 'contested') {
            toState.status = 'contested';
            changed = true;
          }
          conflicts.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            channel: link.channel,
            reason: link.description,
            fromSummary: fromState.summary,
            toSummary: toState.summary,
            severity: link.weight >= 0.9 ? 'high' : 'medium',
          });
          triggeredLinks.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            type: link.type,
            hop: hop + 1,
            effect: 'conflict_recorded',
            note: link.description,
          });
        }
      } else if (link.type === 'falsifies') {
        const shouldFalsify = fromState.anomaly || signalMatched || fromState.missingInputs && link.trigger === 'on_missing_data';
        if (shouldFalsify) {
          firedLinkKeys.add(linkKey);
          if (toState.status !== 'blocked' && toState.status !== 'contested') {
            toState.status = 'contested';
            changed = true;
          }
          falsifications.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            channel: link.channel,
            reason: link.description,
            evidenceSummary: fromState.summary,
          });
          triggeredLinks.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            type: link.type,
            hop: hop + 1,
            effect: 'falsification_raised',
            note: link.description,
          });
        }
      } else if (link.type === 'propagates' || link.type === 'calibrates') {
        const shouldFire = link.trigger === 'always' || signalMatched || fromState.anomaly;
        if (shouldFire) {
          firedLinkKeys.add(linkKey);
          if ((signalMatched || fromState.anomaly) && toState.status === 'verified') {
            toState.status = 'provisional';
            changed = true;
          }
          triggeredLinks.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            type: link.type,
            hop: hop + 1,
            effect: link.type === 'calibrates' ? 'parameter_calibrated' : 'impact_propagated',
            note: link.description,
          });
        }
      } else if (link.type === 'supports' || link.type === 'synthesizes') {
        const shouldFire = link.trigger === 'always' || (link.trigger === 'on_conflict' && (conflicts.length > 0 || indeterminables.length > 0)) || signalMatched;
        if (shouldFire) {
          firedLinkKeys.add(linkKey);
          triggeredLinks.push({
            linkId: link.id,
            from: link.from,
            to: link.to,
            type: link.type,
            hop: hop + 1,
            effect: link.type === 'synthesizes' ? 'synthesized_to_tier3' : 'evidence_supported',
            note: link.description,
          });
        }
      }
    }

    if (!changed) break;
  }

  // 3. 计算主星系覆盖率与回灌候选项
  const primaryStars = starmap.stars.filter((s) => galaxiesById.get(s.galaxyId)?.kind === 'primary' && s.activationPolicy === 'always');
  const primaryCovered = primaryStars.filter((s) => {
    const st = starStates[s.id]?.status;
    return st && st !== 'indeterminable' && st !== 'skipped';
  }).length;
  const primaryMissing = primaryStars.length - primaryCovered;

  const activatedGalaxyIds = [...new Set([...activeStarIds].map((sid) => starsById.get(sid)?.galaxyId).filter(Boolean))];
  const subActivated = activatedGalaxyIds.filter((gid) => galaxiesById.get(gid)?.kind === 'sub_domain');

  const recycleCandidates = [];
  for (const c of conflicts) {
    const fromStar = starsById.get(c.from);
    recycleCandidates.push({
      source: 'conflict',
      title: `星际冲突回灌：${c.from} ⚔️ ${c.to}`,
      summary: c.reason,
      linkedPropositions: fromStar?.linkedPropositions || [],
    });
  }
  if (indeterminables.length >= 2) {
    recycleCandidates.push({
      source: 'indeterminable_cluster',
      title: `不可判定聚类回灌（${indeterminables.length} 项缺证星点）`,
      summary: `当前分析有 ${indeterminables.length} 个主星系维度因缺核验输入进入不可判定，建议在命题宇宙补充证据源或最小实验。`,
      linkedPropositions: ['P-G12-01', 'P-G06-02'],
    });
  }

  const activatedConstIds = [...new Set([...activeStarIds].map((sid) => starsById.get(sid)?.constellationId).filter(Boolean))];

  return {
    schema: TRACE_SCHEMA,
    runId: runId || `starmap-${sha256Hex(`${asOf || 'now'}:${[...activeStarIds].sort().join(',')}:${[...signalSet].sort().join(',')}`).slice(0, 12)}`,
    asOf: asOf || null,
    depth,
    starmapVersion: meta.version,
    starmapSha256: meta.sha256,
    activatedGalaxies: activatedGalaxyIds,
    activatedConstellations: activatedConstIds,
    starStates,
    triggeredLinks,
    conflicts,
    falsifications,
    indeterminables,
    coverage: {
      primaryTotal: primaryStars.length,
      primaryCovered,
      primaryMissing,
      subActivated,
    },
    recycleCandidates,
  };
}

/** 强制对撞两颗星点：查找直接相关性边、二跳桥接路径、共享正交轴与对撞张力提示。 */
export function collideStars(starIdA, starIdB, options = {}) {
  const { starmap } = resolveGraph(options);
  const aId = normalizeId(starIdA);
  const bId = normalizeId(starIdB);
  const starsById = new Map(starmap.stars.map((s) => [s.id.toUpperCase(), s]));
  const starA = starsById.get(aId);
  const starB = starsById.get(bId);
  if (!starA || !starB) {
    throw makeError('UNKNOWN_STAR_ID', `未找到星点：${!starA ? starIdA : starIdB}`, { starIdA, starIdB });
  }
  if (starA.id === starB.id) {
    throw makeError('INVALID_COLLISION', '不能对同一颗星点执行自我对撞', { starId: starA.id });
  }

  const directLinks = starmap.links.filter(
    (l) => (l.from === starA.id && l.to === starB.id) || (l.from === starB.id && l.to === starA.id),
  );

  // 两跳桥接路径（无向邻接找中间桥星）
  const adj = new Map();
  for (const s of starmap.stars) adj.set(s.id, []);
  for (const l of starmap.links) {
    adj.get(l.from)?.push({ neighbor: l.to, link: l });
    adj.get(l.to)?.push({ neighbor: l.from, link: l });
  }

  const twoHopPaths = [];
  const seenBridges = new Set();
  for (const e1 of adj.get(starA.id) || []) {
    if (e1.neighbor === starB.id) continue;
    for (const e2 of adj.get(e1.neighbor) || []) {
      if (e2.neighbor === starB.id && !seenBridges.has(e1.neighbor)) {
        seenBridges.add(e1.neighbor);
        const mid = starmap.stars.find((s) => s.id === e1.neighbor);
        twoHopPaths.push({
          bridgeStarId: e1.neighbor,
          bridgeStarName: mid?.name || e1.neighbor,
          via: [
            { linkId: e1.link.id, type: e1.link.type, from: e1.link.from, to: e1.link.to },
            { linkId: e2.link.id, type: e2.link.type, from: e2.link.from, to: e2.link.to },
          ],
        });
      }
    }
  }

  const sharedAxes = (starA.axes || []).filter((ax) => (starB.axes || []).includes(ax));
  const crossGalaxy = starA.galaxyId !== starB.galaxyId;
  const linkedPropositions = [...new Set([...(starA.linkedPropositions || []), ...(starB.linkedPropositions || [])])];

  return {
    starA: { id: starA.id, name: starA.name, galaxyId: starA.galaxyId, aspect: starA.aspect, falsificationRule: starA.falsificationRule },
    starB: { id: starB.id, name: starB.name, galaxyId: starB.galaxyId, aspect: starB.aspect, falsificationRule: starB.falsificationRule },
    crossGalaxy,
    sharedAxes,
    directLinks,
    twoHopPaths: twoHopPaths.slice(0, 6),
    collisionPrompt: `强制对撞「${starA.name}」与「${starB.name}」：若「${starA.aspect}」与「${starB.aspect}」同时成立但结论方向冲突，必然隐含哪一条未被言明的前提？`,
    linkedPropositions,
  };
}
