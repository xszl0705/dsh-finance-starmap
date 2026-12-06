import { safeText, requireArgs, result, option, textParam, nativeTool, rows } from './native-helpers.mjs';
import { getDefaultCatalogService, STATUS_LABELS } from './roadmap-catalog.mjs';
import { createRoadmapStore, defaultStateFilePath } from '../plugins/roadmap/host/storage.mjs';
import { summarizeStarmapTopology, activateStarmap, collideStars } from './starmap-engine.mjs';

// v0.7：原 5 动作契约不变，增量追加 4 个星图驱动动作。
const legacyActions = ['overview', 'search', 'get', 'gate', 'experiment'];
const starmapActions = ['topology', 'activate', 'collide', 'tools'];
const actions = [...legacyActions, ...starmapActions];

const ALLOWED_BY_ACTION = Object.freeze({
  overview: ['action'],
  search: ['action', 'query', 'limit'],
  get: ['action', 'id'],
  gate: ['action', 'id'],
  experiment: ['action', 'id'],
  topology: ['action'],
  activate: ['action', 'query', 'route', 'symbol', 'signals'],
  collide: ['action', 'id', 'targetId'],
  tools: ['action'],
});

const noMatch = (message, catalog) => result([message], { status: 'not-found', ...(catalog ? { catalog } : {}) });

function loadOverlay(catalog, stateFilePath) {
  try {
    const store = createRoadmapStore({ catalogService: catalog, filePath: stateFilePath || defaultStateFilePath() });
    return store.snapshot('local-owner').propositionStates;
  } catch (err) {
    if (err?.code === 'CATALOG_VERSION_MISMATCH') throw err;
    return {};
  }
}

