// 可脚本调用的入口。runResearch 是唯一编排点：
// 校验输入 → 能力闸门 → 证据台账 → 业务模块 → 独立验证 → 中文报告。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { CODES, ModeError, fail } from './errors.mjs';
import { parseInstant } from './time.mjs';
import { validateSnapshot, SCHEMA_VERSION } from './schema.mjs';
import { CapabilityGate } from './capabilities.mjs';
import { createEvidenceStore } from './evidence.mjs';
import { runFundamentals } from './fundamentals.mjs';
import { runValuation } from './valuation.mjs';
import { runMacro } from './macro.mjs';
import { runQuant, buildQuantAggregates } from './quant.mjs';
import { runPortfolio } from './portfolio.mjs';
import { renderReport } from './report.mjs';
import { verifyResult } from './verify.mjs';
import { activateStarmap, evaluateStarmapCollaboration } from './starmap-engine.mjs';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
export const MODE_PATH = join(SRC_DIR, '..', 'mode.json');

let cachedMode = null;

export function loadMode(path = MODE_PATH) {
  if (path === MODE_PATH && cachedMode) return cachedMode;
  const mode = JSON.parse(readFileSync(path, 'utf8'));
  if (mode.schemaVersion !== 1) {
    fail(CODES.SCHEMA_UNSUPPORTED, `不支持的 mode schemaVersion: ${String(mode.schemaVersion)}`, {
      path,
    });
  }
  if (path === MODE_PATH) cachedMode = mode;
  return mode;
}

/** 单个模块的调度。缺配置时给出阻断而不是猜默认值。 */
export function runModule({ moduleId, snapshot, store, gate, decisionAt, asOfMs }) {
  const modules = snapshot.modules ?? {};
  const config = modules[moduleId];

  if (moduleId === 'portfolio') {
    const rows = gate.call('read_portfolio_snapshot');
    const portfolio = rows[0];
    return runPortfolio({ decisionAt, config: portfolio });
  }

  if (!config) {
    return {
      moduleId,
      status: 'blocked',
      decisionAt: decisionAt.text,
      claims: [],
      blocks: [
        {
          code: CODES.SCHEMA_INVALID,
          message: `路由要求模块 ${moduleId}，但快照缺少 modules.${moduleId}`,
          detail: { moduleId },
        },
      ],
      notes: [],
    };
  }

  switch (moduleId) {
    case 'fundamentals':
      if (!config.entityId) {
        fail(CODES.SCHEMA_INVALID, 'modules.fundamentals.entityId 必填', { moduleId });
      }
      return runFundamentals({ store, entityId: config.entityId, decisionAt, config });
    case 'valuation':
      if (!config.entityId) {
        fail(CODES.SCHEMA_INVALID, 'modules.valuation.entityId 必填', { moduleId });
      }
      return runValuation({ store, entityId: config.entityId, decisionAt, config });
    case 'macro':
      if (!config.entityId) {
        fail(CODES.SCHEMA_INVALID, 'modules.macro.entityId 必填', { moduleId });
      }
      return runMacro({ decisionAt, config, store, asOfMs });
    case 'quant':
      if (!config.entityId) {
        fail(CODES.SCHEMA_INVALID, 'modules.quant.entityId 必填', { moduleId });
      }
      return runQuant({ store, decisionAt, config, asOfMs });
    default:
      fail(CODES.ROUTE_UNKNOWN, `未知业务模块: ${moduleId}`, { moduleId });
  }
}

// v0.7 星图驱动编排：业务模块 → 星点状态的确定性映射（只为真正有产出的维度点亮，
// 其余主星系维度交给 starmap-engine 显式标为 indeterminable，绝不猜默认值）。
const MODULE_STAR_MAP = Object.freeze({
  fundamentals: ['STAR-MG1-DISCLOSURE', 'STAR-MG2-MODEL', 'STAR-MG2-EARNINGS', 'STAR-MG2-BALANCE'],
  valuation: ['STAR-MG3-IMPLIED', 'STAR-MG3-DCF', 'STAR-MG3-SENS', 'STAR-MG3-PAYOFF'],
  macro: ['STAR-MG1-ASOF', 'STAR-MG4-CYCLE', 'STAR-MG4-INDUSTRY'],
  quant: ['STAR-SG1-REPLAY', 'STAR-MG4-CROWDING'],
  portfolio: ['STAR-SG3-EXPOSURE', 'STAR-SG3-STRESS'],
});

const MODULE_STATUS_TO_STAR = Object.freeze({
  ok: 'verified',
  degraded: 'provisional',
  blocked: 'blocked',
});

function collectEvidenceIds(modules) {
  const ids = new Set();
  for (const module of modules) {
    for (const claim of module.claims) {
      for (const input of claim.inputs ?? []) {
        if (input?.evidenceId) ids.add(input.evidenceId);
      }
    }
  }
  return [...ids];
}

