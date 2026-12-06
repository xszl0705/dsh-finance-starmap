// 因果「识别设计审阅」。本轮只审设计，不做估计、不做反驳。
// 硬规则：
//   1) estimand / 处理 / 结果 / 识别策略 / 假设 / 反驳方案 / 变量或图，缺项即阻断；
//   2) 卡片与数据版本一起规范化后做 SHA-256；确认摘要必须与当前哈希一致，改动即失效；
//   3) 即使确认通过，也只返回「设计审阅完成」，效应值与 CI 恒为 null，不产出因果结论；
//   4) 确认字段只表示「卡片与数据版本一致」，不表示「已证明可识别」。
import { CODES } from './errors.mjs';
import { canonicalJson, hashOf } from './canonical.mjs';

const STRATEGIES = new Set([
  'difference-in-differences',
  'instrumental-variables',
  'regression-discontinuity',
  'event-study',
  'matching',
  'synthetic-control',
  'none',
]);

function textOf(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    return Object.values(value)
      .filter((item) => typeof item === 'string')
      .join(' / ')
      .trim();
  }
  return '';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 去掉确认字段、稳定排序后的卡内容：哈希只绑定设计本身与数据版本。 */
export function normalizeIdentification(card, dataVersions) {
  const { confirmation, ...body } = card ?? {};
  const assumptions = (Array.isArray(body.assumptions) ? body.assumptions : [])
    .map((item, index) => ({
      id: textOf(item?.id) || `A${index + 1}`,
      statement: textOf(item?.statement),
      testable: item?.testable === true,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const refutations = (Array.isArray(body.refutations) ? body.refutations : [])
    .map((item, index) => ({
      id: textOf(item?.id) || `R${index + 1}`,
      method: textOf(item?.method),
      expected: textOf(item?.expected),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges = (Array.isArray(body.graph?.edges) ? body.graph.edges : [])
    .map((edge) => ({ from: textOf(edge?.from), to: textOf(edge?.to), sign: textOf(edge?.sign) || 'unspecified' }))
    .sort((a, b) => `${a.from}->${a.to}`.localeCompare(`${b.from}->${b.to}`));
  const variables = (Array.isArray(body.variables) ? body.variables : [])
    .map((item) => ({ name: textOf(item?.name), role: textOf(item?.role) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    cardId: textOf(body.cardId),
    estimand: textOf(body.estimand),
    treatment: textOf(body.treatment),
    outcome: textOf(body.outcome),
    strategy: textOf(body.strategy),
    assumptions,
    refutations,
    graph: { edges },
    variables,
    dataVersions: {
      snapshotId: textOf(dataVersions?.snapshotId),
      evidenceDigest: textOf(dataVersions?.evidenceDigest),
      modeVersion: textOf(dataVersions?.modeVersion),
    },
  };
}

export function identificationHash(card, dataVersions) {
  return hashOf(normalizeIdentification(card, dataVersions));
}

/** 生成确认摘要（合成/离线演示用；不等于真实人工签名）。 */
export function makeConfirmation(card, dataVersions, { reviewer = 'offline-fixture', confirmedAt = '2026-09-30T16:05:00+08:00', kind = 'offline-fixture' } = {}) {
  return {
    digest: identificationHash(card, dataVersions),
    reviewer,
    confirmedAt,
    kind,
  };
}

/**
 * 审阅识别设计。
 * @param {object} card
 * @param {{dataVersions: object}} options
 */
export function reviewIdentification(card, { dataVersions } = {}) {
  const errors = [];
  const limitations = [];
  if (!isPlainObject(card)) {
    return {
      ok: false,
      designComplete: false,
      confirmed: false,
      cardHash: null,
      errors: [{ code: CODES.IDENTIFICATION_MISSING_FIELD, message: '识别卡必须是对象', field: null }],
      limitations: [],
      conclusion: null,
    };
  }

  const normalized = normalizeIdentification(card, dataVersions);
  const required = [
    ['estimand', normalized.estimand],
    ['treatment', normalized.treatment],
    ['outcome', normalized.outcome],
    ['strategy', normalized.strategy],
    ['assumptions', normalized.assumptions.length > 0 ? 'ok' : ''],
    ['refutations', normalized.refutations.length > 0 ? 'ok' : ''],
    ['structure', normalized.graph.edges.length > 0 || normalized.variables.length >= 2 ? 'ok' : ''],
  ];
  for (const [field, value] of required) {
    if (!value) {
      errors.push({
        code: CODES.IDENTIFICATION_MISSING_FIELD,
        message: `识别卡缺少必填项: ${field}`,
        field,
      });
    }
  }
  if (normalized.strategy && !STRATEGIES.has(normalized.strategy)) {
    errors.push({
      code: CODES.IDENTIFICATION_MISSING_FIELD,
      message: `识别策略不在支持清单内: ${normalized.strategy}`,
      field: 'strategy',
      allowed: [...STRATEGIES],
    });
  }
  for (const assumption of normalized.assumptions) {
    if (!assumption.statement) {
      errors.push({
        code: CODES.IDENTIFICATION_MISSING_FIELD,
        message: `假设 ${assumption.id} 缺少 statement`,
        field: `assumptions.${assumption.id}`,
      });
    }
  }
  for (const refutation of normalized.refutations) {
    if (!refutation.method) {
      errors.push({
        code: CODES.IDENTIFICATION_MISSING_FIELD,
        message: `反驳方案 ${refutation.id} 缺少 method`,
        field: `refutations.${refutation.id}`,
      });
    }
  }

  const cardHash = hashOf(normalized);
  const confirmation = card.confirmation;
  let confirmed = false;
  if (confirmation !== undefined && confirmation !== null) {
    if (!isPlainObject(confirmation) || textOf(confirmation.digest) === '') {
      errors.push({
        code: CODES.IDENTIFICATION_HASH_MISMATCH,
        message: '确认记录缺少 digest',
        field: 'confirmation.digest',
      });
    } else if (textOf(confirmation.digest) !== cardHash) {
      errors.push({
        code: CODES.IDENTIFICATION_STALE_CONFIRMATION,
        message: '识别卡或数据版本已变化，原确认摘要失效',
        field: 'confirmation.digest',
        expected: cardHash,
        actual: textOf(confirmation.digest),
      });
    } else {
      confirmed = true;
      if (confirmation.kind === 'offline-fixture') {
        limitations.push('确认为离线 fixture 摘要，仅演示「卡片+数据版本」一致性，不是真实人工签名');
      }
    }
  } else {
    limitations.push('尚无人工确认摘要：只能展示设计审阅，不能声称已确认');
    errors.push({
      code: CODES.IDENTIFICATION_NOT_CONFIRMED,
      message: '识别卡未确认（缺 confirmation.digest）',
      field: 'confirmation',
    });
  }

  // 估计与反驳本轮未实现：这是能力边界，不是卡片错误。
  limitations.push('估计与反驳本轮未实现：效应值与置信区间填 null，不产出因果结论');
  limitations.push('确认只表示卡片与数据版本一致，不表示已证明可识别');

  const designComplete = errors.every(
    (item) => item.code === CODES.IDENTIFICATION_NOT_CONFIRMED,
  );

  return {
    ok: designComplete,
    designComplete,
    confirmed,
    cardHash,
    hashInput: canonicalJson(normalized),
    strategy: normalized.strategy || null,
    errors,
    limitations,
    identificationClaim: null,
    estimationStatus: 'not-implemented',
    refutationStatus: 'not-run',
    effect: null,
    ci: null,
    // 明确不提供「已识别」布尔位：确认字段不能表达可识别性。
    conclusion: {
      causalEffect: null,
      ci: null,
      statement: '不产出因果结论：识别设计已审阅，估计与反驳未实现',
      code: CODES.CAUSAL_ESTIMATION_NOT_IMPLEMENTED,
    },
  };
}