/** 逗号/竖线分隔的星点对或信号列表。 */
function splitList(raw) {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[,|，、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 星点绑定工具 → 适用星系（只用于 tools 动作的能力矩阵）。 */
function toolGalaxyIndex(stars) {
  const index = new Map();
  for (const star of stars) {
    const tools = [...(star.bindings?.tools ?? []), ...(star.bindings?.enhancedTools ?? [])];
    for (const tool of tools) {
      if (!index.has(tool)) index.set(tool, new Set());
      index.get(tool).add(star.galaxyId);
    }
  }
  return index;
}

function topologyAction() {
  const topo = summarizeStarmapTopology();
  const tiers = topo.constellations.reduce((acc, item) => ({ ...acc, [item.tier]: (acc[item.tier] || 0) + 1 }), {});
  const linkTypes = Object.entries(
    topo.links.reduce((acc, link) => ({ ...acc, [link.type]: (acc[link.type] || 0) + 1 }), {}),
  ).map(([type, count]) => `${topo.linkTypeLabels?.[type] ?? type} ${count}`);

  return result([
    `# 金融分析星图 v${topo.meta.version} · 拓扑`,
    `- 主星系 ${topo.primaryGalaxies.length} 个：${topo.primaryGalaxies.map((g) => `${g.id} ${g.name}`).join('；')}`,
    `- 专业分星系 ${topo.subGalaxies.length} 个：${topo.subGalaxies.map((g) => `${g.id} ${g.name}`).join('；')}`,
    `- 三层星座 ${topo.constellations.length} 个（Tier 1 事实 ${tiers[1] || 0} / Tier 2 推演 ${tiers[2] || 0} / Tier 3 裁决 ${tiers[3] || 0}）`,
    `- 星点 ${topo.stars.length} 个，相关性边 ${topo.links.length} 条：${linkTypes.join('、')}`,
    `- 工具分层：核心 ${topo.toolTiers?.core?.length ?? 0} 个确定性金融工具 + 增强只读层 ${Object.values(topo.toolTiers?.enhancedReadOnly ?? {}).flat().length} 个 DSH 生态工具。`,
    '用 activate 按路由/意图点亮星系，collide 强制对撞两颗星点，tools 查工具能力矩阵。',
  ], {
    topology: {
      name: topo.name,
      version: topo.meta.version,
      sha256: topo.meta.sha256,
      counts: topo.stats,
      linkTypeLabels: topo.linkTypeLabels,
      primaryGalaxies: topo.primaryGalaxies.map((g) => ({ id: g.id, name: g.name, role: g.role })),
      subGalaxies: topo.subGalaxies.map((g) => ({ id: g.id, name: g.name, role: g.role })),
      constellations: topo.constellations.map((c) => ({ id: c.id, galaxyId: c.galaxyId, name: c.name, tier: c.tier })),
    },
    toolTiers: topo.toolTiers,
  });
}

function activateAction(input) {
  const intent = input.query === undefined ? '' : safeText(input.query, 'query', 200);
  const route = input.route === undefined ? null : safeText(input.route, 'route', 32).toLowerCase();
  const symbol = input.symbol === undefined ? null : safeText(input.symbol, 'symbol', 40);
  const signals = splitList(input.signals);
  const act = activateStarmap({ intent, route, symbol, signals });

  const recommendedTools = [...new Set(act.activeStars.flatMap((star) => star.bindings?.tools ?? []))];
  const tierLines = [1, 2, 3].map((tier) => {
    const list = act.executionOrderByTier?.[tier] ?? [];
    return `- Tier ${tier}（${list.length} 个）：${list.map((s) => `${s.id} ${s.name}`).join(' → ') || '无'}`;
  });

  return result([
    '# 星图激活结果',
    `- 点亮主/分星系 ${act.activatedGalaxies.length} 个：${act.activatedGalaxies.map((g) => `${g.id}（${g.reasons.slice(0, 2).join('；') || '核心骨架'}）`).join('、')}`,
    `- 未挂载分星系：${act.skippedSubGalaxies.map((g) => `${g.id} ${g.name}`).join('、') || '无'}`,
    `- 点亮星点 ${act.activeStars.length} 个，触发相关性边 ${act.activeLinks.length} 条。`,
    ...tierLines,
    `- 推荐核心工具：${recommendedTools.join('、') || '无'}`,
    '按 Tier 1 → 2 → 3 依次推进；Tier 3 的 MG5 红队与不可判定检查必须执行，缺输入的维度显式留白。',
  ], {
    seed: act.seed,
    activation: {
      activatedGalaxies: act.activatedGalaxies,
      skippedSubGalaxies: act.skippedSubGalaxies,
      activatedConstellations: act.activatedConstellations,
      activeStars: act.activeStars,
      executionOrderByTier: act.executionOrderByTier,
      activationReasons: act.activationReasons,
    },
    recommendedTools,
    starmapVersion: act.meta.version,
  });
}

function collideAction(input) {
  const parts = [...splitList(input.id), ...splitList(input.targetId)];
  if (parts.length !== 2) {
    throw new TypeError('collide 需要两颗星点：id 传 "STAR-A,STAR-B"（或 "STAR-A|STAR-B"），也可用 targetId 补第二颗');
  }
  let collision;
  try {
    collision = collideStars(parts[0], parts[1]);
  } catch (err) {
    if (err?.code === 'UNKNOWN_STAR_ID') return result(['# 未找到星点', err.message, '用 finance_roadmap(action="topology") 查 34 个星点编号。'], { status: 'not-found', error: { code: err.code, message: err.message } });
    throw err;
  }

  const direct = collision.directLinks.length
    ? collision.directLinks.map((link) => `- ${link.id} · ${link.type} · 权重 ${link.weight} · ${link.description}`)
    : ['- 无直接相关性边，需借助二跳桥接星点。'];
  const bridges = collision.twoHopPaths.length
    ? collision.twoHopPaths.map((path) => `- 经 ${path.bridgeStarId}（${path.bridgeStarName}）：${path.via.map((v) => `${v.linkId}(${v.type})`).join(' → ')}`)
    : ['- 未找到二跳桥接路径。'];

  return result([
    `# 强制对撞：${collision.starA.id} × ${collision.starB.id}`,
    `- ${collision.starA.name}（${collision.starA.galaxyId}）↔ ${collision.starB.name}（${collision.starB.galaxyId}）${collision.crossGalaxy ? ' · 跨星系' : ' · 同星系'}`,
    `- 共享正交轴：${collision.sharedAxes.join('、') || '无'}`,
    '## 直接边',
    ...direct,
    '## 二跳桥接',
    ...bridges,
    `## 对撞提示\n${collision.collisionPrompt}`,
    ...(collision.linkedPropositions.length ? [`- 关联命题：${collision.linkedPropositions.join('、')}`] : []),
  ], {
    collision,
    linkedPropositions: collision.linkedPropositions,
  });
}

function toolsAction() {
  const topo = summarizeStarmapTopology();
  const tiers = topo.toolTiers ?? { core: [], enhancedReadOnly: {} };
  const index = toolGalaxyIndex(topo.stars);
  const galaxyText = (tool) => [...(index.get(tool) ?? [])].sort().join('、') || '—';

  const core = (tiers.core ?? []).map((tool) => [tool, '核心（确定性）', galaxyText(tool)]);
  const enhanced = Object.entries(tiers.enhancedReadOnly ?? {}).flatMap(([layer, tools]) =>
    (tools ?? []).map((tool) => [tool, `增强只读 · ${layer}`, galaxyText(tool)]),
  );

  return result([
    '# 金融星图模式 · 工具能力矩阵',
    ...rows(['工具', '分层', '适用星系'], [...core, ...enhanced]),
    '核心层为随包确定性工具（离线 fixture + 公开披露选集）；增强层为经审定的 DSH 生态只读工具，只补真实行情、一手宏观/新闻、网页证据与长期记忆，不引入交易或写操作。',
    'bash、place_order、写文件与交易类工具在预设内一律拒绝。',
  ], {
    coreTools: tiers.core ?? [],
    enhancedReadOnlyTools: tiers.enhancedReadOnly ?? {},
    matrix: [...core, ...enhanced].map(([tool, layer, galaxies]) => ({ tool, layer, galaxies })),
  });
}

export function exploreRoadmap(input, options = {}) {
  const { action, query, id, limit = 6, route, symbol, signals, targetId } = requireArgs(input, [
    'action', 'query', 'id', 'limit', 'route', 'symbol', 'signals', 'targetId',
  ]);
  if (!actions.includes(action)) throw new TypeError('未知总纲操作');

  const allowedKeys = ALLOWED_BY_ACTION[action];
  for (const key of Object.keys(input)) {
    if (allowedKeys.includes(key)) continue;
    if (key === 'query' || key === 'limit') throw new TypeError('query、limit 仅用于 search');
    if (key === 'id' && (action === 'search' || action === 'overview')) throw new TypeError('id 仅用于具体条目');
    throw new TypeError(`${key} 不适用于 ${action} 操作`);
  }

  if (action === 'topology') return topologyAction();
  if (action === 'activate') return activateAction({ query, route, symbol, signals });
  if (action === 'collide') return collideAction({ id, targetId });
  if (action === 'tools') return toolsAction();

  let catalog;
  let overlay;
  try {
    catalog = options.catalogService || getDefaultCatalogService();
    overlay = options.overlayMap ?? loadOverlay(catalog, options.stateFilePath);
  } catch (err) {
    if (err?.code === 'CATALOG_VERSION_MISMATCH') {
      const diffText = (err.details?.differences || [])
        .map((d) => `- ${d.field}: 预期 ${d.expected}，实测 ${d.actual}`)
        .join('\n');
      return result(
        ['# 命题宇宙目录校验失败（CATALOG_VERSION_MISMATCH）', err.message, diffText].filter(Boolean),
        { ok: false, error: { code: err.code, message: err.message, details: err.details } },
      );
    }
    throw err;
  }

  const catalogKey = catalog.catalogKey;

  if (action === 'overview') {
    const sc = catalog.statusCounts(overlay);
    const stats = {
      original: catalog.counts.original,
      derived: catalog.counts.derived,
      experiments: catalog.counts.experiments,
      gates: catalog.counts.gates,
      galaxies: catalog.counts.galaxies,
      axes: catalog.counts.axes,
    };
    return result([
      '# 金融星图 · 命题宇宙 v' + catalogKey.version,
      `原始命题 ${stats.original} 条，派生 ${stats.derived} 条，实验 ${stats.experiments} 项，闸门 ${stats.gates} 道，研究轴 ${stats.axes} 条。`,
      `当前五态分布：未领取 ${sc.unclaimed} · 展开中 ${sc.developing} · 已成卡 ${sc.carded} · 已回灌 ${sc.feedback} · 已推翻 ${sc.rejected}。`,
      ...catalog.tracks.map(({ id: track, name, question }) => `- ${track} ${name} · ${question}`),
      '可用 search 查词、get 查命题、gate 查闸门、experiment 查实验，也可在顶栏「星图」面板直接交互浏览与队列管理。命题为待检验判断。',
    ], { stats, statusCounts: sc, catalog: catalogKey });
  }

  if (action === 'search') {
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new RangeError('limit 必须为 1 至 10 的整数');
    const cleanQuery = safeText(query, 'query', 64);
    const res = catalog.queryPropositions({ q: cleanQuery, page: 1, pageSize: limit }, overlay);
    if (!res.items.length) return noMatch('未找到匹配命题。可尝试编号、用空格分词或缩短关键词。', catalogKey);
    const matches = res.items.map((item, idx) => ({
      id: item.id,
      rank: res.items.length - idx,
      status: item.status,
      label: item.label,
    }));
    return result([
      '# 匹配命题',
      ...matches.map((item) => `- ${item.id} · ${item.label} · ${STATUS_LABELS[item.status] || item.status}`),
    ], { matches, catalog: catalogKey });
  }

  const key = safeText(id, 'id', 25).normalize('NFKC').toUpperCase();

  if (action === 'gate') {
    try {
      const { gate: row } = catalog.getGateDetail(key);
      return result([
        `# ${row.id} · ${row.question}`,
        ...row.branches.map((branch) => `- ${branch.id} · ${branch.label} → ${branch.scope}`),
        ...(row.decision ? [`${row.decision.status} · ${row.decision.note}`] : []),
      ], { gate: row, catalog: catalogKey });
    } catch {
      return noMatch('闸门编号未登记。', catalogKey);
    }
  }

  if (action === 'experiment') {
    try {
      const { experiment: row, branch: child } = catalog.getExperimentDetail(key);
      if (child) {
        return result([
          `# ${child.id} · ${child.proposition}`,
          child.judgment,
          `判据 · ${child.outcome}`,
          `覆盖 · ${child.coverage}`,
        ], { experiment: child, parentExperiment: row.id, catalog: catalogKey });
      }
      return result([
        `# ${row.id} · ${row.title}`,
        `- 命题 ${row.proposition} · ${row.verdict}`,
        `- 实验观察：${row.interpretation}`,
        `- 适用范围：${row.scope}`,
        ...(row.branches?.map((branch) => `- ${branch.id} · ${branch.proposition} · ${branch.coverage}`) ?? []),
      ], { experiment: row, catalog: catalogKey });
    } catch {
      return noMatch('实验编号未登记。', catalogKey);
    }
  }

  try {
    const detail = catalog.getPropositionDetail(key, overlay);
    const p = detail.proposition;
    const st = detail.state;
    const experiments = detail.experimentIds;
    return result([
      `# ${p.id}${p.title ? ` · ${p.title}` : ''}`,
      `- 状态：${STATUS_LABELS[st.status] || st.status}${st.ref ? ` · ${st.ref.kind === 'card' ? '卡片' : '结果'} ${st.ref.label}` : p.card ? ` · 卡片 ${p.card}` : ''}`,
      ...(st.lastChange ? [`- 最近变更：${st.lastChange.who} @ ${st.lastChange.when}（${st.lastChange.why}）`] : []),
      `- 判断：${p.judgment}`,
      ...(p.impact ? [`- 若成立：${p.impact}`] : []),
      ...(p.experiment ? [`- 最小实验：${p.experiment}`] : []),
      ...(p.sourceLine ? [`- 路线原文第 ${p.sourceLine} 行。`] : []),
      ...(detail.gateIds.length ? [`- 闸门：${detail.gateIds.join('、')}`] : []),
      ...(experiments.length ? [`- 实验：${experiments.join('、')}`] : []),
      ...(p.related?.length ? [`- 关联：${p.related.join('、')}`] : []),
    ], { proposition: p, state: st, experiments, gates: detail.gateIds, catalog: catalogKey });
  } catch {
    return noMatch('命题编号未登记。', catalogKey);
  }
}

export const nativeRoadmapTool = nativeTool(
  'finance_roadmap',
  '查询可追溯的命题星图（四条研究路线、12 道分岔闸门、38 项实验结果），并驱动 v2 分析星图：topology 看 5 主星系 / 6 分星系 / 16 星座 / 34 星点 / 39 边，activate 按路由与意图点亮星系并给三层执行顺序，collide 强制对撞两颗星点，tools 查工具能力矩阵。与顶栏「星图」面板共享同一目录指纹与实时五态，不把假设当证据。',
  {
    action: option(actions, 'overview / search / get / gate / experiment（命题宇宙）· topology / activate / collide / tools（分析星图）。', true),
    query: textParam('search 的检索词；activate 时作为任务意图描述。'),
    id: textParam('命题/闸门/实验编号（P-G05-04、Q05、E23）或 collide 的 "STAR-A,STAR-B"。'),
    limit: { type: 'number', description: '仅 search，1 至 10。' },
    route: textParam('仅 activate：equity / earnings / valuation / macro / quant / portfolio / review。'),
    symbol: textParam('仅 activate：研究标的代码或简称。'),
    signals: textParam('仅 activate：动态信号，逗号分隔（如 asof_leakage,macro_rate_shock）。'),
    targetId: textParam('仅 collide：第二颗星点编号（id 只给一颗时用）。'),
  },
  exploreRoadmap,
);
