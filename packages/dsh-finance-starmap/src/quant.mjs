// 量化：逐决策时点评估（无训练/测试切分，故不称“样本外”）。
// 硬约束：
//   1) 决策时点与全部收益数据都不得晚于顶层 asOf；
//   2) 每个决策日的收盘必须是「已观测结束」且「已披露」的——不允许用预告的未来收盘；
//   3) 同一观测日只算一个收盘：按唯一期间选当时合格版本，同日同版冲突、价格非正、口径冲突都阻断；
//   4) 进入价 = 决策之后第一个合格收盘（不在决策时用当时可见价成交）；
//   5) 持有期按明确的日历日从进入日算起。
import { CODES } from './errors.mjs';
import { inputRef, blockOf } from './evidence.mjs';
import { parseInstant, addDaysPlain } from './time.mjs';

function observedEndMs(row) {
  if (row.observedAt) return parseInstant(row.observedAt, `${row.evidenceId}.observedAt`).ms;
  // 保守约定：没有 observedAt 时，视为该日收盘在 period.end 当日 23:59:59Z 观测结束。
  // 相比东八区收盘（15:00+08:00 = 07:00Z）更晚 17 小时，宁晚不早。
  return parseInstant(`${row.period.end}T23:59:59Z`, `${row.evidenceId}.impliedObservedAt`).ms;
}

function disclosedMs(row) {
  return parseInstant(row.disclosedAt, `${row.evidenceId}.disclosedAt`).ms;
}

// 这些不是“今天没数据”，而是数据本身不合格：必须阻断并上报。
const HARD_CODES = new Set([
  CODES.SAME_REVISION_CONFLICT,
  CODES.UNIT_CURRENCY_CONFLICT,
  CODES.QUANT_PRICE_NOT_POSITIVE,
  CODES.MISSING_EVIDENCE,
]);

/** 把同一观测日的多个版本收成「一日一条」的候选。 */
function groupByDate(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!row.period?.end) continue;
    if (!map.has(row.period.end)) map.set(row.period.end, []);
    map.get(row.period.end).push(row);
  }
  for (const list of map.values()) list.sort((a, b) => a.revision - b.revision);
  return map;
}

/**
 * 在给定可见性截止时点选某一天的合格收盘。
 * cutoffMs：信号窗口用决策时点；进入/评估用顶层 asOf（收益可以晚于决策，但不能晚于 asOf）。
 */
function selectDay(entries, cutoffMs) {
  if (!entries || entries.length === 0) return { ok: false, code: CODES.MISSING_EVIDENCE };
  // 收盘必须先观测结束，再谈是否可用；未结束的观测一律不可用。
  const ended = entries.filter((row) => observedEndMs(row) <= cutoffMs);
  if (ended.length === 0) return { ok: false, code: CODES.QUANT_NO_SIGNAL, reason: '观测未结束' };
  const visible = ended.filter((row) => disclosedMs(row) <= cutoffMs);
  if (visible.length === 0) {
    // 该日只有晚披露/只剩修订 → 排除该样本，而不是拿它凑窗口。
    return { ok: false, code: CODES.LATE_DISCLOSURE, reason: '当时不可见' };
  }
  const combos = new Set(visible.map((row) => `${row.unit}|${row.currency}`));
  if (combos.size > 1) return { ok: false, code: CODES.UNIT_CURRENCY_CONFLICT, detail: [...combos] };
  const maxRevision = Math.max(...visible.map((row) => row.revision));
  const atMax = visible.filter((row) => row.revision === maxRevision);
  const values = new Set(atMax.map((row) => row.value));
  if (values.size > 1) {
    return {
      ok: false,
      code: CODES.SAME_REVISION_CONFLICT,
      detail: { revision: maxRevision, evidenceIds: atMax.map((row) => row.evidenceId) },
    };
  }
  const row = atMax[0];
  if (!(row.value > 0)) {
    return { ok: false, code: CODES.QUANT_PRICE_NOT_POSITIVE, detail: { evidenceId: row.evidenceId, value: row.value } };
  }
  return { ok: true, row };
}

