// 独立验证器。原则：
//   1) 一切数值以「快照」为准重算，不采信 claim.inputs[].value 或 claim.meta；
//   2) 输入声明（value 与 valueCaptured）必须与快照逐字段一致，含 metric/unit/currency/revision/期间；
//   3) 每种方法都有最低证据规格，删引用或改引用目标都会失败；
//   4) DCF 预测曲线/WACC/g、组合持仓/冲击这类「非证据假设」绑定到快照 modules 字段复核；
//   5) 量化收益允许晚于决策时点，但不得晚于顶层 asOf；聚合只认已通过核验的分期。
import { CODES } from './errors.mjs';
import { createEvidenceStore, assertConcreteCitation, selectRevision } from './evidence.mjs';
import { parseInstant, addDaysPlain } from './time.mjs';

const REL_TOL = 1e-12;
const ABS_TOL = 1e-9;

function closeEnough(actual, expected) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  const diff = Math.abs(actual - expected);
  return diff <= ABS_TOL || diff / Math.max(Math.abs(expected), ABS_TOL) <= REL_TOL;
}

function dcfFrom({ forecast, wacc, g, netDebt, shares }) {
  let pv = 0;
  for (let t = 1; t <= forecast.length; t += 1) pv += forecast[t - 1].fcff / (1 + wacc) ** t;
  const tv = (forecast[forecast.length - 1].fcff * (1 + g)) / (wacc - g);
  const pvTv = tv / (1 + wacc) ** forecast.length;
  const ev = pv + pvTv;
  const equity = ev - netDebt;
  return { pv, tv, pvTv, ev, equity, perShare: equity / shares, tvShare: pvTv / ev };
}

