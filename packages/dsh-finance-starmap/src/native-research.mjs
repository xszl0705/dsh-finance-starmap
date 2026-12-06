import { runResearch, runMacro, createEvidenceStore, parseInstant, validateQuantManifest, runFinanceStock } from './index.mjs';
import { auditReportClaims } from './report-batch-audit.mjs';
import { analyzePublicCompany } from './public-company.mjs';
import { packagedJson, requireArgs, result, pct, rows, option, textParam, nativeTool } from './native-helpers.mjs';

const snapshot = packagedJson('fixtures/snapshot.json');
const studies = packagedJson('fixtures/study-cases.json');
const auditFixture = packagedJson('knowledge/audit-reference.json');
const cut = parseInstant(snapshot.asOf).ms;
const asOfParam = textParam('带时区 ISO 8601 时刻，默认使用合成快照。');
const symbolParam = textParam('合成标的 XSYN:000001，或已覆盖的公开披露标的，如中矿资源。', true);

function time(text) {
  const date = parseInstant(text ?? snapshot.asOf, 'asOf');
  if (date.ms > cut) throw new RangeError('查询时点超过合成快照截止 ' + snapshot.asOf);
  return date;
}

function run(route, date, changes = {}) {
  const input = { ...snapshot, route, asOf: date.text, modules: { ...snapshot.modules } };
  input.modules[route] = { ...snapshot.modules[route], ...changes };
  return runResearch(input);
}
const fmt = (value, unit) => unit === 'ratio' ? pct(value) : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value);

function moduleResult(label, research, module, lines = [], extra = {}) {
  const blocks = module.blocks ?? [];
  return result(['# ' + label, '- 合成快照 ' + research.snapshotId + ' · 截止 ' + research.asOf,
    '- 模块 ' + module.status + ' · 独立复核 ' + (research.verification.ok ? '通过' : '存在未通过主张'), '',
    ...lines, '',
    ...(blocks.length ? ['## 数据缺口或阻断', ...blocks.map(({ code, message }) => '- ' + code + ' · ' + message)] : []),
  ], { status: module.status, synthetic: true, asOf: research.asOf, verification: research.verification.ok, ...extra });
}

export function macroResearch(input) {
  const { action = 'value', periodEnd, asOf, before } = requireArgs(input, ['action', 'periodEnd', 'asOf', 'before']);
  if (!['value', 'compare'].includes(action) || (before !== undefined && action !== 'compare')) throw new TypeError('操作为 value 或 compare；before 仅用于 compare');
  const target = time(asOf);
  const config = snapshot.modules.macro;
  const period = periodEnd ?? config.periodEnd;
  if (typeof period !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(period)) throw new TypeError('periodEnd 必须为 YYYY-MM-DD');
  const decisions = action === 'compare' ? [time(before ?? config.decisionPoints[0]), target] : [target];
  if (decisions.length > 1 && decisions[0].ms >= target.ms) throw new RangeError('较早时点必须在查询时点之前');
  const values = runMacro({ store: createEvidenceStore(snapshot), decisionAt: target, asOfMs: target.ms,
    config: { ...config, periodEnd: period, decisionPoints: decisions.map(({ text }) => text), replay: null },
  });
  const delta = values.snapshots.length === 2 ? values.snapshots[1].value - values.snapshots[0].value : null;
  return result(['# 宏观版本回放 · 合成 CPI 同比', '观测期 ' + period + ' · 截点 ' + target.text, '',
    ...rows(['决策时点', '版次', '观测值', '披露时点', '证据'], values.snapshots.map((row) =>
      [row.decisionAt, row.revision, pct(row.value), row.disclosedAt, row.evidenceId])),
    ...(delta === null ? [] : ['修订差额 ' + (delta * 100).toFixed(2) + ' 个百分点。']),
    ...values.blocks.map(({ code, message }) => '- ' + code + ' · ' + message),
  ], { status: values.status, synthetic: true, versions: values.snapshots, delta });
}

