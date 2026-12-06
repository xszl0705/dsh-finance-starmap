import { createEvidenceStore, selectRevision } from './evidence.mjs';
import { parseInstant } from './time.mjs';

const MINUTE = 60_000;
const DOWNSIDE = Object.freeze([10, 20, 30]);
const LIMITS = Object.freeze([
  { code: 'SYNTHETIC_ONLY', label: '真实标的与行情', need: '用正式交易所代码和报价源确认标的、币种、交易状态与行情延迟。' },
  { code: 'LIQUIDITY_UNAVAILABLE', label: '流动性与执行', need: '补盘口买卖价、价差、成交量和停复牌。当前不能估计成交价、滑点或可成交规模。' },
  { code: 'CORPORATE_ACTIONS_UNAVAILABLE', label: '公司行为与价格口径', need: '核对分红、拆并股、复权和交易日历。当前回撤只描述给出的原始收盘点。' },
  { code: 'POSITION_CONTEXT_UNAVAILABLE', label: '持仓与集中度', need: '按投资者实际的可投资资产和已有暴露核算单股、行业和币种集中度。' },
  { code: 'COSTS_UNAVAILABLE', label: '费用与汇率', need: '补实际券商费率、适用税费和汇率。压力损失只按标的价格重新计量。' },
  { code: 'EVENT_CHECK_PENDING', label: '公告与反面证据', need: '核对最新公告、业绩预告和重大事项，记录足以推翻研究假设的证据。' },
]);

function marketTime(row) {
  return row.observedAt ? parseInstant(row.observedAt).ms : null;
}

/** 同一观测日只取一个可见版本。收盘必须有明确观测时刻，且先观测后披露。 */
export function selectStockCloses(snapshot, entityId, asOf) {
  const store = createEvidenceStore(snapshot);
  const rows = store.group('price', entityId, 'close');
  const dates = Array.from(new Set(rows.map(({ period }) => period?.end).filter(Boolean))).sort();
  const selected = [];
  const issues = [];
  for (const date of dates) {
    const visible = rows.filter((row) => row.period?.end === date && parseInstant(row.disclosedAt).ms <= asOf.ms);
    if (visible.length === 0) continue;
    if (visible.some((row) => marketTime(row) === null || marketTime(row) > parseInstant(row.disclosedAt).ms)) {
      issues.push({ code: 'CLOSE_OBSERVATION_INVALID', date, evidenceIds: visible.map(({ evidenceId }) => evidenceId) });
      continue;
    }
    const pick = selectRevision(store, {
      kind: 'price', metric: 'close', entityId, decisionAtMs: asOf.ms, decisionAtText: asOf.text,
      filter: ({ period }) => period?.end === date,
    });
    if (!pick.ok || !Number.isFinite(pick.entry.value) || pick.entry.value <= 0) {
      issues.push({ code: pick.ok ? 'CLOSE_NOT_POSITIVE' : pick.block.code, date, evidenceIds: visible.map(({ evidenceId }) => evidenceId) });
      continue;
    }
    selected.push(pick.entry);
  }
  const contexts = new Set(selected.map(({ unit, currency }) => JSON.stringify([unit, currency])));
  if (contexts.size > 1) issues.push({ code: 'CLOSE_CURRENCY_OR_UNIT_MIXED' });
  return { rows: selected, issues, latest: issues.length === 0 ? selected.at(-1) ?? null : null };
}

export function buildStockRisk(selection, asOf, shares = null) {
  const { rows, issues, latest } = selection;
  const readiness = { execution: 'unavailable', checks: LIMITS };
  if (!latest) return { status: 'blocked', asOf: asOf.text, readiness, issues, observations: rows.length, quote: null, drawdown: null, worstInterval: null, scenarios: [] };

  let peak = rows[0];
  let drawdown = null;
  let worstInterval = null;
  for (let i = 0; i < rows.length; i += 1) {
    const current = rows[i];
    if (current.value > peak.value) peak = current;
    const drop = (current.value - peak.value) / peak.value;
    if (i > 0 && (drawdown === null || drop < drawdown.change)) {
      drawdown = measure(peak, current, drop);
    }
    if (i > 0) {
      const previous = rows[i - 1];
      const change = (current.value - previous.value) / previous.value;
      if (worstInterval === null || change < worstInterval.change) worstInterval = measure(previous, current, change);
    }
  }
  const observedMs = marketTime(latest);
  const disclosedMs = parseInstant(latest.disclosedAt).ms;
  const quote = {
    value: latest.value, unit: latest.unit, currency: latest.currency, evidenceId: latest.evidenceId,
    observedAt: latest.observedAt, disclosedAt: latest.disclosedAt,
    ageMinutes: (asOf.ms - observedMs) / MINUTE,
    publicationLagMinutes: (disclosedMs - observedMs) / MINUTE,
  };
  return {
    status: 'research-only', asOf: asOf.text, readiness, issues, observations: rows.length,
    quote, drawdown, worstInterval,
    position: shares === null ? null : { shares, markedValue: quote.value * shares, currency: quote.currency },
    scenarios: DOWNSIDE.map((dropPercent) => ({
      dropPercent, price: quote.value * (100 - dropPercent) / 100,
      lossPerShare: quote.value * dropPercent / 100,
      ...(shares === null ? {} : { positionLoss: quote.value * shares * dropPercent / 100 }),
    })),
  };
}

function measure(from, to, change) {
  return {
    change, from: from.period.end, to: to.period.end,
    evidenceIds: [from.evidenceId, to.evidenceId],
  };
}