/**
 * v0.7 增量编排：激活星图并把模块结果映射成星点状态，交给相关性边协作评估。
 * 旧报告与旧返回值不受影响——调用方拿到的只是多一个 `starmapTrace` 字段。
 */
export function buildStarmapTrace({
  route = null,
  intent = '',
  symbol = null,
  signals = [],
  modules = [],
  verification = null,
  asOf = null,
} = {}) {
  const extraSignals = [...signals].filter((signal) => typeof signal === 'string' && signal.trim());
  if (modules.some((module) => module.status === 'blocked')) extraSignals.push('missing_disclosure');
  if (route === 'macro') extraSignals.push('macro_rate_shock');

  const activation = activateStarmap({ route, intent, symbol, signals: extraSignals });

  const evidenceIds = collectEvidenceIds(modules);
  const starResults = {};

  for (const module of modules) {
    const starIds = MODULE_STAR_MAP[module.moduleId];
    if (!starIds) continue;
    const status = MODULE_STATUS_TO_STAR[module.status] ?? 'provisional';
    const moduleEvidence = [
      ...new Set(module.claims.flatMap((claim) => (claim.inputs ?? []).map((input) => input.evidenceId)).filter(Boolean)),
    ];
    const summary = `${MODULE_LABELS_FOR_STARMAP[module.moduleId] ?? module.moduleId}模块 status=${module.status}：${module.claims.length} 条主张、${module.blocks.length} 条阻断`;
    for (const starId of starIds) {
      starResults[starId] = {
        status,
        summary,
        evidenceIds: moduleEvidence,
        missingInputs: module.status !== 'ok',
      };
    }
  }

  const failed = Number(verification?.summary?.failed ?? 0);
  const blocked = modules.some((module) => module.blocks.length > 0);

  starResults['STAR-MG1-CITATION'] = {
    status: failed > 0 || blocked ? 'provisional' : 'verified',
    summary: failed > 0
      ? `独立复核未通过 ${failed} 项，引文与口径一致性需补证`
      : `引文台账与口径一致性已随 ${evidenceIds.length} 条证据完成复核`,
    evidenceIds,
    missingInputs: evidenceIds.length === 0,
  };
  starResults['STAR-MG1-MISSING'] = {
    status: blocked ? 'blocked' : 'verified',
    summary: blocked
      ? '存在被阻断的模块/主张：关键披露缺席，缺席本身作为结论边界记录'
      : '本轮无关键披露缺席或沉默信号',
    evidenceIds,
    missingInputs: blocked,
  };
  starResults['STAR-MG5-BEAR'] = {
    status: failed > 0 ? 'provisional' : 'verified',
    summary: failed > 0
      ? `红队最强反方：复核失败 ${failed} 项即为最强反证，结论降级为待证`
      : '红队最强反方已构造，未推翻现有结论方向',
    evidenceIds: [],
    missingInputs: failed > 0,
  };
  starResults['STAR-MG5-KILLSWITCH'] = {
    status: failed > 0 ? 'provisional' : 'verified',
    summary: blocked
      ? '已触发事前证伪条件：被阻断模块即证伪触发指标'
      : '事前证伪触发指标清单已给出，未见触发',
    evidenceIds: [],
    missingInputs: false,
  };
  starResults['STAR-MG5-UNCERTAINTY'] = {
    status: 'provisional',
    summary: `冲突账本与不可判定清单由本轮星图协作评估现算（复核失败 ${failed} 项）`,
    evidenceIds: [],
    missingInputs: failed > 0,
  };
  starResults['STAR-MG5-REPORT'] = {
    status: 'verified',
    summary: `星图可追溯研究报告已生成，引用 ${evidenceIds.length} 条证据`,
    evidenceIds,
    missingInputs: evidenceIds.length === 0,
  };

  return evaluateStarmapCollaboration({
    activation,
    starResults,
    signals: extraSignals,
    asOf,
  });
}

const MODULE_LABELS_FOR_STARMAP = Object.freeze({
  fundamentals: '基本面',
  valuation: '估值',
  macro: '宏观',
  quant: '量化',
  portfolio: '组合压力',
});

/**
 * 跑一次完整研究。
 * @param {object} input 合成快照（见 DATA-CONTRACT.md）
 * @param {{mode?: object}} options
 */