export function verifyResult({ result, snapshot, reportText }) {
  const store = createEvidenceStore(snapshot);
  const asOfMs = parseInstant(snapshot.asOf, 'asOf').ms;
  const checks = [];
  const claims = [];
  for (const module of result.modules) for (const claim of module.claims) claims.push(claim);

  const entries = new Map(snapshot.evidence.map((row) => [row.evidenceId, row]));
  const fail = (claim, code, message, extra = {}) => {
    checks.push({
      claimId: claim.claimId,
      moduleId: claim.moduleId,
      method: claim.method,
      status: 'fail',
      code,
      message,
      ...extra,
    });
    return null;
  };
  const pass = (claim, extra = {}) => {
    checks.push({
      claimId: claim.claimId,
      moduleId: claim.moduleId,
      method: claim.method,
      status: 'pass',
      code: null,
      message: '引用完整、口径一致、独立重算通过',
      ...extra,
    });
  };

  // 量化分期核验结果，供聚合使用（聚合只认通过核验的分期）。
  const verifiedPeriods = [];
  const seenPeriodClaim = new Map();
  const citedIds = new Set();

  for (const claim of claims) {
    const decisionMs = parseInstant(claim.decisionAt, 'claim.decisionAt').ms;
    if (decisionMs > asOfMs) {
      fail(claim, CODES.ASOF_VIOLATION, '主张的决策时点晚于快照截止时间');
      if (claim.method === 'quant_period_return') seenPeriodClaim.set(claim.claimId, false);
      continue;
    }
    if (!Number.isFinite(claim.value)) {
      fail(claim, CODES.VERIFY_VALUE_MISMATCH, '主张数值不是有限数，拒绝发布');
      if (claim.method === 'quant_period_return') seenPeriodClaim.set(claim.claimId, false);
      continue;
    }

    // ---------- A. 引用完整性与口径 ----------
    let citationProblem = false;
    const resolved = [];
    for (const input of claim.inputs ?? []) {
      if (!assertConcreteCitation(input.evidenceId)) {
        fail(claim, CODES.VERIFY_WHOLE_TABLE_CITATION, `引用不是具体证据：${String(input.evidenceId)}`);
        citationProblem = true;
        continue;
      }
      const entry = entries.get(input.evidenceId);
      if (!entry) {
        fail(claim, CODES.VERIFY_MISSING_CITATION, `引用了快照中不存在的证据：${input.evidenceId}`, {
          evidenceId: input.evidenceId,
        });
        citationProblem = true;
        continue;
      }
      citedIds.add(input.evidenceId);
      if (claim.method !== 'quant_period_return' && parseInstant(entry.disclosedAt).ms > decisionMs) {
        fail(claim, CODES.LATE_DISCLOSURE, `证据晚于主张决策时点：${input.evidenceId}`);
        citationProblem = true;
      }
      // 声明值（两个字段都查）必须与快照一致
      for (const field of ['value', 'valueCaptured']) {
        if (input[field] !== undefined && !closeEnough(input[field], entry.value)) {
          fail(
            claim,
            CODES.VERIFY_TAMPERED_INPUT,
            `引用声明与快照不一致：${input.evidenceId}.${field}=${input[field]}，快照=${entry.value}`,
            { evidenceId: input.evidenceId, field, declared: input[field], actual: entry.value },
          );
          citationProblem = true;
        }
      }
      // 关键口径也要对得上，否则改单位/币种/期间就能混过
      for (const field of ['metric', 'unit', 'currency', 'revision']) {
        if (input[field] !== undefined && input[field] !== entry[field]) {
          fail(
            claim,
            CODES.VERIFY_TAMPERED_INPUT,
            `引用口径与快照不一致：${input.evidenceId}.${field}=${input[field]}，快照=${entry[field]}`,
            { evidenceId: input.evidenceId, field, declared: input[field], actual: entry[field] },
          );
          citationProblem = true;
        }
      }
      if (input.period?.end !== undefined && input.period.end !== entry.period?.end) {
        fail(claim, CODES.VERIFY_TAMPERED_INPUT, `引用期间与快照不一致：${input.evidenceId}`, {
          evidenceId: input.evidenceId,
          declared: input.period.end,
          actual: entry.period?.end,
        });
        citationProblem = true;
      }
      resolved.push({ declared: input, entry });
    }
    if (citationProblem) {
      if (claim.method === 'quant_period_return') seenPeriodClaim.set(claim.claimId, false);
      continue;
    }

    // ---------- B. 方法级重算 ----------
    const outcome = recompute(claim, { resolved, snapshot, store, asOfMs, verifiedPeriods });
    if (outcome.error) {
      fail(claim, outcome.error.code, outcome.error.message, outcome.error.extra ?? {});
      if (claim.method === 'quant_period_return') seenPeriodClaim.set(claim.claimId, false);
      continue;
    }
    if (!closeEnough(claim.value, outcome.value)) {
      fail(
        claim,
        CODES.VERIFY_VALUE_MISMATCH,
        `重算不一致：主张 ${claim.value}，独立重算 ${outcome.value}`,
        { declared: claim.value, recomputed: outcome.value },
      );
      if (claim.method === 'quant_period_return') seenPeriodClaim.set(claim.claimId, false);
      continue;
    }
    if (claim.method === 'quant_period_return') {
      seenPeriodClaim.set(claim.claimId, true);
      verifiedPeriods.push({ claim, period: outcome.period });
    }
    pass(claim, { recomputed: outcome.value });
  }

  // ---------- C. 报告可溯源 ----------
  if (typeof reportText === 'string') {
    for (const evidenceId of citedIds) {
      if (!reportText.includes(evidenceId)) {
        checks.push({
          claimId: null,
          moduleId: 'report',
          method: 'traceability',
          status: 'fail',
          code: CODES.VERIFY_REPORT_MISSING_CITATION,
          message: `报告正文缺少证据 ID：${evidenceId}`,
          evidenceId,
        });
      }
    }
  }

  const failed = checks.filter((check) => check.status === 'fail');
  return {
    ok: failed.length === 0,
    checks,
    failures: failed,
    citedEvidenceIds: [...citedIds].sort(),
    summary: {
      claims: claims.length,
      passed: checks.filter((check) => check.status === 'pass').length,
      failed: failed.length,
      periodsPassed: verifiedPeriods.length,
    },
  };
}

/** 证据规格：每种方法最低需要哪些证据。 */
function requireMetrics(resolved, metrics) {
  const got = new Set(resolved.map((ref) => ref.entry.metric));
  const missing = metrics.filter((metric) => !got.has(metric));
  return missing;
}

