// 基本面：同比与利润率。期间长度、币种、单位必须对齐，否则阻断而不是硬算。
import { CODES } from './errors.mjs';
import { selectRevision, inputRef, blockOf } from './evidence.mjs';
import { daysBetweenPlain } from './time.mjs';

const DEFAULT_METRICS = ['revenue', 'netIncome', 'grossProfit'];

export function runFundamentals({ store, entityId, decisionAt, config = {} }) {
  const { currentPeriod, priorPeriod, currency } = config;
  const metrics = config.metrics ?? DEFAULT_METRICS;
  const blocks = [];
  const claims = [];
  const declaredInputs = [];

  if (!currentPeriod || !priorPeriod) {
    blocks.push(blockOf(CODES.PERIOD_MISMATCH, '基本面缺少可比期间定义', { entityId }));
    return finish('blocked');
  }

  const curLen = daysBetweenPlain(currentPeriod.start, currentPeriod.end);
  const priLen = daysBetweenPlain(priorPeriod.start, priorPeriod.end);
  if (Math.abs(curLen - priLen) > 1) {
    // 期间长度差异超过 1 天（闰年容差）时同比没有可比性。
    blocks.push(
      blockOf(CODES.PERIOD_MISMATCH, `期间长度不可比：本期 ${curLen} 天 vs 上期 ${priLen} 天`, {
        entityId,
        currentPeriod,
        priorPeriod,
      }),
    );
    return finish('blocked');
  }

  const values = {};
  for (const metric of metrics) {
    const current = selectRevision(store, {
      kind: 'filing',
      entityId,
      metric,
      decisionAtMs: decisionAt.ms,
      decisionAtText: decisionAt.text,
      currency,
      filter: (row) => row.period?.end === currentPeriod.end,
    });
    if (!current.ok) {
      blocks.push(current.block);
      continue;
    }
    const prior = selectRevision(store, {
      kind: 'filing',
      entityId,
      metric,
      decisionAtMs: decisionAt.ms,
      decisionAtText: decisionAt.text,
      currency,
      filter: (row) => row.period?.end === priorPeriod.end,
    });
    if (!prior.ok) {
      blocks.push(prior.block);
      continue;
    }
    if (current.entry.currency !== prior.entry.currency || current.entry.unit !== prior.entry.unit) {
      blocks.push(
        blockOf(
          CODES.CURRENCY_MISMATCH,
          `同比两期币种/单位不一致：${current.entry.currency}/${current.entry.unit} vs ${prior.entry.currency}/${prior.entry.unit}`,
          { entityId, metric },
        ),
      );
      continue;
    }
    values[metric] = { current: current.entry, prior: prior.entry };
    declaredInputs.push(inputRef(current.entry), inputRef(prior.entry));
  }

  const revenue = values.revenue;
  const netIncome = values.netIncome;
  const grossProfit = values.grossProfit;

  if (revenue) {
    claims.push(
      makeClaim('REV-YOY', {
        method: 'yoy',
        label: `营业收入同比（${currentPeriod.label} 对比 ${priorPeriod.label}）`,
        value: (revenue.current.value - revenue.prior.value) / Math.abs(revenue.prior.value),
        unit: 'ratio',
        currency: revenue.current.currency,
        inputs: [inputRef(revenue.current), inputRef(revenue.prior)],
        parameters: { metric: 'revenue', formula: '(本期-上期)/|上期|' },
      }),
    );
  }
  if (netIncome) {
    claims.push(
      makeClaim('NI-YOY', {
        method: 'yoy',
        label: `净利润同比（${currentPeriod.label} 对比 ${priorPeriod.label}）`,
        value: (netIncome.current.value - netIncome.prior.value) / Math.abs(netIncome.prior.value),
        unit: 'ratio',
        currency: netIncome.current.currency,
        inputs: [inputRef(netIncome.current), inputRef(netIncome.prior)],
        parameters: { metric: 'netIncome', formula: '(本期-上期)/|上期|' },
      }),
    );
  }

  const marginSpecs = [
    { id: 'GM', label: '毛利率', num: grossProfit },
    { id: 'NM', label: '净利率', num: netIncome },
  ];
  for (const spec of marginSpecs) {
    if (!spec.num || !revenue) continue;
    if (revenue.current.value === 0) {
      blocks.push(blockOf(CODES.DIVIDE_BY_ZERO, `营业收入为 0，无法计算${spec.label}`, { entityId }));
      continue;
    }
    claims.push(
      makeClaim(spec.id, {
        method: 'ratio',
        label: `${spec.label}（${currentPeriod.label}）`,
        value: spec.num.current.value / revenue.current.value,
        unit: 'ratio',
        currency: revenue.current.currency,
        inputs: [inputRef(spec.num.current), inputRef(revenue.current)],
        parameters: { numerator: spec.num.current.metric, denominator: 'revenue' },
      }),
    );
  }

  return finish(blocks.length === 0 ? 'ok' : claims.length > 0 ? 'degraded' : 'blocked');

  function makeClaim(suffix, spec) {
    return {
      claimId: `C-FIN-${entityId}-${suffix}`,
      moduleId: 'fundamentals',
      decisionAt: decisionAt.text,
      entityId,
      ...spec,
    };
  }

  function finish(status) {
    return {
      moduleId: 'fundamentals',
      status,
      decisionAt: decisionAt.text,
      entityId,
      params: { currentPeriod, priorPeriod, metrics, currency },
      claims,
      blocks,
      inputs: declaredInputs,
      notes: [
        `期间：${currentPeriod.label}（${currentPeriod.start}~${currentPeriod.end}）对比 ${priorPeriod.label}（${priorPeriod.start}~${priorPeriod.end}）`,
        `口径：币种 ${currency ?? '按证据'}，金额单位为证据原单位`,
      ],
    };
  }
}