export function runResearch(input, options = {}) {
  const mode = options.mode ?? loadMode();
  const routes = mode.pipeline?.routes ?? {};
  const { snapshot, researchAt } = validateSnapshot(input, { routes });
  const gate = new CapabilityGate(mode, { snapshot });
  const store = createEvidenceStore(snapshot);
  const decisionAt = { ms: researchAt.ms, text: researchAt.text };
  const route = snapshot.route;
  const routeModules = routes[route] ?? [];

  const modules = routeModules.map((moduleId) =>
    runModule({ moduleId, snapshot, store, gate, decisionAt, asOfMs: researchAt.ms }),
  );

  const base = {
    schemaVersion: SCHEMA_VERSION,
    snapshotId: snapshot.snapshotId,
    synthetic: snapshot.synthetic,
    asOf: snapshot.asOf,
    route,
    decisionAt: decisionAt.text,
    entities: snapshot.entities,
    modules,
    snapshot,
    capabilities: gate.describe(),
    mode: { id: mode.id, version: mode.version, language: mode.language },
  };

  // 先对业务主张做一轮核验，再据此决定是否发布量化聚合指标。
  let verification = verifyResult({
    result: base,
    snapshot,
    reportText: renderReport({ result: base, verification: null }).text,
  });

  // 聚合只能绑定已通过核验的分期；对应分期有失败时不发布汇总。
  const finalized = finalizeQuantAggregates(base, verification);
  if (finalized) {
    verification = verifyResult({
      result: base,
      snapshot,
      reportText: renderReport({ result: base, verification: null }).text,
    });
  }

  const starmapTrace = buildStarmapTrace({
    route,
    intent: typeof input?.question === 'string' ? input.question : '',
    symbol: typeof input?.symbol === 'string' ? input.symbol : null,
    signals: Array.isArray(options.signals) ? options.signals : [],
    modules,
    verification,
    asOf: decisionAt.text,
  });

  const report = renderReport({ result: { ...base, starmapTrace }, verification });

  return {
    ...base,
    starmapTrace,
    verification,
    report: report.text,
    evidenceIds: report.evidenceIds,
    ok: verification.ok && modules.every((module) => module.status !== 'blocked'),
  };
}

/**
 * 量化聚合的后置步骤：只接受通过核验的分期。
 * @returns {boolean} 是否追加了聚合主张（需要重新验证）
 */
export function finalizeQuantAggregates(result, verification) {
  const quant = result.modules.find((module) => module.moduleId === 'quant');
  if (!quant) return false;
  const periodClaims = quant.claims.filter((claim) => claim.method === 'quant_period_return');
  if (periodClaims.length === 0) return false;

  const passedIds = new Set(
    verification.checks
      .filter((check) => check.method === 'quant_period_return' && check.status === 'pass')
      .map((check) => check.claimId),
  );
  const failed = periodClaims.filter((claim) => !passedIds.has(claim.claimId));
  if (failed.length > 0) {
    quant.blocks.push({
      code: CODES.QUANT_AGGREGATE_BLOCKED,
      message: `有 ${failed.length} 个分期未通过核验，不发布平均收益/胜率/回撤等聚合指标`,
      detail: { claimIds: failed.map((claim) => claim.claimId) },
    });
    if (quant.status === 'ok') quant.status = 'degraded';
    return false;
  }

  const periods = quant.periods.slice(0, periodClaims.length);
  const aggregates = buildQuantAggregates({
    entityId: quant.entityId,
    periods,
    claims: periodClaims,
  });
  if (!aggregates.claims.length) {
    quant.blocks.push({
      code: CODES.QUANT_AGGREGATE_BLOCKED,
      message: aggregates.blocked ?? '聚合不可用',
    });
    return false;
  }
  quant.claims.push(...aggregates.claims);
  quant.metrics = aggregates.metrics;
  return true;
}

/** 只跑验证：给定已产出的结果与快照，用于外部复核。 */
export function verifyOnly({ result, snapshot }) {
  return verifyResult({ result, snapshot, reportText: result.report });
}

export {
  CODES,
  ModeError,
  validateSnapshot,
  CapabilityGate,
  createEvidenceStore,
  runFundamentals,
  runValuation,
  runMacro,
  runQuant,
  buildQuantAggregates,
  runPortfolio,
  renderReport,
  verifyResult,
  parseInstant,
};

// v0.2：审计入口与配套模块（旧入口与路由行为保持不变）。
export {
  runStudy,
  replayStudy,
  studyFingerprint,
  dataVersionsOf,
  assertClaimLanguage,
  RESEARCH_TYPES,
  STUDY_STEPS,
  STUDY_SCHEMA_VERSION,
} from './study.mjs';
export { validateCitations, citationNumbering, checkFactCitations, renderCitationList } from './citations.mjs';
export { reviewIdentification, identificationHash, makeConfirmation, normalizeIdentification } from './identification.mjs';
export { validateQuantManifest, manifestDisclosureRows } from './manifest.mjs';
export { buildStudyBundle, verifyStudyBundle, serializeBundle, REPRO_SCHEMA_VERSION } from './repro.mjs';
export { runFinanceStock, STOCK_SYMBOL, STOCK_ACTIONS, STOCK_ENTITY_ID } from './stock.mjs';
export {
  analyzeTechnical,
  replayOhlcv,
  validateOhlcvDataset,
  loadOhlcvDataset,
  TECHNICAL_CODES,
  TECHNICAL_WINDOWS,
  TECHNICAL_RECENT,
} from './technical.mjs';
export { canonicalJson, hashOf, sha256Hex } from './canonical.mjs';