export function quantResearch(input) {
  const { action = 'replay', asOf, costBps } = requireArgs(input, ['action', 'asOf', 'costBps']);
  if (!['replay', 'audit'].includes(action)) throw new TypeError('未知量化操作');
  if (costBps !== undefined && (!Number.isFinite(costBps) || costBps < 0 || costBps > 1000)) throw new RangeError('成本必须在 0 至 1000 基点之间');
  const date = time(asOf);
  const changes = { decisionDates: snapshot.modules.quant.decisionDates.filter((value) => parseInstant(value).ms <= date.ms) };
  if (costBps !== undefined) changes.costBps = costBps;
  const research = run('quant', date, changes);
  const module = research.modules[0];
  const periods = module.claims.filter(({ method }) => method === 'quant_period_return');
  const aggregates = module.claims.filter(({ method }) => method !== 'quant_period_return');
  const manifest = validateQuantManifest(studies.quantManifest);
  const checks = research.verification.checks.map(({ claimId, status, code }) => ({ claimId, status, code }));
  const lines = ['按可得性切分信号、进入和评估时点，样本仅用于逐时点演示。成本 ' + (costBps ?? snapshot.modules.quant.costBps) + ' bps。',
    ...rows(['分期', '净收益', '主张编号'], periods.map((claim) => [claim.label, pct(claim.value), claim.claimId])),
    ...aggregates.map((claim) => '- ' + claim.label + '：' + fmt(claim.value, claim.unit)),
    ...(action === 'audit' ? [
      '量化声明核对 · 退市样本、时点分类、卖空、样本切分及多重检验。',
      '- 台账结构 ' + (manifest.ok ? '有效' : '需要补充') + '。三组历史样例不能支持确认性结论。',
      ...checks.map((row) => '- ' + row.claimId + ' · ' + row.status + (row.code ? ' · ' + row.code : '')),
    ] : []),
  ];
  return moduleResult('时点量化研究', research, module, lines, {
    periods: periods.map(({ claimId, value, decisionAt, inputs }) => ({ claimId, value, decisionAt, evidence: inputs.map((item) => item.evidenceId) })),
    checks, confirmatory: false,
  });
}

export function portfolioResearch(input) {
  const { action = 'stress', scenario, shock } = requireArgs(input, ['action', 'scenario', 'shock']);
  if (!['stress', 'exposure'].includes(action) || (action === 'exposure' && (scenario !== undefined || shock !== undefined))) throw new TypeError('仅 stress 可指定情景或统一冲击');
  if (shock !== undefined && (scenario !== undefined || !Number.isFinite(shock) || shock < -1 || shock > 3)) throw new RangeError('统一冲击必须在 -1 至 3 之间，不能与情景并用');
  const base = snapshot.modules.portfolio;
  const selections = scenario === undefined ? base.scenarios : base.scenarios.filter(({ scenarioId }) => scenarioId === scenario);
  if (!selections.length) throw new TypeError('仅有 S1、S2、S3 或自定义统一冲击');
  const change = { scenarios: shock === undefined ? selections : [{
    scenarioId: 'CUSTOM', label: '统一价格冲击', shocks: base.holdings.map(({ assetId }) => ({ assetId, shock })),
  }] };
  const research = run('portfolio', time(), change);
  const module = research.modules[0];
  const claims = module.claims.filter((claim) => action === 'stress' || !claim.parameters?.scenarioId);
  return moduleResult('组合暴露与压力', research, module, [
    ...rows(['合成持仓', '权重', '币种'], base.holdings.map((item) => [item.assetId, pct(item.weight), item.currency])),
    ...claims.map((claim) => '- ' + claim.label + '：' + fmt(claim.value, claim.unit)),
    '结果来自固定权重和假设冲击，不包含成交、税费或真实流动性。'], {
    impacts: claims.filter(({ method }) => method === 'portfolio_impact').map(({ value, parameters }) => ({ scenarioId: parameters.scenarioId, value })),
  });
}

export function valuationResearch(input) {
  const { action = 'sensitivity', asOf, wacc, g } = requireArgs(input, ['action', 'asOf', 'wacc', 'g']);
  if (!['bridge', 'sensitivity'].includes(action)) throw new TypeError('未知估值操作');
  const date = time(asOf);
  const change = {};
  for (const [key, value] of [['wacc', wacc], ['g', g]]) {
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value < -0.5 || value > 1) throw new RangeError(key + ' 应为有限比例，例如 0.095');
    change[key] = value;
  }
  const research = run('valuation', date, change);
  const module = research.modules[0];
  const lines = [
    ...module.claims.map((claim) => '- ' + claim.label + '：' + fmt(claim.value, claim.unit) + ' ' + claim.currency),
    ...((action === 'sensitivity' && module.sensitivity)
      ? rows(['WACC / g', ...module.sensitivity.gSteps.map(pct)], module.sensitivity.grid.map((row) =>
        [pct(row.wacc), ...row.cells.map((cell) => cell.usable ? fmt(cell.perShare) : '阻断')]))
      : []),
    '现金流、参考报价和参数均来自合成样例或本次显式输入。',
  ];
  return moduleResult('DCF 估值', research, module, lines, { sensitivity: module.sensitivity ?? null, claimCount: module.claims.length });
}