export function runQuant({ store, decisionAt, asOfMs, config = {} }) {
  const {
    entityId,
    metric = 'close',
    decisionDates = [],
    lookback = 5,
    holdingDays = 20,
    costBps = 10,
    signalRule = 'momentum',
  } = config;

  const blocks = [];
  const claims = [];
  const periods = [];
  const asOf = Number.isFinite(asOfMs) ? asOfMs : decisionAt.ms;
  const rows = store.group('price', entityId, metric).filter((row) => row.period?.end);
  const byDate = groupByDate(rows);
  const dates = [...byDate.keys()].sort();

  if (rows.length === 0) {
    return finish('blocked', [blockOf(CODES.MISSING_EVIDENCE, `缺少价格序列：${entityId}/${metric}`, { entityId })]);
  }
  if (!Number.isInteger(lookback) || lookback < 1) {
    return finish('blocked', [blockOf(CODES.SCHEMA_INVALID, 'lookback 必须是 >=1 的整数', { lookback })]);
  }
  if (!Number.isInteger(holdingDays) || holdingDays < 1) {
    return finish('blocked', [blockOf(CODES.SCHEMA_INVALID, 'holdingDays 必须是 >=1 的日历日', { holdingDays })]);
  }
  if (!Number.isFinite(costBps) || costBps < 0) {
    return finish('blocked', [blockOf(CODES.SCHEMA_INVALID, 'costBps 必须是非负有限数值', { costBps })]);
  }

  for (const point of decisionDates) {
    const at = parseInstant(point, 'quant.decisionDate');
    if (at.ms > asOf) {
      blocks.push(
        blockOf(CODES.QUANT_FUTURE_DECISION, `决策时点 ${at.text} 晚于顶层 asOf，拒绝评估未来决策`, {
          decisionDate: at.text,
          asOf: new Date(asOf).toISOString(),
        }),
      );
      continue;
    }

    // 1) 信号窗口：只用决策时点已观测结束且已披露的日收盘，按唯一日去重。
    const window = [];
    const hardDays = [];
    let unitCombo = null;
    let unusable = 0;
    for (const date of dates) {
      const picked = selectDay(byDate.get(date), at.ms);
      if (!picked.ok) {
        // 冲突/非正价格是硬错误：先记下，若它落在本次实际窗口内就必须阻断；
        // 落在窗口之外则不影响本条样本（不能让无关日期的脏数据牵连所有决策点）。
        if (HARD_CODES.has(picked.code)) {
          hardDays.push({ date, code: picked.code, detail: picked.detail ?? null });
          continue;
        }
        // 当时不可见 / 观测未结束：计入被排除的观测，绝不用来凑 lookback
        unusable += 1;
        continue;
      }
      const combo = `${picked.row.unit}|${picked.row.currency}`;
      if (unitCombo === null) unitCombo = combo;
      else if (unitCombo !== combo) {
        blocks.push(
          blockOf(CODES.UNIT_CURRENCY_CONFLICT, `价格序列口径不一致：${unitCombo} vs ${combo}`, {
            decisionDate: at.text,
            evidenceId: picked.row.evidenceId,
          }),
        );
        unitCombo = 'CONFLICT';
        break;
      }
      window.push(picked.row);
    }
    if (unitCombo === 'CONFLICT') continue;
    if (window.length < lookback) {
      blocks.push(
        blockOf(CODES.QUANT_NO_SIGNAL, `决策时点 ${at.text} 可用收盘 ${window.length} 条，不足 lookback=${lookback}`, {
          decisionDate: at.text,
          usable: window.length,
          lookback,
          excludedDays: unusable,
        }),
      );
      continue;
    }
    const signalWindow = window.slice(-lookback);
    // 硬错误只要落在本次实际窗口的日期范围内，就必须阻断这条样本
    const hardInWindow = hardDays.find((item) => item.date >= signalWindow[0].period.end);
    if (hardInWindow) {
      blocks.push(
        blockOf(hardInWindow.code, `${hardInWindow.date} 收盘不可用：${hardInWindow.code}`, {
          decisionDate: at.text,
          date: hardInWindow.date,
          detail: hardInWindow.detail,
        }),
      );
      continue;
    }
    const first = signalWindow[0];
    const last = signalWindow[signalWindow.length - 1];
    const momentum = last.value / first.value - 1;
    const signal = momentum >= 0 ? 1 : -1;

    // 2) 进入：决策之后第一个合格收盘（可见性按 asOf 判定，但必须晚于决策时点）。
    const entry = pickOutcome(dates, at.ms, at.ms);
    if (entry === false) continue;
    if (!entry) {
      blocks.push(
        blockOf(CODES.QUANT_ENTRY_UNAVAILABLE, `决策时点 ${at.text} 之后没有合格进入收盘`, {
          decisionDate: at.text,
        }),
      );
      continue;
    }

    // 3) 评估窗口：进入日 + 明确日历日数；同日取最早有效初值（最小版号）。
    const entryDate = entry.period.end;
    const targetDate = addDaysPlain(entryDate, holdingDays);
    const exitCandidates = dates.filter((date) => date >= targetDate);
    const exit = pickOutcome(exitCandidates, observedEndMs(entry), disclosedMs(entry));
    if (exit === false) continue;
    if (!exit) {
      blocks.push(
        blockOf(
          CODES.QUANT_INCOMPLETE_WINDOW,
          `持有窗口尚未观测完整（进入 ${entryDate} + ${holdingDays} 日历日 → 目标 ${targetDate}）`,
          { decisionDate: at.text, entryDate, targetDate },
        ),
      );
      continue;
    }

    const gross = signal * (exit.value / entry.value - 1);
    const cost = (costBps / 10000) * 2;
    const net = gross - cost;
    const index = periods.length + 1;
    periods.push({
      decisionAt: at.text,
      signalWindowDates: signalWindow.map((row) => row.period.end),
      entryDate,
      exitDate: exit.period.end,
      holdingCalendarDays: holdingDays,
      signal,
      momentum,
      entryValue: entry.value,
      exitValue: exit.value,
      gross,
      cost,
      net,
    });

    claims.push({
      claimId: `C-QNT-${entityId}-${index}`,
      moduleId: 'quant',
      decisionAt: at.text,
      method: 'quant_period_return',
      label: `决策 ${point.slice(0, 10)} → 进入 ${entryDate} → 评估 ${exit.period.end}（信号 ${signal > 0 ? '多' : '空'}）净收益`,
      value: net,
      unit: 'ratio',
      currency: entry.currency,
      // 引用证明：信号窗口逐日 + 进入 + 评估，各自具体证据
      inputs: [...signalWindow, entry, exit].map(inputRef),
      parameters: {
        lookback,
        holdingDays,
        costBps,
        signalRule,
        entryIndex: lookback,
        exitIndex: lookback + 1,
        signalWindowDates: signalWindow.map((row) => row.period.end),
        decisionDate: point,
        entryDate,
        exitDate: exit.period.end,
      },
      meta: { signal, momentum, gross, cost, net },
    });
    // false 表示已记录阻断，null 表示序列里没有合格的观测。
    function pickOutcome(candidateDates, minObservation, minDisclosure) {
      for (const date of candidateDates) {
        const initial = byDate.get(date).filter((row) =>
          row.revision === 1 && observedEndMs(row) > minObservation && disclosedMs(row) > minDisclosure,
        );
        if (initial.length === 0) continue;
        const picked = selectDay(initial, asOf);
        const code = picked.ok ? null : HARD_CODES.has(picked.code)
          ? picked.code : CODES.QUANT_RETURN_AFTER_ASOF;
        if (code || `${picked.row.unit}|${picked.row.currency}` !== unitCombo) {
          const failure = code ?? CODES.UNIT_CURRENCY_CONFLICT;
          blocks.push(blockOf(failure, `收盘 ${date} 无法用于收益计算`, {
            decisionDate: at.text, date, evidenceIds: initial.map(({ evidenceId }) => evidenceId),
          }));
          return false;
        }
        return picked.row;
      }
      return null;
    }
  }

  if (periods.length === 0) {
    return finish(
      'blocked',
      blocks.length > 0 ? blocks : [blockOf(CODES.QUANT_INSUFFICIENT_SAMPLE, '没有任何可评估的决策样本', {})],
    );
  }

  return finish(blocks.length === 0 ? 'ok' : 'degraded', blocks, { periods });

  function finish(status, extraBlocks, extra = {}) {
    return {
      moduleId: 'quant',
      status,
      decisionAt: decisionAt.text,
      entityId,
      params: { entityId, metric, decisionDates, lookback, holdingDays, costBps, signalRule },
      claims,
      blocks: extraBlocks,
      periods: extra.periods ?? [],
      metrics: null,
      notes: [
        `逐时点评估（无训练/测试切分）：信号窗口 ${lookback} 个日收盘，进入为决策后首个合格收盘，持有 ${holdingDays} 日历日，单边成本 ${costBps}bp（进出各一次）`,
        '决策、信号与收益数据全部受顶层 asOf 约束；观测未结束或当时不可见的收盘不参与',
        `有效观察样本 ${extra.periods?.length ?? 0} 个决策点`,
      ],
    };
  }
}

