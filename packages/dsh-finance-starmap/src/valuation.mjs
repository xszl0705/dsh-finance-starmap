// 估值：DCF 参数合法性 + 估值桥接。参数不合规就整块阻断，不输出任何每股价值。
import { CODES } from './errors.mjs';
import { selectRevision, inputRef, blockOf } from './evidence.mjs';

const RULES = Object.freeze({
  WACC_MIN: 0.001,
  WACC_MAX: 0.5,
  G_MIN: -0.2,
  G_MAX: 0.2,
  MIN_SPREAD: 0.005,
  MIN_RATIO: 1.05,
  MAX_RATIO: 40,
  MAX_YEARS: 20,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateParams({ forecast, wacc, g, shares }) {
  const problems = [];
  const push = (field, rule, message, value) =>
    problems.push(
      blockOf(CODES.DCF_INVALID_PARAM, message, { field, rule, value, code: 'DCF_INVALID_PARAM' }),
    );

  if (!Array.isArray(forecast) || forecast.length === 0) {
    push('forecast', 'non-empty', '预测现金流不能为空', forecast);
  } else if (forecast.length > RULES.MAX_YEARS) {
    push('forecast', `length<=${RULES.MAX_YEARS}`, '预测期过长，超出模型适用范围', forecast.length);
  } else {
    forecast.forEach((row, index) => {
      if (!row || !isFiniteNumber(row.fcff)) {
        push(`forecast[${index}].fcff`, 'finite', `预测期第 ${index + 1} 年 FCFF 非有限数值`, row?.fcff);
      }
    });
  }

  if (!isFiniteNumber(wacc)) {
    push('wacc', 'finite', 'WACC 必须为有限数值', wacc);
  } else if (wacc <= RULES.WACC_MIN || wacc > RULES.WACC_MAX) {
    push('wacc', `(${RULES.WACC_MIN}, ${RULES.WACC_MAX}]`, 'WACC 超出合理范围', wacc);
  }
  if (!isFiniteNumber(g)) {
    push('g', 'finite', '永续增长率必须为有限数值', g);
  } else if (g < RULES.G_MIN || g > RULES.G_MAX) {
    push('g', `[${RULES.G_MIN}, ${RULES.G_MAX}]`, '永续增长率超出合理范围', g);
  }
  if (isFiniteNumber(wacc) && isFiniteNumber(g)) {
    if (!(wacc > g)) {
      push('wacc-vs-g', 'wacc>g', `WACC(${wacc}) 必须大于永续增长率 g(${g})`, { wacc, g });
    } else if (wacc - g < RULES.MIN_SPREAD) {
      push(
        'spread',
        `wacc-g>=${RULES.MIN_SPREAD}`,
        `WACC 与 g 的差值仅 ${(wacc - g).toFixed(6)}，永续项会爆炸，拒绝计算`,
        { wacc, g, spread: wacc - g },
      );
    }
    if (g > 0) {
      const ratio = wacc / g;
      if (ratio < RULES.MIN_RATIO || ratio > RULES.MAX_RATIO) {
        push('wacc/g', `[${RULES.MIN_RATIO}, ${RULES.MAX_RATIO}]`, `WACC/g = ${ratio.toFixed(4)} 超出范围`, {
          wacc,
          g,
          ratio,
        });
      }
    }
  }
  if (!isFiniteNumber(shares) || shares <= 0) {
    push('shares', '>0', '稀释股数必须为正数', shares);
  }
  return problems;
}

export function runValuation({ store, entityId, decisionAt, config = {} }) {
  const {
    forecast = [],
    wacc,
    g,
    currency,
    convention = 'period-end',
    priceMetric = 'price',
    sharesMetric = 'shares',
    netDebtMetric = 'netDebt',
  } = config;

  const blocks = [];
  const claims = [];
  const inputs = [];

  const sharesPick = selectRevision(store, {
    kind: 'filing',
    entityId,
    metric: sharesMetric,
    decisionAtMs: decisionAt.ms,
    decisionAtText: decisionAt.text,
    currency,
  });
  const netDebtPick = selectRevision(store, {
    kind: 'filing',
    entityId,
    metric: netDebtMetric,
    decisionAtMs: decisionAt.ms,
    decisionAtText: decisionAt.text,
    currency,
  });
  const pricePick = selectRevision(store, {
    kind: 'price',
    entityId,
    metric: priceMetric,
    decisionAtMs: decisionAt.ms,
    decisionAtText: decisionAt.text,
    currency,
  });

  const shares = sharesPick.ok ? sharesPick.entry.value : undefined;
  const netDebt = netDebtPick.ok ? netDebtPick.entry.value : undefined;

  const problems = validateParams({ forecast, wacc, g, shares });
  if (problems.length > 0) {
    return finish('blocked', problems);
  }

  for (const pick of [sharesPick, netDebtPick, pricePick]) {
    if (pick.ok) inputs.push(inputRef(pick.entry));
    else blocks.push(pick.block);
  }
  if (blocks.length > 0) {
    // 桥接依赖的三项证据缺一不可：缺任一项就不做估值。
    return finish('blocked', blocks);
  }

  const n = forecast.length;
  let pvExplicit = 0;
  for (let t = 1; t <= n; t += 1) {
    pvExplicit += forecast[t - 1].fcff / (1 + wacc) ** t;
  }
  const terminalCashFlow = forecast[n - 1].fcff * (1 + g);
  const terminalValue = terminalCashFlow / (wacc - g);
  const pvTerminal = terminalValue / (1 + wacc) ** n;
  const enterpriseValue = pvExplicit + pvTerminal;
  const equityValue = enterpriseValue - netDebt;
  const perShare = equityValue / shares;
  const terminalShare = enterpriseValue === 0 ? Number.NaN : pvTerminal / enterpriseValue;
  const price = pricePick.entry.value;
  const upside = price === 0 ? Number.NaN : perShare / price - 1;

  const outputs = { pvExplicit, terminalValue, pvTerminal, enterpriseValue, equityValue, perShare, terminalShare, upside };
  const nonFinite = Object.entries(outputs).filter(([, value]) => !Number.isFinite(value));
  if (nonFinite.length > 0) {
    return finish(
      'blocked',
      [
        blockOf(CODES.NON_FINITE_OUTPUT, `模型输出非有限值：${nonFinite.map(([k]) => k).join(', ')}`, {
          fields: nonFinite.map(([k]) => k),
        }),
      ],
    );
  }

  const meta = {
    forecast: forecast.map((row) => ({ year: row.year ?? null, fcff: row.fcff })),
    years: n,
    wacc,
    g,
    spread: wacc - g,
    waccOverG: g > 0 ? wacc / g : null,
    netDebt,
    shares,
    price,
    convention,
  };

  claims.push(
    makeClaim('EV', {
      method: 'dcf_enterprise_value',
      label: '企业价值（EV，显式期 + 永续期折现）',
      value: enterpriseValue,
      unit: 'money',
      currency: pricePick.entry.currency,
      // EV 只由预测曲线与折现参数决定，不依赖股数/净债务/价格；
      // 这些假设在 meta 里记录，并由验证器对快照 modules.valuation 复核。
      inputs: [],
      parameters: { wacc, g, years: n, convention },
      meta,
    }),
  );
  claims.push(
    makeClaim('EQUITY', {
      method: 'dcf_equity_value',
      label: '股权价值（EV − 净债务）',
      value: equityValue,
      unit: 'money',
      currency: pricePick.entry.currency,
      inputs: inputs.filter((ref) => ref.metric === netDebtMetric),
      parameters: { wacc, g, netDebt },
      meta,
    }),
  );
  claims.push(
    makeClaim('PS', {
      method: 'dcf_per_share',
      label: '每股内在价值',
      value: perShare,
      unit: 'money-per-share',
      currency: pricePick.entry.currency,
      inputs: inputs.filter((ref) => ref.metric !== priceMetric),
      parameters: { wacc, g, netDebt, shares },
      meta,
    }),
  );
  claims.push(
    makeClaim('UPSIDE', {
      method: 'dcf_upside',
      label: '相对基准日价格的上行空间',
      value: upside,
      unit: 'ratio',
      currency: pricePick.entry.currency,
      inputs,
      parameters: { price, wacc, g, netDebt, shares },
      meta,
    }),
  );
  claims.push(
    makeClaim('TVSHARE', {
      method: 'dcf_terminal_share',
      label: '终值占企业价值比重',
      value: terminalShare,
      unit: 'ratio',
      currency: pricePick.entry.currency,
      inputs: [],
      parameters: { wacc, g, years: n },
      meta,
    }),
  );

  return finish('ok', [], {
    sensitivity: buildSensitivity({ forecast, wacc, g, netDebt, shares }),
    assumptions: [
      `预测期 ${n} 年，折现约定：${convention === 'period-end' ? '期末折现' : convention}`,
      `WACC=${wacc}，g=${g}，价差 ${(wacc - g).toFixed(6)}（下限 ${RULES.MIN_SPREAD}）`,
      g > 0 ? `WACC/g=${(wacc / g).toFixed(4)}（允许 ${RULES.MIN_RATIO}~${RULES.MAX_RATIO}）` : 'g<=0，不适用 WACC/g 上限检查',
      `净债务 ${netDebt}，稀释股数 ${shares}，基准日价格 ${price}（${pricePick.entry.currency}）`,
      '现金流为合成假设值，非公司指引',
    ],
  });

  function makeClaim(suffix, spec) {
    return {
      claimId: `C-VAL-${entityId}-${suffix}`,
      moduleId: 'valuation',
      decisionAt: decisionAt.text,
      entityId,
      ...spec,
    };
  }

  function finish(status, extraBlocks = [], extra = {}) {
    return {
      moduleId: 'valuation',
      status,
      decisionAt: decisionAt.text,
      entityId,
      params: { wacc, g, forecast, convention, currency },
      claims,
      blocks: [...blocks, ...extraBlocks],
      inputs,
      ...extra,
    };
  }
}

/** WACC × g 敏感性：每一格都过一遍 wacc>g 与价差下限，不合规的格子标为不可用而不是给数。 */
export function buildSensitivity({ forecast, wacc, g, netDebt, shares }) {
  const waccSteps = [-0.01, 0, 0.01].map((d) => Number((wacc + d).toFixed(6)));
  const gSteps = [-0.005, 0, 0.005].map((d) => Number((g + d).toFixed(6)));
  const grid = [];
  for (const w of waccSteps) {
    const row = { wacc: w, cells: [] };
    for (const growth of gSteps) {
      if (!(w > growth) || w - growth < RULES.MIN_SPREAD) {
        row.cells.push({ g: growth, perShare: null, usable: false, reason: 'WACC<=g 或价差过小' });
        continue;
      }
      let pv = 0;
      for (let t = 1; t <= forecast.length; t += 1) pv += forecast[t - 1].fcff / (1 + w) ** t;
      const tv = (forecast[forecast.length - 1].fcff * (1 + growth)) / (w - growth);
      const pvTv = tv / (1 + w) ** forecast.length;
      const perShare = (pv + pvTv - netDebt) / shares;
      row.cells.push({
        g: growth,
        perShare: Number.isFinite(perShare) ? perShare : null,
        usable: Number.isFinite(perShare),
        reason: Number.isFinite(perShare) ? null : '非有限输出',
      });
    }
    grid.push(row);
  }
  return { waccSteps, gSteps, grid };
}