export function auditResearch(input) {
  const { action = 'replay', evidenceId, asOf } = requireArgs(input, ['action', 'evidenceId', 'asOf']);
  if (!['replay', 'challenge', 'evidence'].includes(action)) throw new TypeError('未知复核操作');
  if (action === 'evidence') return runFinanceStock({ action: 'evidence', symbol: 'XSYN:000001', evidenceId, asOf });
  if (evidenceId !== undefined) throw new TypeError('evidenceId 仅用于 evidence');
  const replay = runFinanceStock({ action: 'report', symbol: 'XSYN:000001', asOf });
  const candidate = structuredClone(replay);
  if (action === 'challenge') {
    const first = candidate.claims.find(({ evidence }) => evidence.length);
    if (!first) return result(['该时点暂无带来源的已发布主张，无法施加变体。'], { status: 'blocked', synthetic: true });
    first.value += 1;
    first.evidence[0].period = '2000-01-01';
    first.evidence[0].disclosedAt = '2099-01-01T00:00:00Z';
  }
  const audit = auditReportClaims(candidate, replay);
  return result(['# 研究主张批量复核 · 合成快照',
    '重放时点 ' + replay.asOf.text + ' · 匹配 ' + audit.matchedClaimIds + '/' + audit.expectedClaims + ' 条。',
    ...(action === 'challenge' ? ['本次人为注入数值、期间和披露时间错配。E22 注册的变体类别为 ' + auditFixture.metrics.caseCount + ' 类。'] : []),
    ...audit.findings.map((item) => '- ' + item.code + ' · ' + item.claimId + ' · ' + item.field),
  ], { ...audit, synthetic: true });
}

export function renderResearchReport(input) {
  const { symbol, asOf } = requireArgs(input, ['symbol', 'asOf']);
  if (symbol === 'XSYN:000001') return runFinanceStock({ action: 'report', symbol, asOf });
  return analyzePublicCompany({ symbol, asOf, action: 'analyze' });
}

export const financeResearchTools = [
  nativeTool('finance_macro', '读取合成宏观指标在指定观测期的可用版本，按两个时点回放修订并提供证据。',
    { action: option(['value', 'compare'], '单时点或修订对照。'), periodEnd: textParam('观测期末 YYYY-MM-DD。'), asOf: asOfParam, before: textParam('compare 的更早时点。') }, macroResearch),
  nativeTool('finance_quant', '使用合成时间序列做逐时点评估，支持成本基点，返回分期、证据与样本局限。',
    { action: option(['replay', 'audit'], '分期结果或审计。'), asOf: asOfParam, costBps: { type: 'number', description: '基点，0 至 1000。' } }, quantResearch),
  nativeTool('finance_portfolio', '查看合成组合暴露及压力结果，支持三种内置情景和统一假设价格冲击。',
    { action: option(['stress', 'exposure'], '压力或暴露。'), scenario: option(['S1', 'S2', 'S3'], '内置情景。'), shock: { type: 'number', description: '统一价格冲击比例，例如 -0.2；不与 scenario 并用。' } }, portfolioResearch),
  nativeTool('finance_valuation', '在合成样本上核对 DCF 桥接和 WACC/增长率敏感性，支持两项显式参数并阻断无效格。',
    { action: option(['bridge', 'sensitivity'], '估值桥接或敏感性。'), asOf: asOfParam,
      wacc: { type: 'number', description: '十进制比例，0.095 表示 9.5%。' }, g: { type: 'number', description: '永续增长率十进制比例。' } }, valuationResearch),
  nativeTool('finance_audit', '重放并复核合成研报，含预设的数值、期间、披露时点错配挑战和单条证据查询。',
    { action: option(['replay', 'challenge', 'evidence'], '正常复核、错项挑战或证据。'), evidenceId: textParam('仅 evidence 使用。'), asOf: asOfParam }, auditResearch),
  nativeTool('finance_report', '生成有来源的公司研究摘要。真实覆盖标的走公开披露。合成标的走完整合成链路。',
    { symbol: symbolParam, asOf: textParam('可选带时区 ISO 日期时刻。') }, renderResearchReport),
];