/**
 * 聚合指标：只能绑定「已通过核验」的分期主张。
 * 最大回撤仅用按时序不重叠的窗口；不足 2 段时该指标置空并给出原因。
 */
export function buildQuantAggregates({ entityId, periods, claims }) {
  const values = claims.map((claim) => claim.value);
  if (values.length === 0) {
    return { claims: [], metrics: null, blocked: CODES.QUANT_AGGREGATE_BLOCKED };
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const hitRate = values.filter((value) => value > 0).length / values.length;

  const ordered = [...periods].sort((a, b) => a.entryDate.localeCompare(b.entryDate));
  const nonOverlapping = [];
  let lastExit = '';
  for (const period of ordered) {
    if (period.entryDate >= lastExit) {
      nonOverlapping.push(period);
      lastExit = period.exitDate;
    }
  }

  let maxDrawdown = null;
  let drawdownNote = null;
  if (nonOverlapping.length >= 2) {
    let equity = 1;
    let peak = 1;
    maxDrawdown = 0;
    for (const period of nonOverlapping) {
      equity *= 1 + period.net;
      peak = Math.max(peak, equity);
      maxDrawdown = Math.min(maxDrawdown, equity / peak - 1);
    }
  } else {
    drawdownNote = `可用不重叠窗口仅 ${nonOverlapping.length} 段，最大回撤指标不发布`;
  }

  const claimsOut = [
    {
      claimId: `C-QNT-${entityId}-MEAN`,
      moduleId: 'quant',
      decisionAt: claims[0].decisionAt,
      method: 'quant_mean_return',
      label: '逐时点平均净收益（已扣成本）',
      value: mean,
      unit: 'ratio',
      currency: claims[0].currency,
      inputs: [],
      parameters: { sample: values.length },
      meta: { sample: values.length },
    },
    {
      claimId: `C-QNT-${entityId}-HIT`,
      moduleId: 'quant',
      decisionAt: claims[0].decisionAt,
      method: 'quant_hit_rate',
      label: '逐时点胜率',
      value: hitRate,
      unit: 'ratio',
      currency: claims[0].currency,
      inputs: [],
      parameters: { sample: values.length },
      meta: { sample: values.length },
    },
  ];

  if (maxDrawdown !== null) {
    claimsOut.push({
      claimId: `C-QNT-${entityId}-DD`,
      moduleId: 'quant',
      decisionAt: claims[0].decisionAt,
      method: 'quant_max_drawdown',
      label: `最大回撤（仅用 ${nonOverlapping.length} 段不重叠窗口）`,
      value: maxDrawdown,
      unit: 'ratio',
      currency: claims[0].currency,
      inputs: [],
      parameters: { sample: nonOverlapping.length, overlapping: ordered.length - nonOverlapping.length },
      meta: { sample: nonOverlapping.length },
    });
  }

  return {
    claims: claimsOut,
    metrics: {
      mean,
      hitRate,
      maxDrawdown,
      drawdownNote,
      sample: values.length,
      nonOverlappingWindows: nonOverlapping.length,
      overlappingWindows: ordered.length - nonOverlapping.length,
    },
    blocked: null,
  };
}
