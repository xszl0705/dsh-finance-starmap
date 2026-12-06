// 单股模拟工具（合成标的 XSYN:000001 / 合成甲公司）。
// 约束：
//   1) symbol 只认 XSYN:000001；裸代码、真实代码、URL、路径一律拒绝；
//   2) asOf 可省，默认取快照截止；晚于快照直接拒绝，早于资料披露时点只给降级，不回流未来结果；
//   3) 报价与披露都按 disclosedAt <= asOf 过滤；不插值、不称实时；
//   4) 旧快照的月度收盘没有成交量 / OHLC / 复权 / 完整交易日历，一律显式标为不可用；
//      v0.3 的 technical 另用一套合成日线 OHLCV（fixtures/ohlcv.json），有成交量与交易日历，
//      但同样不插值、不称实时、不当成可成交价；
//   5) 输出限长：序列最多 12 点、证据最多 30 条、Markdown 最多 6000 字符。
import { CODES, ModeError } from './errors.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseInstant } from './time.mjs';
import { runResearch, loadMode } from './index.mjs';
import { buildStockRisk, selectStockCloses } from './stock-risk.mjs';
import { analyzeTechnical, loadOhlcvDataset, TECHNICAL_CODES, TECHNICAL_RECENT } from './technical.mjs';

export const STOCK_SYMBOL = 'XSYN:000001';
export const STOCK_ENTITY_ID = 'ENT-SYN-A';
export const STOCK_ACTIONS = Object.freeze([
  'help', 'overview', 'prices', 'technical', 'financials', 'valuation', 'sensitivity', 'timeline', 'risk', 'evidence', 'report',
]);

const MAX_SERIES = 12;
const MAX_EVIDENCE_ROWS = 30;
const MAX_MARKDOWN = 6000;
const ALLOWED_ARGS = new Set(['action', 'symbol', 'asOf', 'evidenceId', 'shares', 'bars']);

const AVAILABILITY = Object.freeze({
  volume: 'partial：旧快照的月度收盘不含成交量；technical 另有一套合成日线成交量，不补进旧估值/回撤序列',
  ohlc: 'partial：旧快照只有收盘价；technical 的合成日线有开高低，但不代表真实盘中路径',
  adjustedClose: 'unavailable：合成数据不含复权因子与分红拆股',
  tradingCalendar: 'partial：旧快照是月度采样点；technical 有独立合成交易日历（周一至周五减节假日）',
  technicalOhlcv: 'available：technical 使用 fixtures/ohlcv.json 的合成日线（带成交量、未复权）',
  realtime: false,
  interpolated: false,
});

const NEXT_QUESTIONS = Object.freeze({
  help: ['介绍一下这家合成公司', '看最近几个收盘价', '按日线看 SMA20/ATR14', '财务数据怎么样', '估值给到多少'],
  overview: ['看收盘序列和来源', '看技术指标与突破状态', '看财务同比', '看 DCF 估值'],
  prices: ['这些收盘价的来源是什么', '换成 2026-08-01 再看', '按日线算 SMA20 与 ATR14', '财务数据怎么样'],
  technical: ['换成 2026-08-11 看突破状态', '这些日线的来源与交易日历是什么', '旧收盘序列和技术日线有什么差别', '生成完整研究摘要'],
  financials: ['这些财务数据的证据 ID 是什么', '估值给到多少', '生成完整研究摘要'],
  valuation: ['用了哪些假设与证据', '看 WACC/g 情景表', '风险清单给我'],
  sensitivity: ['最差情景是多少', '现价在区间哪一端', '看财务数据'],
  timeline: ['这些披露各滞后多少天', '看收盘序列', '生成完整研究摘要'],
  risk: ['查看回撤两端的证据', '查看 DCF 参考报价和假设', '切换到 2026-08-01 再看风险'],
  evidence: ['看收盘序列', '看财务数据', '生成完整研究摘要'],
  report: ['看收盘序列', '查证据明细', '换一个更早的 asOf 再试'],
});

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
let defaultSnapshot = null;

function loadDefaultSnapshot() {
  if (!defaultSnapshot) {
    defaultSnapshot = JSON.parse(readFileSync(join(SRC_DIR, '..', 'fixtures', 'snapshot.json'), 'utf8'));
  }
  return structuredClone(defaultSnapshot);
}

