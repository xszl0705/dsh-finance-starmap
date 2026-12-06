// 组合压力：统一币种持仓 + 显式每资产冲击。
// 缺冲击、权重不合、币种不一致都阻断；只给冲击「大概怎样」不能替代逐资产显式值。
import { CODES } from './errors.mjs';
import { blockOf } from './evidence.mjs';

const WEIGHT_TOLERANCE = 1e-6;

function sumWeights(rows) {
  return rows.reduce((sum, row) => sum + row.weight, 0);
}

function validateBook(rows, label) {
  const problems = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    problems.push(blockOf(CODES.PORTFOLIO_WEIGHT_SUM, `${label}不能为空`, { label }));
    return { problems, total: 0 };
  }
  rows.forEach((row, index) => {
    if (!row || typeof row.assetId !== 'string' || row.assetId.trim() === '') {
      problems.push(blockOf(CODES.SCHEMA_INVALID, `${label}[${index}] 缺少 assetId`, { label, index }));
    }
    if (typeof row.weight !== 'number' || !Number.isFinite(row.weight)) {
      problems.push(
        blockOf(CODES.PORTFOLIO_WEIGHT_SUM, `${label}[${index}] 权重非有限数值`, { label, index, weight: row?.weight }),
      );
    }
  });
  const total = sumWeights(rows.filter((row) => typeof row?.weight === 'number' && Number.isFinite(row.weight)));
  if (Math.abs(total - 1) > WEIGHT_TOLERANCE) {
    problems.push(
      blockOf(CODES.PORTFOLIO_WEIGHT_SUM, `${label}权重合计 ${total} 不等于 1`, {
        label,
        total,
        tolerance: WEIGHT_TOLERANCE,
      }),
    );
  }
  return { problems, total };
}