function assumptionError(message) {
  return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: `假设与快照不一致：${message}` } };
}

/** 按方法名独立重算。绝不复用业务模块函数。 */
function recompute(claim, ctx) {
  const { resolved, snapshot, store, asOfMs, verifiedPeriods } = ctx;
  const value = (index) => resolved[index]?.entry.value;
  const params = claim.parameters ?? {};
  const meta = claim.meta ?? {};

  switch (claim.method) {
    case 'yoy': {
      if (resolved.length !== 2) {
        return { error: { code: CODES.VERIFY_MISSING_CITATION, message: '同比必须有 2 条证据' } };
      }
      const [a, b] = resolved.map((ref) => ref.entry);
      if (a.metric !== b.metric) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '同比两期指标不同' } };
      }
      if (a.currency !== b.currency || a.unit !== b.unit) {
        return { error: { code: CODES.CURRENCY_MISMATCH, message: '同比两期币种/单位不同' } };
      }
      return { value: (a.value - b.value) / Math.abs(b.value) };
    }
    case 'ratio': {
      if (resolved.length !== 2) {
        return { error: { code: CODES.VERIFY_MISSING_CITATION, message: '比率必须有 2 条证据' } };
      }
      const [a, b] = resolved.map((ref) => ref.entry);
      if (a.entityId !== b.entityId || a.currency !== b.currency || a.unit !== b.unit ||
          a.period?.end !== b.period?.end || a.metric !== params.numerator || b.metric !== params.denominator) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '比率引用的指标、主体、期间或口径不符' } };
      }
      return { value: value(0) / value(1) };
    }
    case 'dcf_enterprise_value':
    case 'dcf_equity_value':
    case 'dcf_per_share':
    case 'dcf_upside':
    case 'dcf_terminal_share': {
      // 假设必须与快照 modules.valuation 一致（防止只改 meta 蒙过重算）
      const config = snapshot.modules?.valuation;
      if (!config) return assumptionError('快照缺少 modules.valuation');
      if (meta.wacc !== config.wacc) return assumptionError(`wacc ${meta.wacc} ≠ 快照 ${config.wacc}`);
      if (meta.g !== config.g) return assumptionError(`g ${meta.g} ≠ 快照 ${config.g}`);
      const configForecast = config.forecast ?? [];
      if (!Array.isArray(meta.forecast) || meta.forecast.length !== configForecast.length) {
        return assumptionError('预测期长度与快照不一致');
      }
      for (let index = 0; index < configForecast.length; index += 1) {
        if (meta.forecast[index]?.fcff !== configForecast[index].fcff) {
          return assumptionError(`预测第 ${index + 1} 期 FCFF 与快照不一致`);
        }
      }

      const required = {
        dcf_equity_value: ['netDebt'],
        dcf_per_share: ['netDebt', 'shares'],
        dcf_upside: ['price', 'netDebt', 'shares'],
        dcf_enterprise_value: [],
        dcf_terminal_share: [],
      }[claim.method];
      const missing = requireMetrics(resolved, required);
      if (missing.length > 0) {
        return { error: { code: CODES.VERIFY_MISSING_CITATION, message: `缺少必需证据：${missing.join(', ')}` } };
      }
      const pick = (metric) => resolved.find((ref) => ref.entry.metric === metric)?.entry.value;
      if (required.includes('netDebt') && meta.netDebt !== pick('netDebt')) {
        return assumptionError('净债务与引用证据不一致');
      }
      if (required.includes('shares') && meta.shares !== pick('shares')) {
        return assumptionError('股数与引用证据不一致');
      }
      if (required.includes('price') && meta.price !== pick('price')) {
        return assumptionError('价格与引用证据不一致');
      }
      const numbers = dcfFrom({
        forecast: configForecast,
        wacc: config.wacc,
        g: config.g,
        netDebt: pick('netDebt') ?? meta.netDebt,
        shares: pick('shares') ?? meta.shares,
      });
      if (!Number.isFinite(numbers.ev)) {
        return { error: { code: CODES.NON_FINITE_OUTPUT, message: '重算出现非有限值' } };
      }
      const map = {
        dcf_enterprise_value: numbers.ev,
        dcf_equity_value: numbers.equity,
        dcf_per_share: numbers.perShare,
        dcf_upside: numbers.perShare / (pick('price') ?? meta.price) - 1,
        dcf_terminal_share: numbers.tvShare,
      };
      return { value: map[claim.method] };
    }
    case 'macro_value': {
      if (resolved.length !== 1) {
        return { error: { code: CODES.VERIFY_MISSING_CITATION, message: '宏观主张必须有且仅有 1 条证据' } };
      }
      const entry = resolved[0].entry;
      const period = params.periodEnd;
      if (!period) {
        return { error: { code: CODES.MACRO_PERIOD_REQUIRED, message: '宏观主张缺少 periodEnd，无法按期核对' } };
      }
      if (entry.period?.end !== period) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '宏观证据期间与主张期间不一致' } };
      }
      const at = parseInstant(claim.decisionAt, 'claim.decisionAt');
      if (at.ms > asOfMs) {
        return { error: { code: CODES.ASOF_VIOLATION, message: '宏观决策时点晚于 asOf' } };
      }
      // 同一观测期内，必须是当时可见的最高版本
      const selected = macroVintage(store, entry, period, at);
      if (!selected.ok) return { error: selected.block };
      if (entry.revision !== selected.entry.revision || entry.value !== selected.entry.value) {
        return {
          error: {
            code: CODES.VERIFY_VALUE_MISMATCH,
            message: `宏观主张用了非当时最高版本 v${entry.revision}（应为 v${selected.entry.revision}）`,
          },
        };
      }
      return { value: entry.value };
    }
    case 'macro_replay': {
      if (resolved.length !== 2) {
        return { error: { code: CODES.VERIFY_MISSING_CITATION, message: '回放必须有 2 条证据' } };
      }
      const [before, after] = resolved.map((ref) => ref.entry);
      if (before.period?.end !== after.period?.end) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '回放跨越了不同观测期' } };
      }
      if (params.periodEnd !== before.period?.end) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '回放期间与主张参数不一致' } };
      }
      const beforeAt = parseInstant(params.beforeDecision, 'macro.beforeDecision');
      const afterAt = parseInstant(params.afterDecision, 'macro.afterDecision');
      if (beforeAt.ms > afterAt.ms || afterAt.ms > asOfMs || afterAt.ms !== parseInstant(claim.decisionAt).ms ||
          before.entityId !== after.entityId || before.metric !== after.metric) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '宏观回放的标的或时点不符' } };
      }
      for (const [row, at] of [[before, beforeAt], [after, afterAt]]) {
        const selected = macroVintage(store, row, params.periodEnd, at);
        if (!selected.ok) return { error: selected.block };
        if (row.revision !== selected.entry.revision || row.value !== selected.entry.value ||
            parseInstant(row.disclosedAt).ms > at.ms) {
          return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '宏观回放引用了时点内未采用的版本' } };
        }
      }
      return { value: after.value - before.value };
    }
    case 'quant_period_return': {
      const lookback = params.lookback;
      if (!Number.isInteger(lookback) || lookback < 1) {
        return { error: { code: CODES.SCHEMA_INVALID, message: '缺少合法 lookback，无法重算信号' } };
      }
      if (resolved.length !== lookback + 2) {
        return {
          error: {
            code: CODES.VERIFY_MISSING_CITATION,
            message: `量化主张需要 ${lookback + 2} 条证据（窗口 ${lookback} + 进入 + 评估），实得 ${resolved.length}`,
          },
        };
      }
      const window = resolved.slice(0, lookback).map((ref) => ref.entry);
      const entry = resolved[lookback].entry;
      const exit = resolved[lookback + 1].entry;
      const config = snapshot.modules?.quant;
      if (!config || lookback !== (config.lookback ?? 5) ||
          params.holdingDays !== (config.holdingDays ?? 20) || params.costBps !== (config.costBps ?? 10) ||
          [entry, exit, ...window].some((row) => row.kind !== 'price' || row.entityId !== config.entityId ||
            row.metric !== (config.metric ?? 'close') || row.unit !== entry.unit ||
            row.currency !== entry.currency || !(row.value > 0))) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '量化参数或价格序列与快照配置不符' } };
      }

      // 信号窗口日期必须与参数一致，且不含未来
      const dates = window.map((row) => row.period?.end);
      if (dates.some((date, i) => !date || (i > 0 && date <= dates[i - 1])) ||
          JSON.stringify(dates) !== JSON.stringify(params.signalWindowDates)) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '信号窗口日期与参数不一致' } };
      }
      const decisionMs = parseInstant(claim.decisionAt, 'claim.decisionAt').ms;
      if (!(config.decisionDates ?? []).some((date) => parseInstant(date).ms === decisionMs)) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '量化决策时点未列在快照中' } };
      }
      for (const row of window) {
        if (parseInstant(row.disclosedAt).ms > decisionMs) {
          return { error: { code: CODES.QUANT_LOOKAHEAD, message: `信号窗口含决策后才披露的数据：${row.evidenceId}` } };
        }
        if (observationEnd(row) > decisionMs) {
          return { error: { code: CODES.QUANT_LOOKAHEAD, message: `信号窗口含决策时尚未结束的观测：${row.evidenceId}` } };
        }
      }
      // 进入必须在决策之后；评估必须在进入之后
      if (parseInstant(entry.disclosedAt).ms <= decisionMs) {
        return { error: { code: CODES.QUANT_PRICE_NOT_POSITIVE, message: '进入收盘不晚于决策时点（可执行性偏差）' } };
      }
      if (parseInstant(exit.disclosedAt).ms <= parseInstant(entry.disclosedAt).ms) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '评估收盘不晚于进入收盘' } };
      }
      if (entry.revision !== 1 || exit.revision !== 1 || observationEnd(entry) <= decisionMs ||
          observationEnd(exit) <= observationEnd(entry) || observationEnd(exit) > asOfMs ||
          observationEnd(entry) > asOfMs) {
        return { error: { code: CODES.VERIFY_TAMPERED_INPUT, message: '量化进入与评估必须使用时限内已结束观测的初值' } };
      }
      const target = addDaysPlain(entry.period.end, params.holdingDays);
      if (exit.period.end < target) {
        return { error: { code: CODES.QUANT_INCOMPLETE_WINDOW, message: `评估日晚于目标日 ${target} 之前` } };
      }
      // 收益数据必须在 asOf 之前可见
      for (const row of [entry, exit]) {
        if (parseInstant(row.disclosedAt).ms > asOfMs) {
          return { error: { code: CODES.QUANT_RETURN_AFTER_ASOF, message: `收益数据晚于 asOf：${row.evidenceId}` } };
        }
      }
      const momentum = window[window.length - 1].value / window[0].value - 1;
      const signal = momentum >= 0 ? 1 : -1;
      const gross = signal * (exit.value / entry.value - 1);
      const net = gross - (params.costBps / 10000) * 2;
      return {
        value: net,
        period: {
          entryDate: entry.period.end,
          exitDate: exit.period.end,
          net,
        },
      };
    }
    case 'quant_mean_return':
    case 'quant_hit_rate':
    case 'quant_max_drawdown': {
      const nets = verifiedPeriods.map((row) => row.period.net);
      if (nets.length === 0) {
        return { error: { code: CODES.QUANT_AGGREGATE_BLOCKED, message: '没有通过核验的分期，不得发布聚合' } };
      }
      if (params.sample !== nets.length) {
        return {
          error: {
            code: CODES.QUANT_AGGREGATE_BLOCKED,
            message: `聚合样本数 ${params.sample} 与已核验分期 ${nets.length} 不一致`,
          },
        };
      }
      if (claim.method === 'quant_mean_return') {
        return { value: nets.reduce((a, b) => a + b, 0) / nets.length };
      }
      if (claim.method === 'quant_hit_rate') {
        return { value: nets.filter((net) => net > 0).length / nets.length };
      }
      // 最大回撤：只用按时序不重叠的窗口
      const ordered = [...verifiedPeriods].sort((a, b) => a.period.entryDate.localeCompare(b.period.entryDate));
      const selected = [];
      let lastExit = '';
      for (const row of ordered) {
        if (row.period.entryDate >= lastExit) {
          selected.push(row);
          lastExit = row.period.exitDate;
        }
      }
      if (selected.length < 2) {
        return { error: { code: CODES.QUANT_AGGREGATE_BLOCKED, message: '不重叠窗口不足 2 段，不得发布最大回撤' } };
      }
      if (params.sample !== selected.length) {
        return {
          error: {
            code: CODES.QUANT_AGGREGATE_BLOCKED,
            message: `回撤样本数 ${params.sample} 与不重叠窗口 ${selected.length} 不一致`,
          },
        };
      }
      let equity = 1;
      let peak = 1;
      let drawdown = 0;
      for (const row of selected) {
        equity *= 1 + row.period.net;
        peak = Math.max(peak, equity);
        drawdown = Math.min(drawdown, equity / peak - 1);
      }
      return { value: drawdown };
    }
    case 'portfolio_impact':
    case 'portfolio_contribution':
    case 'portfolio_active_impact': {
      const config = snapshot.modules?.portfolio;
      if (!config) return assumptionError('快照缺少 modules.portfolio');
      const scenarioId = params.scenarioId ?? claim.claimId?.split('-')[2];
      const scenario = (config.scenarios ?? []).find((item) => item.scenarioId === scenarioId);
      if (!scenario) return assumptionError(`快照中没有情景 ${scenarioId}`);
      // 组合层指标：只有声明了 holdings 的主张才需要复核条数与权重；
      // 逐资产贡献主张按资产单独核对（见下），不要求整张持仓表。
      if (Array.isArray(meta.holdings)) {
        if (meta.holdings.length !== config.holdings.length) {
          return assumptionError('持仓条数与快照不一致');
        }
        for (const row of config.holdings) {
          const mine = meta.holdings.find((item) => item.assetId === row.assetId);
          if (!mine || mine.weight !== row.weight) {
            return assumptionError(`持仓权重与快照不一致：${row.assetId}`);
          }
        }
      }

      if (claim.method === 'portfolio_contribution') {
        const assetId = params.assetId;
        const shock = (scenario.shocks ?? []).find((item) => item.assetId === assetId);
        if (!shock) return assumptionError(`情景缺少资产冲击：${assetId}`);
        const holding = config.holdings.find((item) => item.assetId === assetId);
        if (!holding) return assumptionError(`快照持仓缺少资产：${assetId}`);
        if (meta.weight !== holding.weight || meta.shock !== shock.shock) {
          return assumptionError(`贡献参数与快照不一致：${assetId}`);
        }
        return { value: holding.weight * shock.shock };
      }

      const shockMap = new Map((scenario.shocks ?? []).map((row) => [row.assetId, row.shock]));
      for (const row of config.holdings) {
        if (!shockMap.has(row.assetId)) {
          return { error: { code: CODES.PORTFOLIO_MISSING_SHOCK, message: `情景缺少冲击：${row.assetId}` } };
        }
      }
      if (claim.method === 'portfolio_impact') {
        return {
          value: config.holdings.reduce((sum, row) => sum + row.weight * shockMap.get(row.assetId), 0),
        };
      }
      const benchmark = config.benchmark ?? [];
      if (benchmark.length === 0) {
        return { error: { code: CODES.PORTFOLIO_BENCHMARK_MISMATCH, message: '快照没有基准，不得发布主动损益' } };
      }
      return {
        value: config.holdings.reduce(
          (sum, row) =>
            sum +
            (row.weight - (benchmark.find((item) => item.assetId === row.assetId)?.weight ?? 0)) *
              shockMap.get(row.assetId),
          0,
        ),
      };
    }
    default:
      return { error: { code: CODES.VERIFY_UNKNOWN_CLAIM_METHOD, message: `未登记的重算方法：${claim.method}` } };
  }
}

/** 同一 (kind, entityId, metric) 的整组证据（用于复核版本选择）。 */
function macroVintage(store, entry, period, at) {
  return selectRevision(store, {
    kind: 'macro', entityId: entry.entityId, metric: entry.metric,
    decisionAtMs: at.ms, decisionAtText: at.text,
    filter: (row) => row.period?.end === period,
  });
}

function observationEnd(row) {
  return parseInstant(row.observedAt ?? `${row.period.end}T23:59:59Z`).ms;
}