function fail(code, message, detail) {
  throw new ModeError(code, message, detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function fmt(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'null';
  const fixed = value.toFixed(digits);
  const [int, dec] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}

function displayClaim(claim) {
  if (claim.unit === 'ratio') return `${fmt(claim.value * 100, 2)}%`;
  if (claim.unit === 'money-per-share') return `${fmt(claim.value, 4)} ${claim.currency}/股`;
  if (claim.unit === 'money') return `${fmt(claim.value, 2)} ${claim.currency}`;
  return `${fmt(claim.value, 4)} ${claim.unit}`;
}

function sparkline(values) {
  const glyphs = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return glyphs[3].repeat(values.length);
  return values
    .map((value) => glyphs[Math.min(glyphs.length - 1, Math.floor(((value - min) / (max - min)) * (glyphs.length - 1)))])
    .join('');
}

/** 固定高度 ASCII 折线：只依赖传入数据，输出稳定，便于在纯文本界面里看走势。 */
function asciiLine(series, { height = 7 } = {}) {
  if (series.length === 0) return '';
  const values = series.map((row) => row.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const labelWidth = Math.max(fmt(max, 2).length, fmt(min, 2).length);
  const yOf = (value) => height - 1 - Math.round(((value - min) / span) * (height - 1));
  const grid = Array.from({ length: height }, () => Array(values.length).fill(' '));
  for (let i = 0; i < values.length; i += 1) {
    const y = yOf(values[i]);
    grid[y][i] = '●';
    if (i > 0) {
      const prev = yOf(values[i - 1]);
      const [lo, hi] = [Math.min(prev, y), Math.max(prev, y)];
      for (let row = lo; row <= hi; row += 1) if (grid[row][i] === ' ') grid[row][i] = '│';
    }
  }
  const body = grid.map((row, index) => {
    const label = index === 0 ? fmt(max, 2) : index === height - 1 ? fmt(min, 2) : '';
    return `${label.padStart(labelWidth)} ┤${row.join('')}`;
  });
  const first = series[0].date;
  const last = series[series.length - 1].date;
  body.push(`${' '.repeat(labelWidth)} └${'─'.repeat(values.length)}`);
  body.push(`${' '.repeat(labelWidth)}  ${first}${' '.repeat(Math.max(1, values.length - first.length - last.length))}${last}`);
  return body.join('\n');
}

/** WACC×g 情景区间：只读既有 sensitivity，不重新估值。 */
function sensitivitySummary(calculation, latestClose) {
  const grid = calculation?.sensitivity?.grid ?? [];
  const usable = grid.flatMap(({ wacc, cells }) =>
    cells.filter((cell) => cell.usable && Number.isFinite(cell.perShare)).map((cell) => ({ wacc, g: cell.g, perShare: cell.perShare })),
  );
  if (usable.length === 0) return null;
  const values = usable.map((cell) => cell.perShare);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const below = latestClose === null ? null : usable.filter((cell) => cell.perShare < latestClose).length;
  return {
    cells: usable.length,
    min: { perShare: min, ...usable.find((cell) => cell.perShare === min) },
    max: { perShare: max, ...usable.find((cell) => cell.perShare === max) },
    latestClose,
    belowPrice: below,
    abovePrice: latestClose === null ? null : usable.length - below,
    position: latestClose === null
      ? '没有可见收盘，无法判断现价位置'
      : latestClose < min
        ? '现价低于全部情景（模型区间整体高于现价）'
        : latestClose > max
          ? '现价高于全部情景（模型区间整体低于现价）'
          : `现价落在情景区间内（低于现价的格子 ${below}/${usable.length}）`,
    grid: grid.map(({ wacc, cells }) => ({
      wacc,
      cells: cells.map((cell) => ({ g: cell.g, perShare: cell.perShare, usable: cell.usable, reason: cell.reason ?? null })),
    })),
  };
}

/** 时间线：按披露时刻升序，附「披露距研究截止」天数。 */
function timelineRows(snapshot, asOf) {
  return snapshot.evidence
    .filter((row) => row.entityId === STOCK_ENTITY_ID && visibleAt(row, asOf.ms))
    .map((row) => {
      const disclosed = parseInstant(row.disclosedAt, `${row.evidenceId}.disclosedAt`).ms;
      return {
        evidenceId: row.evidenceId,
        kind: row.kind,
        metric: row.metric,
        periodEnd: row.period?.end ?? null,
        disclosedAt: row.disclosedAt,
        lagDays: Math.max(0, Math.floor((asOf.ms - disclosed) / 86400000)),
        value: row.value,
        unit: row.unit,
      };
    })
    .sort((a, b) => a.disclosedAt.localeCompare(b.disclosedAt) || a.evidenceId.localeCompare(b.evidenceId))
    .slice(-20);
}

function locatorText(locator) {
  const parts = [];
  if (locator.page !== undefined) parts.push(`p.${locator.page}`);
  if (locator.table !== undefined) parts.push(`表 ${locator.table}`);
  if (locator.section !== undefined) parts.push(`节 ${locator.section}`);
  if (locator.field !== undefined) parts.push(`字段 ${locator.field}`);
  return parts.join('，') || '未提供定位';
}

function clip(markdown) {
  if (markdown.length <= MAX_MARKDOWN) return markdown;
  return `${markdown.slice(0, MAX_MARKDOWN)}\n\n…（输出已截断，共 ${markdown.length} 字符）`;
}

function visibleAt(row, asOfMs) {
  return parseInstant(row.disclosedAt, `${row.evidenceId}.disclosedAt`).ms <= asOfMs;
}

function validateArgs(args) {
  if (!isPlainObject(args)) fail(CODES.NATIVE_TOOL_ARGS_INVALID, '参数必须是对象');
  for (const key of Object.getOwnPropertyNames(args)) {
    if (!ALLOWED_ARGS.has(key)) fail(CODES.NATIVE_TOOL_ARGS_INVALID, `未声明的参数: ${key}`);
  }
  const action = args.action;
  if (typeof action !== 'string' || !STOCK_ACTIONS.includes(action)) {
    fail(CODES.STOCK_ACTION_UNKNOWN, `未知操作: ${String(action)}；可用操作 ${STOCK_ACTIONS.join('/')}`);
  }
  if (action !== 'help') {
    const symbol = args.symbol;
    if (typeof symbol !== 'string' || symbol.trim() === '') {
      fail(CODES.STOCK_SYMBOL_INVALID, `必须提供 ${STOCK_SYMBOL}（help 可省略 symbol）`);
    }
    const text = symbol.trim();
    if (/[\\/]|^[A-Za-z]:|:\/\//.test(text)) {
      fail(CODES.STOCK_SYMBOL_INVALID, 'symbol 不接受 URL 或文件路径，只接受合成代码 XSYN:000001');
    }
    if (/^\d+$/.test(text)) {
      fail(CODES.STOCK_SYMBOL_INVALID, `裸代码 ${text} 不接受；请写 ${STOCK_SYMBOL}`);
    }
    if (text !== STOCK_SYMBOL) {
      fail(CODES.STOCK_SYMBOL_UNSUPPORTED, `不支持该标的: ${text}；本工具只覆盖合成标的 ${STOCK_SYMBOL}`);
    }
  }
  if (args.evidenceId !== undefined && action !== 'evidence') {
    fail(CODES.NATIVE_TOOL_ARGS_INVALID, `操作 ${action} 不接受 evidenceId`);
  }
  if (args.shares !== undefined &&
      (action !== 'risk' || !Number.isSafeInteger(args.shares) || args.shares < 1 || args.shares > 100_000_000)) {
    fail(CODES.NATIVE_TOOL_ARGS_INVALID, 'shares 仅用于 risk，须为 1 至 100,000,000 的假设整数股数');
  }
  if (args.bars !== undefined &&
      (action !== 'technical' ||
        !Number.isSafeInteger(args.bars) ||
        args.bars < TECHNICAL_RECENT.min ||
        args.bars > TECHNICAL_RECENT.max)) {
    fail(
      CODES.NATIVE_TOOL_ARGS_INVALID,
      `bars 仅用于 technical，须为 ${TECHNICAL_RECENT.min} 至 ${TECHNICAL_RECENT.max} 的整数（控制回显的最近 bar 数）`,
    );
  }
  return action;
}

function resolveAsOf(args, snapshot) {
  const snapshotAt = parseInstant(snapshot.asOf, 'snapshot.asOf');
  if (args.asOf === undefined) {
    return { text: snapshot.asOf, ms: snapshotAt.ms, source: 'snapshot', historical: false };
  }
  const at = parseInstant(args.asOf, 'asOf');
  if (at.ms > snapshotAt.ms) {
    fail(CODES.STOCK_ASOF_OUT_OF_RANGE, `asOf ${at.text} 晚于快照截止 ${snapshot.asOf}，不推断未来数据`, {
      asOf: at.text,
      snapshotAsOf: snapshot.asOf,
    });
  }
  return { text: at.text, ms: at.ms, source: 'requested', historical: at.ms !== snapshotAt.ms };
}

function stockProfile(snapshot) {
  const entity = snapshot.entities.find((item) => item.entityId === STOCK_ENTITY_ID);
  return {
    entityId: STOCK_ENTITY_ID,
    name: entity?.name ?? '合成甲公司',
    exchange: entity?.listing?.exchange ?? 'XSYN',
    ticker: entity?.listing?.ticker ?? '000001',
    region: entity?.region ?? 'SYN-LAND',
  };
}

function seriesRows(rows) {
  return rows.slice(-MAX_SERIES).map((row) => ({
    evidenceId: row.evidenceId,
    date: row.period.end,
    close: row.value,
    unit: row.unit,
    currency: row.currency,
    observedAt: row.observedAt,
    disclosedAt: row.disclosedAt,
    locator: row.source?.locator ?? {},
  }));
}

function latestFiling(snapshot, asOfMs) {
  const rows = snapshot.evidence
    .filter((row) => row.entityId === STOCK_ENTITY_ID && row.kind === 'filing' && visibleAt(row, asOfMs))
    .sort((a, b) => (b.period?.end ?? '').localeCompare(a.period?.end ?? '') || a.metric.localeCompare(b.metric));
  if (rows.length === 0) return null;
  const periodEnd = rows[0].period?.end ?? null;
  const samePeriod = rows.filter((row) => row.period?.end === periodEnd);
  const latest = samePeriod
    .slice()
    .sort((a, b) => parseInstant(b.disclosedAt).ms - parseInstant(a.disclosedAt).ms)[0];
  return {
    periodEnd,
    disclosedAt: latest.disclosedAt,
    evidenceIds: samePeriod.map((row) => row.evidenceId).sort(),
    docId: latest.source?.docId ?? null,
  };
}

function runRoute(snapshot, route, asOfText, mode) {
  return runResearch({ ...structuredClone(snapshot), route, asOf: asOfText }, { mode });
}

function claimsOf(result) {
  const verified = new Set(result.verification.checks.filter(({ status }) => status === 'pass').map(({ claimId }) => claimId));
  return result.modules.flatMap((module) =>
    module.claims.filter(({ claimId }) => verified.has(claimId)).map((claim) => ({
      claimId: claim.claimId,
      moduleId: module.moduleId,
      method: claim.method,
      label: claim.label,
      value: claim.value,
      display: displayClaim(claim),
      unit: claim.unit,
      currency: claim.currency,
      evidence: (claim.inputs ?? []).map((input) => ({
        evidenceId: input.evidenceId,
        period: input.period?.end ?? null,
        disclosedAt: input.disclosedAt ?? null,
        unit: input.unit,
      })),
    })),
  );
}

function blocksOf(result) {
  return [
    ...result.modules.flatMap((module) => module.blocks.map((block) => ({ moduleId: module.moduleId, code: block.code, message: block.message }))),
    ...result.verification.failures.map(({ moduleId, code, message }) => ({ moduleId, code, message })),
  ];
}

function moduleStatus(result) {
  if (result.verification.ok && result.modules.every((module) => module.status === 'ok')) return 'ok';
  // 资料不足属于「降级」：工具仍可用，但该栏目不给结论。
  return 'degraded';
}

function evidenceCell(claim) {
  const ids = (claim.evidence ?? []).map((item) => item.evidenceId);
  return [...new Set(ids)].join('、') || '—';
}

/** 数据滞后与资料缺口：直接面向「现在能不能拿它做决策」。 */
function dataGaps(asOf, series, filing, issues) {
  const gaps = [];
  const latest = series.at(-1) ?? null;
  if (latest) {
    const lag = fmt((asOf.ms - parseInstant(latest.observedAt).ms) / 3_600_000, 1);
    gaps.push({
      id: 'price-lag',
      label: '报价滞后',
      text: `最新可见收盘 ${latest.date}（${fmt(latest.close, 2)} ${latest.currency}/股），观测至截止 ${lag} 小时，合成月度采样`,
    });
  } else {
    gaps.push({ id: 'price-missing', label: '报价不可用', text: issues.length
      ? `收盘数据检查失败（${[...new Set(issues.map(({ code }) => code))].join('、')}）`
      : `asOf ${asOf.text} 之前没有可见收盘` });
  }
  if (filing) {
    gaps.push({
      id: 'filing-lag',
      label: '披露滞后',
      text: `最新可见财报期 ${filing.periodEnd}，披露于 ${filing.disclosedAt}（${filing.evidenceIds.join('、')}）`,
    });
  } else {
    gaps.push({ id: 'filing-missing', label: '披露缺失', text: `asOf ${asOf.text} 之前没有可见财报` });
  }
  gaps.push({
    id: 'volume',
    label: '成交量',
    text: '旧估值/回撤序列不含成交量，无法评估流动性与冲击成本；技术日线另有一组合成成交量，不补进旧序列',
  });
  gaps.push({
    id: 'ohlc',
    label: 'OHLC',
    text: '旧快照只有月收盘；technical 的合成日线有开高低，但那是另一组日线数据，不改变旧收盘口径',
  });
  gaps.push({ id: 'adjusted', label: '复权口径', text: '不可用：无分红拆股因子，长期比较可能失真' });
  gaps.push({ id: 'calendar', label: '交易日历', text: '不完整：月度采样点之间的空档是采样缺口，不代表停牌；technical 另有合成交易日历' });
  return gaps;
}

function priceTable(rows) {
  const lines = ['| 日期（期末） | 收盘 | 单位 | 披露时间 | 证据 |', '| --- | --- | --- | --- | --- |'];
  for (const row of rows) {
    lines.push(`| ${row.date} | ${fmt(row.close, 2)} | ${row.unit} | ${row.disclosedAt} | ${row.evidenceId} |`);
  }
  return lines.join('\n');
}

function buildHelp(snapshot, asOf) {
  const markdown = [
    '# 单股模拟 · 使用帮助',
    '',
    `- 覆盖标的：**${STOCK_SYMBOL}（合成甲公司）**，只接受这一个合成代码。`,
    `- 快照截止：${snapshot.asOf}；不传 asOf 时按这个时点展示。`,
    `- 可用操作：\`overview\` / \`prices\` / \`technical\` / \`financials\` / \`valuation\` / \`sensitivity\` / \`timeline\` / \`risk\` / \`evidence\` / \`report\`。`,
    '',
    '| 操作 | 作用 | 示例参数 |',
    '| --- | --- | --- |',
    '| overview | 资料卡 + 最新可见收盘 + 最新披露 + 数据可用性 + 实盘缺项 | `{"action":"overview","symbol":"XSYN:000001"}` |',
    '| prices | 收盘序列（折线图 + 迷你趋势）与逐条来源 | `{"action":"prices","symbol":"XSYN:000001"}` |',
    '| technical | 合成日线 OHLCV 回放：SMA20/SMA50、ATR14、前 20 根高低区间、收盘突破与信号形成时点 | `{"action":"technical","symbol":"XSYN:000001","asOf":"2026-08-11T16:00:00+08:00"}` |',
    '| financials | 既有基本面口径与阻断 | `{"action":"financials","symbol":"XSYN:000001","asOf":"2026-08-01T09:00:00+08:00"}` |',
    '| valuation | 既有 DCF 结果或相应阻断 | `{"action":"valuation","symbol":"XSYN:000001"}` |',
    '| sensitivity | WACC × g 情景区间与现价位置 | `{"action":"sensitivity","symbol":"XSYN:000001"}` |',
    '| timeline | 可见披露/报价的时间线与滞后天数 | `{"action":"timeline","symbol":"XSYN:000001"}` |',
    '| risk | 报价时点、已观测回撤、价格压力和实盘缺项 | `{"action":"risk","symbol":"XSYN:000001","shares":100}` |',
    '| evidence | 该股可见证据清单，或按 evidenceId 精确查 | `{"action":"evidence","symbol":"XSYN:000001","evidenceId":"EV-SYN-A-REV-2026H1"}` |',
    '| report | 完整研究摘要（结构化 + Markdown） | `{"action":"report","symbol":"XSYN:000001"}` |',
    '',
    `- 成交量、OHLC 与交易日历在旧收盘序列里仍标为不可用；\`technical\` 使用另一套合成日线（有成交量、未复权），两套数据的月末收盘锚点一致，其余日期不互相替代。`,
    `- asOf 默认 ${asOf.text}；早于资料披露时点会降级并说明，晚于快照直接拒绝。technical 的盘中 asOf 会排除当日未收盘、未披露的 bar。`,
    '',
    '## 接真实只读行情时还缺什么',
    '',
    '- 交易所与板块：同一代码在不同市场含义不同，必须带交易所前缀。',
    '- 复权口径：前复权 / 后复权 / 不复权，跨除权日比较会失真。',
    '- 行情延迟：实时 / 15 分钟 / 日终，必须在下单前核对。',
    '- 时区与交易日历：决定「当天收盘」到底算没算完。',
    '- 分红拆股：影响历史价格与每股指标的可比性。',
    '- 流动性：成交量、盘口、冲击成本；本工具目前完全缺。',
    '- 真实资金决策还涉及费用、税费、汇率与合规；本工具不接账户、不下单。',
  ].join('\n');
  return {
    tool: 'finance_stock',
    action: 'help',
    status: 'ok',
    symbol: STOCK_SYMBOL,
    company: { name: '合成甲公司' },
    asOf,
    actions: STOCK_ACTIONS.filter((item) => item !== 'help'),
    availability: AVAILABILITY,
    nextQuestions: [...NEXT_QUESTIONS.help],
    markdown: clip(markdown),
  };
}

/**
 * 单股模拟入口（纯函数）。非法参数抛 ModeError；资料不足返回降级与阻断码。
 * @param {{action:string, symbol?:string, asOf?:string, evidenceId?:string, shares?:number}} args
 * @param {{snapshot:object, mode?:object}} context 测试可注入快照
 */
export function runFinanceStock(args, context = {}) {
  const action = validateArgs(args);
  const snapshot = context.snapshot ?? loadDefaultSnapshot();
  if (snapshot.synthetic !== true) fail(CODES.STUDY_NON_SYNTHETIC, '单股工具只接受合成快照');
  const mode = context.mode ?? loadMode();
  const asOf = resolveAsOf(args, snapshot);
  const profile = stockProfile(snapshot);
  const common = {
    tool: 'finance_stock',
    action,
    symbol: STOCK_SYMBOL,
    company: profile,
    asOf: { ...asOf, snapshotCutoff: snapshot.asOf },
    availability: AVAILABILITY,
    nextQuestions: [...(NEXT_QUESTIONS[action] ?? [])],
  };

  if (action === 'help') {
    const help = buildHelp(snapshot, asOf);
    return { ...help, company: profile };
  }

  const selection = selectStockCloses(snapshot, STOCK_ENTITY_ID, asOf);
  const series = selection.latest ? seriesRows(selection.rows) : [];

  if (action === 'risk') {
    const risk = buildStockRisk(selection, asOf, args.shares ?? null);
    return { ...common, status: risk.status, risk, markdown: clip(riskMarkdown(profile, risk)) };
  }

  if (action === 'prices') {
    if (series.length === 0) {
      fail(CODES.STOCK_NO_VISIBLE_DATA, `截至 ${asOf.text} 没有通过检查的收盘序列`, {
        asOf: asOf.text, issues: selection.issues,
      });
    }
    const values = series.map((row) => row.close);
    const markdown = [
      `# ${profile.name}（${STOCK_SYMBOL}）· 收盘序列`,
      '',
      `- 截止：${asOf.text}；快照截止：${snapshot.asOf}`,
      `- 最新可见收盘：**${fmt(values[values.length - 1], 2)} ${series[0].currency}/股**（${series[series.length - 1].date}）`,
      `- 迷你趋势（${values.length} 点，左旧右新）：\`${sparkline(values)}\``,
      '- 数据说明：合成月度采样，未插值、非实时；点间空档不代表停牌。',
      '',
      priceTable(series),
      '',
      '> 成交量、OHLC、复权价格在合成快照中不可用。',
    ].join('\n');
    return {
      ...common,
      status: 'ok',
      latest: series[series.length - 1],
      series,
      sparkline: sparkline(values),
      unavailable: ['volume', 'ohlc', 'adjustedClose'],
      markdown: clip(markdown),
    };
  }

  if (action === 'technical') {
    const dataset = context.ohlcv ?? loadOhlcvDataset();
    const analysis = analyzeTechnical(dataset, {
      asOf: asOf.text,
      recent: args.bars ?? TECHNICAL_RECENT.default,
      symbol: STOCK_SYMBOL,
      entityId: STOCK_ENTITY_ID,
    });
    return {
      ...common,
      ...analysis,
      tool: 'finance_stock',
      action: 'technical',
      symbol: STOCK_SYMBOL,
      company: profile,
      asOf: { ...asOf, snapshotCutoff: snapshot.asOf, dataCutoff: analysis.dataCutoff },
      availability: AVAILABILITY,
      nextQuestions: [...NEXT_QUESTIONS.technical],
    };
  }

  if (action === 'sensitivity') {
    const result = runRoute(snapshot, 'valuation', asOf.text, mode);
    const calculation = result.modules.find(({ moduleId }) => moduleId === 'valuation');
    const latestClose = Number.isFinite(selection.latest?.value) ? selection.latest.value : null;
    const summary = sensitivitySummary(calculation, latestClose);
    const percent = (value) => `${fmt(value * 100)}%`;
    const lines = [
      `# ${profile.name}（${STOCK_SYMBOL}）· WACC × g 情景`,
      '',
      `- 截止：${asOf.text}；口径：既有 DCF（合成假设），只读不重算`,
      summary
        ? `- 可用情景 ${summary.cells} 个，区间 ${fmt(summary.min.perShare)} – ${fmt(summary.max.perShare)} CNY/股`
        : '- 情景不可用：估值模块被阻断或没有可用的 WACC × g 组合',
    ];
    if (summary) lines.push(`- 现价位置：${summary.position}（参考收盘 ${latestClose === null ? '不可用' : fmt(latestClose)}）`);
    lines.push('');
    if (summary) {
      lines.push(
        `| WACC / g | ${summary.grid[0].cells.map((cell) => percent(cell.g)).join(' | ')} |`,
        `| --- | ${summary.grid[0].cells.map(() => '---:').join(' | ')} |`,
        ...summary.grid.map(({ wacc, cells }) =>
          `| ${percent(wacc)} | ${cells.map((cell) => (cell.usable ? fmt(cell.perShare) : '不可用')).join(' | ')} |`),
        '',
        '> 情景是假设驱动的合成演示，不是投资评级；DCF 参考报价与收盘口径不同。',
      );
    }
    return {
      ...common,
      status: summary ? 'ok' : 'degraded',
      sensitivity: summary,
      latestClose,
      markdown: clip(lines.join('\n')),
    };
  }

  if (action === 'timeline') {
    const rows = timelineRows(snapshot, asOf);
    const lines = [
      `# ${profile.name}（${STOCK_SYMBOL}）· 时间线`,
      '',
      `- 截止：${asOf.text}；列出最近 ${rows.length} 条可见披露/报价（升序）`,
      '',
      '| 时间 | 证据 | 类型 | 指标 | 期间 | 数值 | 距截止天数 |',
      '| --- | --- | --- | --- | --- | --- | ---: |',
      ...rows.map((row) =>
        `| ${row.disclosedAt} | ${row.evidenceId} | ${row.kind} | ${row.metric} | ${row.periodEnd ?? '—'} | ${fmt(row.value, 4)} ${row.unit} | ${row.lagDays} |`),
      '',
      '> 只列已披露条目；披露滞后是研究时点约束，不代表可交易时点。',
    ];
    return {
      ...common,
      status: rows.length > 0 ? 'ok' : 'degraded',
      timeline: rows,
      markdown: clip(rows.length > 0 ? lines.join('\n') : `${lines[0]}\n\n- asOf ${asOf.text} 之前没有可见条目。`),
    };
  }

  if (action === 'overview') {
    const latest = series[series.length - 1] ?? null;
    const filing = latestFiling(snapshot, asOf.ms);
    const gaps = dataGaps(asOf, series, filing, selection.issues);
    const currency = latest?.currency ?? 'CNY';
    const markdown = [
      `# ${profile.name} · 资料卡`,
      '',
      '## 1. 标的与报价时点',
      '',
      '| 字段 | 值 |',
      '| --- | --- |',
      `| 标的 | ${profile.name}（${STOCK_SYMBOL}） |`,
      `| 交易所 / 地区 | ${profile.exchange} / ${profile.region} |`,
      `| 报价币种 | ${currency} |`,
      `| 报价时点（asOf） | ${asOf.text}${asOf.historical ? '（指定历史时点）' : '（快照截止）'} |`,
      '| 数据性质 | 合成快照，非实时、未插值 |',
      `| 最新可见收盘 | ${latest ? `${fmt(latest.close, 2)} ${latest.currency}/股（${latest.date}，${latest.evidenceId}）` : '不可用'} |`,
      '',
      '## 2. 资料缺口与数据滞后',
      '',
      ...gaps.map((gap) => `- **${gap.label}**：${gap.text}`),
      '',
      '## 3. 最新披露',
      '',
      filing
        ? `- 财报期 ${filing.periodEnd}，披露于 ${filing.disclosedAt}，文档 ${filing.docId ?? '—'}，证据 ${filing.evidenceIds.join('、')}`
        : '- 暂无可见财报。',
      '',
      '## 4. 接下来看',
      '',
      '- 财务与 DCF：`financials` / `valuation`',
      '- 风险与来源：`risk` / `evidence` / `report`',
    ].join('\n');
    return {
      ...common,
      status: series.length > 0 ? 'ok' : 'degraded',
      latest,
      seriesCount: series.length,
      filing,
      dataGaps: gaps,
      markdown: clip(markdown),
    };
  }

  if (action === 'evidence') {
    const visible = snapshot.evidence
      .filter((row) => row.entityId === STOCK_ENTITY_ID && visibleAt(row, asOf.ms))
      .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId));
    if (args.evidenceId !== undefined) {
      const row = snapshot.evidence.find((item) => item.evidenceId === args.evidenceId);
      if (!row) {
        fail(CODES.EVIDENCE_NOT_FOUND, `证据不存在: ${args.evidenceId}`, { evidenceId: args.evidenceId });
      }
      if (row.entityId !== STOCK_ENTITY_ID) {
        fail(CODES.EVIDENCE_NOT_STOCK, `证据 ${row.evidenceId} 不属于 ${STOCK_SYMBOL}`, {
          evidenceId: row.evidenceId,
          entityId: row.entityId,
        });
      }
      if (!visibleAt(row, asOf.ms)) {
        fail(CODES.EVIDENCE_NOT_VISIBLE, `证据 ${row.evidenceId} 在 ${asOf.text} 尚未披露`, {
          evidenceId: row.evidenceId,
          disclosedAt: row.disclosedAt,
          asOf: asOf.text,
        });
      }
      const markdown = [
        `# 证据 ${row.evidenceId}`,
        '',
        '| 字段 | 值 |',
        '| --- | --- |',
        `| 标的 | ${profile.name}（${STOCK_SYMBOL}） |`,
        `| 类型 / 指标 | ${row.kind} / ${row.metric} |`,
        `| 期间 | ${row.period?.start ?? '—'} → ${row.period?.end ?? '—'} |`,
        `| 数值 | ${fmt(row.value, 4)} ${row.unit} ${row.currency} |`,
        `| 披露时间 | ${row.disclosedAt} |`,
        `| 版本 | v${row.revision} |`,
        `| 来源 | ${row.source.publisher} / ${row.source.docId} / ${locatorText(row.source.locator)} |`,
      ].join('\n');
      return { ...common, status: 'ok', evidence: row, markdown: clip(markdown) };
    }

    if (visible.length === 0) {
      fail(CODES.STOCK_NO_VISIBLE_DATA, `asOf ${asOf.text} 之前没有该股的可见证据`, { asOf: asOf.text });
    }
    const limited = visible.slice(0, MAX_EVIDENCE_ROWS);
    const lines = [
      `# ${profile.name}（${STOCK_SYMBOL}）· 可见证据`,
      '',
      `- 截止：${asOf.text}；共 ${visible.length} 条，列出 ${limited.length} 条`,
      '',
      '| 证据 ID | 类型 | 指标 | 期间 | 数值 | 披露时间 | 定位 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    ];
    for (const row of limited) {
      lines.push(
        `| ${row.evidenceId} | ${row.kind} | ${row.metric} | ${row.period?.end ?? '—'} | ${fmt(row.value, 4)} ${row.unit} | ${row.disclosedAt} | ${locatorText(row.source.locator)} |`,
      );
    }
    return {
      ...common,
      status: 'ok',
      count: visible.length,
      evidenceIds: limited.map((row) => row.evidenceId),
      markdown: clip(lines.join('\n')),
    };
  }

  if (action === 'financials') {
    const result = runRoute(snapshot, 'earnings', asOf.text, mode);
    const claims = claimsOf(result);
    const blocks = blocksOf(result);
    const status = moduleStatus(result);
    const lines = [
      `# ${profile.name}（${STOCK_SYMBOL}）· 财务`,
      '',
      `- 截止：${asOf.text}（快照 ${snapshot.asOf}）`,
      `- 状态：${status}`,
      blocks.length > 0 ? `- 阻断：${blocks.map((block) => `\`${block.code}\``).join('、')}` : '- 阻断：无',
      '',
    ];
    if (claims.length > 0) {
      lines.push('| 指标 | 数值 | 口径 | 主张 | 来源证据 |', '| --- | --- | --- | --- | --- |');
      for (const claim of claims) {
        lines.push(`| ${claim.label} | ${claim.display} | ${claim.unit} | ${claim.claimId} | ${evidenceCell(claim)} |`);
      }
    } else {
      lines.push('本次截止下没有可发布的基本面结论。');
    }
    if (blocks.length > 0) {
      lines.push('', '## 阻断明细', '');
      for (const block of blocks) lines.push(`- \`${block.code}\`：${block.message}`);
      if (blocks.every((block) => block.code === CODES.LATE_DISCLOSURE)) {
        lines.push('', '> 该截止早于最近一期财报披露时点：属于资料不足的降级，不是计算失败，也不会回显未来披露的数据。');
      }
    }
    return {
      ...common,
      status,
      claims,
      blocks,
      verification: { ok: result.verification.ok, summary: result.verification.summary },
      markdown: clip(lines.join('\n')),
    };
  }

  if (action === 'valuation') {
    const result = runRoute(snapshot, 'valuation', asOf.text, mode);
    const claims = claimsOf(result);
    const blocks = blocksOf(result);
    const status = moduleStatus(result);
    const calculation = result.modules.find(({ moduleId }) => moduleId === 'valuation');
    const perShare = claims.find((claim) => claim.method === 'dcf_per_share') ?? null;
    const lines = [
      `# ${profile.name}（${STOCK_SYMBOL}）· 估值`,
      '',
      `- 截止：${asOf.text}；口径：既有 DCF（合成假设）`,
      `- 状态：${status}`,
      perShare ? `- 每股内在价值：**${perShare.display}**` : '- 每股内在价值：未发布（见阻断）',
      '',
    ];
    if (claims.length > 0) {
      lines.push('| 指标 | 数值 | 主张 | 来源证据 |', '| --- | --- | --- | --- |');
      for (const claim of claims) lines.push(`| ${claim.label} | ${claim.display} | ${claim.claimId} | ${evidenceCell(claim)} |`);
      const { assumptions, sensitivity } = calculation;
      lines.push('', '## 估值假设', '', ...assumptions.map((item) => `- ${item}`));
      const price = calculation.inputs.find(({ metric }) => metric === (snapshot.modules?.valuation?.priceMetric ?? 'price'));
      if (price) lines.push(`- 参考报价期间 ${price.period?.end}，披露时间 ${price.disclosedAt}，证据 ${price.evidenceId}。`);
      if (sensitivity) {
        const percent = (value) => `${fmt(value * 100)}%`;
        lines.push('', '## 折现率 × 永续增长率（元／股）', '',
          `| WACC / g | ${sensitivity.gSteps.map(percent).join(' | ')} |`, '| --- | ---: | ---: | ---: |');
        for (const { wacc, cells } of sensitivity.grid) {
          lines.push(`| ${percent(wacc)} | ${cells.map((cell) => cell.usable ? fmt(cell.perShare) : '不可用').join(' | ')} |`);
        }
      }
    }
    if (blocks.length > 0) {
      lines.push('', '## 阻断明细', '');
      for (const block of blocks) lines.push(`- \`${block.code}\`：${block.message}`);
      lines.push('', '> 该截止下缺少股本/净债务/基准价等必需证据时，DCF 不发布而不是猜参数。');
    }
    lines.push('', '> 估值为假设驱动的合成演示，不是投资评级。');
    return {
      ...common,
      status,
      claims,
      blocks,
      perShare,
      verification: { ok: result.verification.ok, summary: result.verification.summary },
      markdown: clip(lines.join('\n')),
    };
  }

  // report：按真实决策顺序组织（标的/时点 → 缺口 → 财务与假设 → 风险 → 来源）
  const result = runRoute(snapshot, 'equity', asOf.text, mode);
  const claims = claimsOf(result);
  const blocks = blocksOf(result);
  const status = moduleStatus(result);
  const latest = series[series.length - 1] ?? null;
  const filing = latestFiling(snapshot, asOf.ms);
  const gaps = dataGaps(asOf, series, filing, selection.issues);
  const riskSummary = buildStockRisk(selection, asOf);
  const valuationModule = result.modules.find((module) => module.moduleId === 'valuation');
  const model = snapshot.modules?.valuation ?? {};
  const upside = claims.find((claim) => claim.method === 'dcf_upside') ?? null;
  const terminal = claims.find((claim) => claim.method === 'dcf_terminal_share') ?? null;
  const perShare = claims.find((claim) => claim.method === 'dcf_per_share') ?? null;
  const financials = claims.filter((claim) => claim.moduleId === 'fundamentals');
  const valuationClaims = claims.filter((claim) => claim.moduleId === 'valuation');

  const risks = [];
  if (terminal && terminal.value > 0.7) {
    risks.push({ id: 'terminal-share', label: '终值占比', text: `终值占企业价值 ${terminal.display}，对 WACC 与永续增长高度敏感` });
  }
  if (upside) {
    risks.push({
      id: 'valuation-gap',
      label: '估值差',
      text: `每股情景值与 DCF 参考报价相差 ${upside.display}。参考报价与收盘走势和可成交报价口径不同。`,
    });
  }
  risks.push({ id: 'single-name', label: '样本', text: '单一合成标的，无同业对比、无组合约束，不能直接外推到真实标的' });
  risks.push({ id: 'liquidity', label: '流动性', text: '成交量与盘口不可用，无法估计冲击成本与可交易规模' });
  if (riskSummary.drawdown) {
    const dd = riskSummary.drawdown;
    risks.push({
      id: 'observed-drawdown', label: '已观测收盘最大回撤',
      text: `${fmt(dd.change * 100)}%（${dd.from} 至 ${dd.to}，${dd.evidenceIds.join('、')}）。详细压力情景用 risk 查询。`,
    });
  }
  for (const block of blocks) {
    risks.push({ id: `block-${block.code}`, label: '阻断', text: `${block.code}（${block.moduleId}）：${block.message}` });
  }
  if (blocks.length === 0) {
    risks.push({ id: 'counter-evidence', label: '反面证据', text: '本轮没有反向假设检验；仅验证了引用与重算一致性，未做情景反转' });
  }

  const summary = {
    status,
    modules: result.modules.map((module) => ({
      moduleId: module.moduleId,
      status: module.status,
      claims: module.claims.length,
      blocks: module.blocks.map((block) => block.code),
    })),
    claims,
    blocks,
    verification: { ok: result.verification.ok, summary: result.verification.summary },
    latestClose: latest,
    evidenceIds: result.evidenceIds,
    dataGaps: gaps,
    riskSummary,
    risks,
  };

  const assumptionRows = [
    ['WACC', model.wacc !== undefined ? `${fmt(model.wacc * 100, 2)}%` : '未声明', 'modules.valuation（合成输入）'],
    ['永续增长 g', model.g !== undefined ? `${fmt(model.g * 100, 2)}%` : '未声明', 'modules.valuation（合成输入）'],
    ['预测期', Array.isArray(model.forecast) ? `${model.forecast[0]?.year ?? '—'}–${model.forecast.at(-1)?.year ?? '—'}` : '未声明', '合成预测曲线'],
    ['净债务', netDebtText(snapshot, asOf.ms), '见来源证据'],
    ['总股本', sharesText(snapshot, asOf.ms), '见来源证据'],
  ];

  const lines = [
    `# ${profile.name}（${STOCK_SYMBOL}）· 决策用研究摘要`,
    '',
    `- 状态：${status}；独立复核：${result.verification.ok ? '通过' : '未通过'}；数据：合成快照，**非实时**`,
    '',
    '## 1. 标的与报价时点',
    '',
    '| 字段 | 值 |',
    '| --- | --- |',
    `| 标的 | ${profile.name}（${STOCK_SYMBOL}） |`,
    `| 交易所 / 地区 | ${profile.exchange} / ${profile.region} |`,
    `| 币种 | ${latest?.currency ?? 'CNY'} |`,
    `| 报价时点 | ${asOf.text}${asOf.historical ? '（指定历史时点）' : '（快照截止）'} |`,
    `| 最新可见收盘 | ${latest ? `${fmt(latest.close, 2)} ${latest.currency}/股（${latest.date}）` : '不可用'} |`,
    '',
    '## 2. 资料缺口与数据滞后',
    '',
    ...gaps.map((gap) => `- **${gap.label}**：${gap.text}`),
    `- **主张状态**：可发布 ${claims.length} 条，阻断 ${blocks.length} 条${blocks.length > 0 ? `（${[...new Set(blocks.map((block) => block.code))].join('、')}）` : ''}`,
    '',
    '## 3. 关键财务与 DCF 假设',
    '',
    '### 3.1 财务（已过独立复核）',
    '',
  ];
  if (financials.length === 0) {
    lines.push('本次截止下财务建议被阻断，不发布同比/利润率。');
  } else {
    lines.push('| 指标 | 数值 | 来源证据 |', '| --- | --- | --- |');
    for (const claim of financials) lines.push(`| ${claim.label} | ${claim.display} | ${evidenceCell(claim)} |`);
  }
  lines.push('', '### 3.2 DCF 结果', '');
  if (valuationClaims.length === 0) {
    lines.push('本次截止下 DCF 被阻断，不发布每股价值。');
  } else {
    lines.push('| 指标 | 数值 | 来源证据 |', '| --- | --- | --- |');
    for (const claim of valuationClaims) lines.push(`| ${claim.label} | ${claim.display} | ${evidenceCell(claim)} |`);
  }
  lines.push('', '### 3.3 估值假设', '', '| 假设 | 值 | 说明 |', '| --- | --- | --- |');
  for (const [name, value, note] of assumptionRows) lines.push(`| ${name} | ${value} | ${note} |`);
  lines.push('', '## 4. 风险与反面证据', '');
  for (const risk of risks) lines.push(`- **${risk.label}**：${risk.text}`);
  lines.push('', '## 5. 可回查来源', '');
  lines.push('| 证据 | 指标 | 期间 | 披露时间 | 定位 |', '| --- | --- | --- | --- | --- |');
  const sourceRows = snapshot.evidence
    .filter((row) => row.entityId === STOCK_ENTITY_ID && visibleAt(row, asOf.ms))
    .filter((row) => result.evidenceIds.includes(row.evidenceId))
    .slice(0, 8);
  for (const row of sourceRows) {
    lines.push(`| ${row.evidenceId} | ${row.metric} | ${row.period?.end ?? '—'} | ${row.disclosedAt} | ${locatorText(row.source.locator)} |`);
  }
  if (sourceRows.length === 0) lines.push('| — | — | — | — | — |');
  lines.push('', '> 描述性与估值性结果，不构成统计显著、因果结论或投资评级；合成数据，不对外发布。');

  return {
    ...common,
    status,
    claims,
    blocks,
    summary,
    risks,
    dataGaps: gaps,
    markdown: clip(lines.join('\n')),
    reportStatus: result.verification.ok ? 'verified-demo' : 'blocked',
  };
}

