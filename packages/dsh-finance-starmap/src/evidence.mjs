// 证据台账与「按决策时点选唯一合格版本」。
// 规则：只用 disclosedAt <= decisionAt 的版本；同一版号出现不同数值算冲突；
// 只有晚披露时阻断；单位/币种不一致也阻断——绝不用「取最新」蒙过去。
import { CODES } from './errors.mjs';
import { parseInstant } from './time.mjs';

function groupKey(kind, entityId, metric) {
  return `${kind}|${entityId}|${metric}`;
}

export function createEvidenceStore(snapshot) {
  const byId = new Map();
  const groups = new Map();
  for (const row of snapshot.evidence) {
    byId.set(row.evidenceId, row);
    const key = groupKey(row.kind, row.entityId, row.metric);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => {
      const ra = a.revision - b.revision;
      if (ra !== 0) return ra;
      return a.evidenceId.localeCompare(b.evidenceId);
    });
  }

  return {
    snapshotId: snapshot.snapshotId,
    get(evidenceId) {
      return byId.get(evidenceId);
    },
    has(evidenceId) {
      return byId.has(evidenceId);
    },
    group(kind, entityId, metric) {
      return groups.get(groupKey(kind, entityId, metric)) ?? [];
    },
    /** 某组在给定决策时点可用的全部版本（含被选中的那个）。 */
    eligible(kind, entityId, metric, decisionAtMs) {
      return this.group(kind, entityId, metric).filter(
        (row) => parseInstant(row.disclosedAt, `${row.evidenceId}.disclosedAt`).ms <= decisionAtMs,
      );
    },
    ids() {
      return [...byId.keys()];
    },
    all() {
      return [...byId.values()];
    },
  };
}

export function blockOf(code, message, detail = {}) {
  return { code, message, detail };
}

/**
 * 选版本。返回 { ok:true, entry, eligible } 或 { ok:false, block }。
 * @param {object} store createEvidenceStore 的返回
 * @param {{kind:string, entityId:string, metric:string, decisionAtMs:number,
 *          decisionAtText:string, currency?:string, unit?:string}} query
 */
export function selectRevision(store, query) {
  const { kind, entityId, metric, decisionAtMs, decisionAtText, currency, unit, filter } = query;
  const all = store.group(kind, entityId, metric);
  const rows = typeof filter === 'function' ? all.filter(filter) : all;
  if (rows.length === 0) {
    return {
      ok: false,
      block: blockOf(
        CODES.MISSING_EVIDENCE,
        `缺少证据：${entityId}/${metric}（截至 ${decisionAtText}）`,
        { kind, entityId, metric, decisionAt: decisionAtText },
      ),
    };
  }

  const eligible = rows.filter(
    (row) => parseInstant(row.disclosedAt, `${row.evidenceId}.disclosedAt`).ms <= decisionAtMs,
  );
  if (eligible.length === 0) {
    const earliest = rows
      .map((row) => row.disclosedAt)
      .sort((a, b) => parseInstant(a).ms - parseInstant(b).ms)[0];
    return {
      ok: false,
      block: blockOf(
        CODES.LATE_DISCLOSURE,
        `仅有晚于决策时点的披露：${entityId}/${metric} 最早披露 ${earliest}，决策时点 ${decisionAtText}`,
        { kind, entityId, metric, earliestDisclosure: earliest, decisionAt: decisionAtText },
      ),
    };
  }

  const unitCurrency = new Set(eligible.map((row) => `${row.unit}|${row.currency}`));
  if (unitCurrency.size > 1) {
    return {
      ok: false,
      block: blockOf(
        CODES.UNIT_CURRENCY_CONFLICT,
        `同一序列在决策时点存在单位/币种冲突：${[...unitCurrency].join(' vs ')}`,
        { kind, entityId, metric, combos: [...unitCurrency] },
      ),
    };
  }
  if (currency && eligible[0].currency !== currency) {
    return {
      ok: false,
      block: blockOf(
        CODES.CURRENCY_MISMATCH,
        `币种不符：需要 ${currency}，证据为 ${eligible[0].currency}`,
        { entityId, metric, expected: currency, actual: eligible[0].currency },
      ),
    };
  }
  if (unit && eligible[0].unit !== unit) {
    return {
      ok: false,
      block: blockOf(CODES.UNIT_MISMATCH, `单位不符：需要 ${unit}，证据为 ${eligible[0].unit}`, {
        entityId,
        metric,
        expected: unit,
        actual: eligible[0].unit,
      }),
    };
  }

  const maxRevision = Math.max(...eligible.map((row) => row.revision));
  const atMax = eligible.filter((row) => row.revision === maxRevision);
  const distinctValues = new Set(atMax.map((row) => row.value));
  if (distinctValues.size > 1) {
    return {
      ok: false,
      block: blockOf(
        CODES.SAME_REVISION_CONFLICT,
        `同一版号 v${maxRevision} 出现不同数值：${[...distinctValues].join(' / ')}`,
        {
          kind,
          entityId,
          metric,
          revision: maxRevision,
          evidenceIds: atMax.map((row) => row.evidenceId),
        },
      ),
    };
  }

  return { ok: true, entry: atMax[0], eligible };
}

/** 报告/主张里禁止用整表引用顶替实际依赖。 */
export function assertConcreteCitation(evidenceId) {
  if (typeof evidenceId !== 'string' || evidenceId.trim() === '') return false;
  if (evidenceId.includes('*')) return false;
  if (/^EV-ALL/i.test(evidenceId)) return false;
  if (/^EV-TABLE/i.test(evidenceId)) return false;
  return true;
}

export function inputRef(entry) {
  return {
    evidenceId: entry.evidenceId,
    metric: entry.metric,
    revision: entry.revision,
    value: entry.value,
    valueCaptured: entry.value,
    unit: entry.unit,
    currency: entry.currency,
    period: entry.period ?? null,
    observedAt: entry.observedAt ?? null,
    disclosedAt: entry.disclosedAt,
    fetchedAt: entry.fetchedAt ?? null,
    source: entry.source,
  };
}