export function runPortfolio({ decisionAt, config = {} }) {
  const { baseCurrency, holdings = [], benchmark = [], scenarios = [], asOf } = config;
  const blocks = [];
  const claims = [];

  if (typeof baseCurrency !== 'string' || baseCurrency.trim() === '') {
    return finish('blocked', [blockOf(CODES.SCHEMA_INVALID, '组合缺少估值币种 baseCurrency', {})]);
  }

  const book = validateBook(holdings, '持仓');
  blocks.push(...book.problems);

  holdings.forEach((row, index) => {
    if (row?.currency !== undefined && row.currency !== baseCurrency) {
      blocks.push(
        blockOf(CODES.PORTFOLIO_CURRENCY_MISMATCH, `持仓 ${row.assetId} 币种 ${row.currency} 与估值币种 ${baseCurrency} 不一致`, {
          assetId: row.assetId,
          index,
          expected: baseCurrency,
          actual: row.currency,
        }),
      );
    }
  });

  let benchmarkBook = null;
  if (benchmark.length > 0) {
    benchmarkBook = validateBook(benchmark, '基准');
    blocks.push(...benchmarkBook.problems);
    const holdingIds = holdings.map((row) => row.assetId).sort();
    const benchmarkIds = benchmark.map((row) => row.assetId).sort();
    if (holdingIds.join(',') !== benchmarkIds.join(',')) {
      blocks.push(
        blockOf(CODES.PORTFOLIO_BENCHMARK_MISMATCH, '基准成分与持仓资产清单不一致，无法计算主动权重', {
          holdings: holdingIds,
          benchmark: benchmarkIds,
        }),
      );
    }
    benchmark.forEach((row) => {
      if (row?.currency !== undefined && row.currency !== baseCurrency) {
        blocks.push(
          blockOf(CODES.PORTFOLIO_CURRENCY_MISMATCH, `基准 ${row.assetId} 币种与估值币种不一致`, {
            assetId: row.assetId,
            expected: baseCurrency,
            actual: row.currency,
          }),
        );
      }
    });
  }

  if (!Array.isArray(scenarios) || scenarios.length === 0) {
    blocks.push(blockOf(CODES.PORTFOLIO_MISSING_SHOCK, '未提供任何压力情景', {}));
  }

  if (blocks.length > 0) {
    return finish('blocked', blocks);
  }

  const weightOf = new Map(holdings.map((row) => [row.assetId, row.weight]));
  const benchmarkOf = new Map(benchmark.map((row) => [row.assetId, row.weight]));
  const results = [];

  for (const scenario of scenarios) {
    const scenarioId = scenario?.scenarioId ?? 'S?';
    const shocks = new Map();
    const scenarioBlocks = [];

    for (const shockRow of scenario?.shocks ?? []) {
      if (!shockRow || typeof shockRow.assetId !== 'string') {
        scenarioBlocks.push(blockOf(CODES.SCHEMA_INVALID, `情景 ${scenarioId} 存在无 assetId 的冲击`, { scenarioId }));
        continue;
      }
      if (typeof shockRow.shock !== 'number' || !Number.isFinite(shockRow.shock)) {
        scenarioBlocks.push(
          blockOf(CODES.PORTFOLIO_SHOCK_NOT_FINITE, `情景 ${scenarioId} 资产 ${shockRow.assetId} 冲击非有限数值`, {
            scenarioId,
            assetId: shockRow.assetId,
            shock: shockRow.shock,
          }),
        );
        continue;
      }
      shocks.set(shockRow.assetId, shockRow.shock);
    }

    const missing = holdings.map((row) => row.assetId).filter((assetId) => !shocks.has(assetId));
    if (missing.length > 0) {
      scenarioBlocks.push(
        blockOf(CODES.PORTFOLIO_MISSING_SHOCK, `情景 ${scenarioId} 缺少资产冲击：${missing.join(', ')}`, {
          scenarioId,
          missing,
        }),
      );
    }
    if (scenarioBlocks.length > 0) {
      blocks.push(...scenarioBlocks);
      continue;
    }

    const contributions = holdings.map((row) => ({
      assetId: row.assetId,
      weight: row.weight,
      shock: shocks.get(row.assetId),
      contribution: row.weight * shocks.get(row.assetId),
    }));
    const portfolioImpact = contributions.reduce((sum, row) => sum + row.contribution, 0);
    let benchmarkImpact = null;
    let activeImpact = null;
    if (benchmarkBook) {
      benchmarkImpact = 0;
      for (const row of benchmark) {
        benchmarkImpact += row.weight * shocks.get(row.assetId);
      }
      activeImpact = portfolioImpact - benchmarkImpact;
    }

    results.push({
      scenarioId,
      label: scenario.label ?? scenarioId,
      portfolioImpact,
      benchmarkImpact,
      activeImpact,
      contributions,
      coverage: contributions.length / holdings.length,
    });

    const baseMeta = {
      baseCurrency,
      holdings: holdings.map((row) => ({ assetId: row.assetId, weight: row.weight })),
      shocks: [...shocks.entries()].map(([assetId, shock]) => ({ assetId, shock })),
      benchmark: benchmark.map((row) => ({ assetId: row.assetId, weight: row.weight })),
    };

    claims.push({
      claimId: `C-PF-${scenarioId}-TOTAL`,
      moduleId: 'portfolio',
      decisionAt: decisionAt.text,
      method: 'portfolio_impact',
      label: `情景 ${scenario.label ?? scenarioId} 组合损益`,
      value: portfolioImpact,
      unit: 'ratio',
      currency: baseCurrency,
      inputs: [],
      parameters: { scenarioId, baseCurrency, assets: holdings.length },
      meta: { ...baseMeta, portfolioImpact },
    });

    for (const row of contributions) {
      claims.push({
        claimId: `C-PF-${scenarioId}-${row.assetId}`,
        moduleId: 'portfolio',
        decisionAt: decisionAt.text,
        method: 'portfolio_contribution',
        label: `情景 ${scenario.label ?? scenarioId} · ${row.assetId} 贡献`,
        value: row.contribution,
        unit: 'ratio',
        currency: baseCurrency,
        inputs: [],
        parameters: { scenarioId, assetId: row.assetId },
        meta: { weight: row.weight, shock: row.shock, weightOf: Object.fromEntries(weightOf) },
      });
    }

    if (benchmarkBook) {
      claims.push({
        claimId: `C-PF-${scenarioId}-ACTIVE`,
        moduleId: 'portfolio',
        decisionAt: decisionAt.text,
        method: 'portfolio_active_impact',
        label: `情景 ${scenario.label ?? scenarioId} 相对基准的主动损益`,
        value: activeImpact,
        unit: 'ratio',
        currency: baseCurrency,
        inputs: [],
        parameters: { scenarioId },
        meta: {
          ...baseMeta,
          activeImpact,
          benchmarkOf: Object.fromEntries(benchmarkOf),
        },
      });
    }
  }

  if (results.length === 0) {
    return finish('blocked', blocks);
  }

  return finish(blocks.length === 0 ? 'ok' : 'degraded', blocks, { scenarios: results });

  function finish(status, extraBlocks, extra = {}) {
    return {
      moduleId: 'portfolio',
      status,
      decisionAt: decisionAt.text,
      asOf: asOf ?? decisionAt.text,
      params: { baseCurrency, holdings: holdings.length, benchmark: benchmark.length, scenarios: scenarios.length },
      claims,
      blocks: extraBlocks,
      notes: [
        `估值币种 ${baseCurrency}；持仓 ${holdings.length} 项，基准 ${benchmark.length} 项`,
        '每个情景的冲击为逐资产显式值，组合损益 = Σ(权重 × 冲击)',
        '压力结果为情景假设下的线性重估，不含相关性/流动性二阶效应',
      ],
      ...extra,
    };
  }
}