function riskMarkdown(profile, risk) {
  const lines = [
    `# ${profile.name}（${STOCK_SYMBOL}）· 风险检查`, '',
    `研究截止 ${risk.asOf}。合成数据，执行可用性为未验证。`, '',
  ];
  const { quote, drawdown, worstInterval } = risk;
  if (quote) {
    lines.push(
      `收盘 ${fmt(quote.value)} ${quote.currency}/股。观测 ${quote.observedAt}，披露 ${quote.disclosedAt}，观测距研究截止 ${fmt(quote.ageMinutes, 1)} 分钟，发布滞后 ${fmt(quote.publicationLagMinutes, 1)} 分钟。证据 ${quote.evidenceId}。`,
      '', `收盘序列共 ${risk.observations} 个可见观测点。`,
    );
    for (const [label, value] of [['已观测最大回撤', drawdown], ['最低相邻观测区间变动', worstInterval]]) {
      if (value) lines.push(`- ${label} ${fmt(value.change * 100)}%（${value.from} 至 ${value.to}，${value.evidenceIds.join('、')}）。`);
    }
    if (!drawdown) lines.push('- 至少两个观测点才能计算区间风险。');
    const position = risk.position
      ? `假设持有 ${fmt(risk.position.shares, 0)} 股，按该收盘标记金额 ${fmt(risk.position.markedValue)} ${quote.currency}。`
      : '按每股展示价格压力。';
    const table = risk.position ? ' | 情景总损失 |' : '';
    lines.push(
      '', '## 价格压力情景', '', position, '',
      `| 假设跌幅 | 情景价格（${quote.currency}／股） | 损失（${quote.currency}／股） |${table}`,
      `| --- | ---: | ---: |${risk.position ? ' ---: |' : ''}`,
      ...risk.scenarios.map(({ dropPercent, price, lossPerShare, positionLoss }) =>
        `| ${dropPercent}% | ${fmt(price)} | ${fmt(lossPerShare)} |${risk.position ? ` ${fmt(positionLoss)} ${quote.currency} |` : ''}`),
      '', '情景是对最新收盘的线性重估。序列只有离散收盘点，无法衡量盘中、跳空、费用和滑点。',
    );
  } else {
    lines.push('没有通过检查的收盘序列。回撤和情景价格均暂停。');
    for (const issue of risk.issues) lines.push(`- ${issue.code} ${issue.date ?? ''} ${issue.evidenceIds?.join('、') ?? ''}`);
  }
  lines.push('', '## 实盘前仍待核对', '', ...risk.readiness.checks.map(({ label, need }) => `- **${label}**。 ${need}`));
  return lines.join('\n');
}

function netDebtText(snapshot, asOfMs) {
  const row = snapshot.evidence
    .filter((item) => item.entityId === STOCK_ENTITY_ID && item.metric === 'netDebt' && visibleAt(item, asOfMs))
    .sort((a, b) => (b.period?.end ?? '').localeCompare(a.period?.end ?? ''))[0];
  return row ? `${fmt(row.value, 2)} ${row.currency}（${row.evidenceId}）` : '不可用（未披露或截止前不可见）';
}

function sharesText(snapshot, asOfMs) {
  const row = snapshot.evidence
    .filter((item) => item.entityId === STOCK_ENTITY_ID && item.metric === 'shares' && visibleAt(item, asOfMs))
    .sort((a, b) => (b.period?.end ?? '').localeCompare(a.period?.end ?? ''))[0];
  return row ? `${fmt(row.value, 0)} 股（${row.evidenceId}）` : '不可用（未披露或截止前不可见）';
}
