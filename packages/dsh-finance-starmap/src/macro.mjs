// 宏观：修订版本隔离与回放。所有决策/回放时点都受顶层 asOf 约束；
// 选择必须按「观测期」定位——不同观测期之间不存在版本先后关系，不能被全系列最高修订号互相覆盖。
import { CODES } from './errors.mjs';
import { selectRevision, inputRef, blockOf } from './evidence.mjs';
import { parseInstant } from './time.mjs';

export function runMacro({ store, decisionAt, asOfMs, config = {} }) {
  const {
    entityId,
    metric = 'cpi_yoy',
    periodEnd,
    region,
    decisionPoints = [],
    replay = null,
    seriesLabel = 'CPI 同比',
  } = config;

  const asOf = Number.isFinite(asOfMs) ? asOfMs : decisionAt.ms;
  const claims = [];
  const blocks = [];
  const snapshots = [];

  const seriesRows = store.group('macro', entityId, metric);
  if (seriesRows.length === 0) {
    return finish('blocked', [blockOf(CODES.MISSING_EVIDENCE, `缺少宏观序列：${entityId}/${metric}`, { entityId, metric })]);
  }
  const periodsAvailable = [...new Set(seriesRows.map((row) => row.period?.end).filter(Boolean))].sort();

  // 期间必须唯一确定：多个观测期时不允许“取全系列最高修订号”。
  let period = periodEnd;
  if (!period) {
    if (periodsAvailable.length === 1) {
      period = periodsAvailable[0];
    } else {
      return finish(
        'blocked',
        [
          blockOf(
            CODES.MACRO_PERIOD_REQUIRED,
            `该序列存在多个观测期（${periodsAvailable.join(', ')}），必须用 periodEnd 指定要研究的期间`,
            { entityId, metric, periods: periodsAvailable },
          ),
        ],
      );
    }
  } else if (!periodsAvailable.includes(period)) {
    return finish(
      'blocked',
      [
        blockOf(CODES.MISSING_EVIDENCE, `没有观测期为 ${period} 的宏观证据`, {
          entityId,
          metric,
          periodEnd: period,
          periods: periodsAvailable,
        }),
      ],
    );
  }

  const pickAt = (at) =>
    selectRevision(store, {
      kind: 'macro',
      entityId,
      metric,
      decisionAtMs: at.ms,
      decisionAtText: at.text,
      filter: (row) => row.period?.end === period,
    });

  for (const point of decisionPoints) {
    const at = parseInstant(point, 'macro.decisionPoint');
    if (at.ms > asOf) {
      blocks.push(
        blockOf(CODES.ASOF_VIOLATION, `决策时点 ${at.text} 晚于顶层 asOf，拒绝按未来时点研究`, {
          decisionAt: at.text,
        }),
      );
      continue;
    }
    const picked = pickAt(at);
    if (!picked.ok) {
      blocks.push({ ...picked.block, decisionAt: at.text });
      continue;
    }
    const entry = picked.entry;
    snapshots.push({
      decisionAt: at.text,
      periodEnd: entry.period?.end ?? period,
      revision: entry.revision,
      value: entry.value,
      unit: entry.unit,
      currency: entry.currency,
      evidenceId: entry.evidenceId,
      disclosedAt: entry.disclosedAt,
    });
    claims.push({
      claimId: `C-MAC-${entityId}-${metric}-${entry.revision}-${snapshots.length}`,
      moduleId: 'macro',
      decisionAt: at.text,
      method: 'macro_value',
      label: `${seriesLabel}：${entry.period?.label ?? period} 在 ${at.text} 可见值`,
      value: entry.value,
      unit: entry.unit,
      currency: entry.currency,
      inputs: [inputRef(entry)],
      parameters: {
        entityId,
        metric,
        periodEnd: period,
        revision: entry.revision,
        decisionAt: at.text,
      },
      meta: { revision: entry.revision, periodEnd: period },
    });
  }

  let replayResult = null;
  if (replay && replay.beforeDecision && replay.afterDecision) {
    const beforeAt = parseInstant(replay.beforeDecision, 'replay.beforeDecision');
    const afterAt = parseInstant(replay.afterDecision, 'replay.afterDecision');
    if (beforeAt.ms > afterAt.ms) {
      blocks.push(
        blockOf(CODES.SCHEMA_INVALID, '回放要求 before 早于 after', {
          beforeDecision: replay.beforeDecision,
          afterDecision: replay.afterDecision,
        }),
      );
    } else if (beforeAt.ms > asOf || afterAt.ms > asOf) {
      blocks.push(
        blockOf(CODES.ASOF_VIOLATION, '回放时点晚于顶层 asOf，拒绝回放未来修订', {
          beforeDecision: beforeAt.text,
          afterDecision: afterAt.text,
        }),
      );
    } else {
      const before = pickAt(beforeAt);
      const after = pickAt(afterAt);
      if (!before.ok) blocks.push(before.block);
      else if (!after.ok) blocks.push(after.block);
      else {
        // 回放只比较同一观测期（pickAt 已按期过滤，这里再断言一次，防未来改动破坏）
        const samePeriod = before.entry.period?.end === after.entry.period?.end;
        replayResult = {
          series: `${entityId}/${metric}`,
          periodEnd: period,
          samePeriod,
          before: {
            decisionAt: beforeAt.text,
            revision: before.entry.revision,
            value: before.entry.value,
            evidenceId: before.entry.evidenceId,
            disclosedAt: before.entry.disclosedAt,
          },
          after: {
            decisionAt: afterAt.text,
            revision: after.entry.revision,
            value: after.entry.value,
            evidenceId: after.entry.evidenceId,
            disclosedAt: after.entry.disclosedAt,
          },
          delta: after.entry.value - before.entry.value,
          revised: after.entry.revision !== before.entry.revision,
        };
        if (replayResult.revised) {
          claims.push({
            claimId: `C-MAC-${entityId}-${metric}-REPLAY`,
            moduleId: 'macro',
            decisionAt: afterAt.text,
            method: 'macro_replay',
            label: `${seriesLabel} 修订回放（同一观测期 ${period}）：v${before.entry.revision} → v${after.entry.revision}`,
            value: replayResult.delta,
            unit: before.entry.unit,
            currency: before.entry.currency,
            inputs: [inputRef(before.entry), inputRef(after.entry)],
            parameters: {
              periodEnd: period,
              beforeDecision: beforeAt.text,
              afterDecision: afterAt.text,
              beforeRevision: before.entry.revision,
              afterRevision: after.entry.revision,
            },
            meta: { periodEnd: period },
          });
        }
      }
    }
  }

  const status = blocks.length === 0 ? 'ok' : claims.length > 0 ? 'degraded' : 'blocked';
  return finish(status, blocks, { replay: replayResult });

  function finish(status, extraBlocks, extra = {}) {
    return {
      moduleId: 'macro',
      status,
      decisionAt: decisionAt.text,
      entityId,
      region: region ?? null,
      params: { entityId, metric, periodEnd: period, decisionPoints, replay },
      claims,
      blocks: extraBlocks,
      snapshots,
      replay: extra.replay ?? null,
      notes: [
        `序列：${region ?? entityId} / ${seriesLabel}（${metric}），观测期 ${period}`,
        '历史结论只用决策时点当时可见的修订版本；修订只在同一观测期的回放里出现',
        '不同观测期之间不构成修订关系，不会被更高修订号覆盖',
      ],
    };
  }
}
