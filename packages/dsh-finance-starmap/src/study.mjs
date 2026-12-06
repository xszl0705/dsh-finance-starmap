// v0.2 审计入口：受理 → 证据 → 识别/约束 → 确定性计算 → 独立复核 → 披露。
// 设计原则：
//   1) 每一步都给出状态与稳定的原因码，失败不靠异常吞掉；
//   2) 研究类型决定结论层级：description/prediction/causal/valuation 不得混称；
//   3) 描述与逐时点评估不得称为统计显著、因果、样本外或投资评级；
//   4) 量化口径缺项、探索性搜索未校正、识别卡未确认 → 不给确认性结论；
//   5) 同一输入可稳定复跑，指纹只由内容决定（无时间戳、无自引用哈希）。
import { CODES, ModeError } from './errors.mjs';
import { hashOf } from './canonical.mjs';
import { validateSnapshot } from './schema.mjs';
import { validateCitations, checkFactCitations, renderCitationList } from './citations.mjs';
import { reviewIdentification } from './identification.mjs';
import { validateQuantManifest } from './manifest.mjs';
import { verifyResult } from './verify.mjs';
import { renderReport } from './report.mjs';
import { renderStudyReport } from './study-report.mjs';
import { runResearch, loadMode } from './index.mjs';

export const STUDY_SCHEMA_VERSION = '2.0.0';
export const RESEARCH_TYPES = Object.freeze(['description', 'prediction', 'causal', 'valuation']);
export const STUDY_STEPS = Object.freeze(['intake', 'evidence', 'identification', 'computation', 'review', 'disclosure']);

// 描述性/评估性结论中禁止出现的口径词。命中即阻断，绝不「改写一下继续用」。
const OVERREACH_TERMS = [
  '统计显著', '显著', '显著性', '因果', '因果效应', '投资评级', '买入', '卖出', '增持', '减持',
  '样本外', '样本外验证', 'out-of-sample', 'significant', 'causal', 'rating', 'buy', 'sell',
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stepRecord(step, status, code, message, detail = {}) {
  return { step, status, code: code ?? null, message, detail };
}

/** 结论口径守卫：描述/评估/估值结果不得借用因果、显著性或评级话术。 */
export function assertClaimLanguage(text, { conclusionClass } = {}) {
  const allowed = conclusionClass === 'causal' || conclusionClass === 'predictive';
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: true, hits: [] };
  }
  if (allowed) return { ok: true, hits: [] };
  const hits = OVERREACH_TERMS.filter((term) => text.toLowerCase().includes(term.toLowerCase()));
  return { ok: hits.length === 0, hits };
}

function collectClaims(result, conclusionClass) {
  const claims = [];
  for (const module of result.modules ?? []) {
    for (const claim of module.claims ?? []) {
      claims.push({
        claimId: claim.claimId,
        moduleId: claim.moduleId,
        method: claim.method,
        label: claim.label,
        class: conclusionClass,
        value: claim.value,
        unit: claim.unit,
        currency: claim.currency,
        decisionAt: claim.decisionAt,
      });
    }
  }
  return claims;
}

function firstBlocked(steps) {
  for (const step of steps) {
    if (step.status === 'blocked') return step;
  }
  return null;
}

/** 汇总所有原因码：步骤码 + 步骤明细里的错误码 + 口径清单的确认阻断码。 */
function collectReasonCodes(steps, manifest) {
  const codes = new Set();
  for (const step of steps) {
    if (step.code) codes.add(step.code);
    for (const error of step.detail?.errors ?? []) if (error.code) codes.add(error.code);
    for (const code of step.detail?.confirmatoryBlocks ?? []) codes.add(code);
  }
  for (const code of manifest?.confirmatoryBlocks ?? []) codes.add(code);
  for (const error of manifest?.errors ?? []) codes.add(error.code);
  return [...codes];
}

/** 识别卡哈希所用的数据版本：必须与 runStudy 内部完全一致。 */
export function dataVersionsOf(snapshot, mode) {
  return {
    snapshotId: snapshot.snapshotId,
    evidenceDigest: hashOf(snapshot.evidence.map((row) => ({ evidenceId: row.evidenceId, revision: row.revision, value: row.value }))),
    modeVersion: mode.version,
  };
}

/**
 * 跑一次 v0.2 审计。
 * @param {object} input {caseId, researchType, question, facts, snapshot, citations, identification?, quantManifest?}
 * @param {{mode?: object}} options
 */
export function runStudy(input, options = {}) {
  const mode = options.mode ?? loadMode();
  const steps = [];
  const limitations = [];
  let ledger = null;
  let identification = null;
  let manifest = null;
  let computationResult = null;
  let verification = null;
  let snapshot = null;
  let researchAt = null;
  let route = null;
  let conclusionClass = 'none';

  const caseId = isPlainObject(input) ? String(input.caseId ?? '') : '';
  const researchType = isPlainObject(input) ? String(input.researchType ?? '') : '';
  const question = isPlainObject(input) ? String(input.question ?? '') : '';

  // ---------- 1. 受理 ----------
  if (!isPlainObject(input)) {
    steps.push(stepRecord('intake', 'blocked', CODES.STUDY_INTAKE_INVALID, '输入必须是对象'));
  } else if (!RESEARCH_TYPES.includes(researchType)) {
    steps.push(
      stepRecord('intake', 'blocked', CODES.STUDY_TYPE_UNKNOWN, `研究类型不在白名单：${researchType || '(空)'}`, {
        allowed: [...RESEARCH_TYPES],
      }),
    );
  } else if (caseId.trim() === '') {
    steps.push(stepRecord('intake', 'blocked', CODES.STUDY_INTAKE_INVALID, 'caseId 必填'));
  } else if (question.trim().length < 8) {
    steps.push(stepRecord('intake', 'blocked', CODES.STUDY_INTAKE_INVALID, '研究问题过短，无法界定范围'));
  } else if (!isPlainObject(input.snapshot)) {
    steps.push(stepRecord('intake', 'blocked', CODES.STUDY_INTAKE_INVALID, '缺少 snapshot'));
  } else if (input.snapshot.synthetic !== true) {
    steps.push(
      stepRecord('intake', 'blocked', CODES.STUDY_NON_SYNTHETIC, '审计入口只接受显式声明的合成快照', {
        synthetic: input.snapshot.synthetic,
      }),
    );
  } else {
    try {
      const validated = validateSnapshot(input.snapshot, { routes: mode.pipeline?.routes ?? {} });
      snapshot = validated.snapshot;
      researchAt = validated.researchAt;
      route = snapshot.route;
      steps.push(stepRecord('intake', 'ok', null, `受理 ${caseId}（${researchType}），路由 ${route}`));
    } catch (error) {
      if (error instanceof ModeError) {
        steps.push(
          stepRecord('intake', 'blocked', CODES.STUDY_INTAKE_INVALID, `快照契约不成立：${error.message}`, {
            modeErrorCode: error.code,
          }),
        );
      } else {
        throw error;
      }
    }
  }

  // ---------- 2. 证据 ----------
  const factsInput = isPlainObject(input) && Array.isArray(input.facts) ? input.facts : [];
  if (!snapshot) {
    steps.push(stepRecord('evidence', 'skipped', null, '受理未通过，跳过证据核验'));
  } else {
    ledger = validateCitations(input.citations);
    const factProblems = checkFactCitations(factsInput, ledger);
    const errors = [...ledger.errors, ...factProblems];
    if (errors.length > 0) {
      steps.push(
        stepRecord('evidence', 'blocked', errors[0].code, `引文台账未通过校验（${errors.length} 项）`, {
          errors,
        }),
      );
    } else {
      steps.push(
        stepRecord('evidence', 'ok', null, `引文台账 ${ledger.entries.length} 条，已验证 ${ledger.verifiedIds.length} 条；事实 ${factsInput.length} 条均有来源`),
      );
    }
    for (const warning of ledger.warnings) limitations.push(warning);
  }

  // ---------- 3. 识别 / 约束 ----------
  if (!snapshot) {
    steps.push(stepRecord('identification', 'skipped', null, '受理未通过，跳过识别与约束'));
  } else if (researchType === 'causal') {
    identification = reviewIdentification(input.identification, {
      dataVersions: dataVersionsOf(snapshot, mode),
    });
    conclusionClass = 'design-review';
    if (identification.errors.length > 0) {
      steps.push(
        stepRecord(
          'identification',
          'blocked',
          identification.errors[0].code,
          `识别设计审阅未通过（${identification.errors.length} 项）`,
          { errors: identification.errors },
        ),
      );
    } else {
      steps.push(
        stepRecord(
          'identification',
          'ok',
          null,
          identification.confirmed ? '识别设计完整，确认摘要匹配（仍不产出因果结论）' : '识别设计完整，但未人工确认',
        ),
      );
    }
    for (const item of identification.limitations) limitations.push(item);
  } else if (researchType === 'prediction') {
    conclusionClass = 'none';
    steps.push(
      stepRecord('identification', 'blocked', CODES.PREDICTION_METHOD_PENDING, '预测方法未确定：本轮不产出预测结论，也不把旧量化结果冒充预测验证'),
    );
    limitations.push('预测研究：方法待定（未确定特征、目标、评估窗口与基线）');
  } else if (route === 'quant') {
    manifest = validateQuantManifest(input.quantManifest);
    conclusionClass = 'period-evaluation';
    const overreach = assertClaimLanguage(question, { conclusionClass });
    if (!manifest.ok || manifest.confirmatoryBlocks.length > 0) {
      steps.push(
        stepRecord(
          'identification',
          'blocked',
          manifest.errors[0]?.code ?? manifest.confirmatoryBlocks[0] ?? CODES.QUANT_CONFIRMATORY_BLOCKED,
          `量化口径清单不满足确认条件（错误 ${manifest.errors.length} 项，确认阻断 ${manifest.confirmatoryBlocks.length} 项）`,
          { errors: manifest.errors, confirmatoryBlocks: manifest.confirmatoryBlocks },
        ),
      );
    } else if (!overreach.ok) {
      steps.push(
        stepRecord('identification', 'blocked', CODES.CLAIM_LANGUAGE_OVERREACH, `研究问题含越级口径词：${overreach.hits.join('、')}`),
      );
    } else {
      steps.push(stepRecord('identification', 'ok', null, '量化口径清单齐全（仍只做逐时点评估）'));
    }
    for (const item of manifest.limitations) limitations.push(item);
    limitations.push('逐时点评估无训练/测试切分，不称样本外；聚合指标仅在同一批分期全部通过复核时发布');
  } else {
    // description / valuation：结论层级由类型决定，禁止越级口径。
    conclusionClass = researchType === 'valuation' ? 'valuation' : 'descriptive';
    const overreach = assertClaimLanguage(question, { conclusionClass });
    if (!overreach.ok) {
      steps.push(
        stepRecord('identification', 'blocked', CODES.CLAIM_LANGUAGE_OVERREACH, `研究问题含越级口径词：${overreach.hits.join('、')}`),
      );
    } else {
      steps.push(stepRecord('identification', 'ok', null, `${researchType} 路径约束通过：结论层级 ${conclusionClass}`));
    }
  }

  // ---------- 4. 确定性计算 ----------
  if (!snapshot) {
    steps.push(stepRecord('computation', 'skipped', null, '受理未通过，跳过计算'));
  } else if (researchType === 'causal' || researchType === 'prediction') {
    steps.push(
      stepRecord(
        'computation',
        'skipped',
        researchType === 'prediction' ? CODES.PREDICTION_METHOD_PENDING : CODES.CAUSAL_ESTIMATION_NOT_IMPLEMENTED,
        researchType === 'prediction' ? '预测计算未实现' : '因果估计未实现：不产出效应值',
      ),
    );
  } else {
    try {
      computationResult = runResearch(snapshot, { mode });
      const overreach = computationResult.modules
        .flatMap((module) => module.claims)
        .map((claim) => ({ claim, result: assertClaimLanguage(claim.label, { conclusionClass }) }))
        .filter((item) => !item.result.ok);
      if (overreach.length > 0) {
        steps.push(
          stepRecord('computation', 'blocked', CODES.CLAIM_LANGUAGE_OVERREACH, '业务主张标题含越级口径词', {
            claims: overreach.map(({ claim, result }) => ({ claimId: claim.claimId, hits: result.hits })),
          }),
        );
      } else {
        steps.push(
          stepRecord(
            'computation',
            'ok',
            null,
            `计算完成：${computationResult.modules.length} 个模块，${computationResult.modules.reduce((sum, module) => sum + module.claims.length, 0)} 条主张`,
          ),
        );
      }
    } catch (error) {
      if (error instanceof ModeError) {
        steps.push(
          stepRecord('computation', 'blocked', CODES.STUDY_INTAKE_INVALID, `计算被拒绝：${error.message}`, {
            modeErrorCode: error.code,
          }),
        );
      } else {
        throw error;
      }
    }
  }

  // ---------- 5. 独立复核 ----------
  if (!computationResult) {
    steps.push(stepRecord('review', 'skipped', null, '没有可复核的计算结果'));
  } else {
    const reportText = renderReport({ result: computationResult, verification: null }).text;
    verification = verifyResult({ result: computationResult, snapshot, reportText });
    if (!verification.ok) {
      steps.push(
        stepRecord('review', 'blocked', verification.failures[0]?.code ?? CODES.VERIFY_VALUE_MISMATCH, `独立复核失败 ${verification.failures.length} 项`, {
          failures: verification.failures.slice(0, 5),
        }),
      );
    } else {
      steps.push(
        stepRecord('review', 'ok', null, `独立复核通过：${verification.summary.passed}/${verification.summary.claims} 条主张重算一致`),
      );
    }
  }

  // ---------- 6. 披露 ----------
  const intakeBlocked = steps.find((step) => step.step === 'intake')?.status === 'blocked';
  const evidenceBlocked = steps.find((step) => step.step === 'evidence')?.status === 'blocked';
  const computeBlocked = steps.find((step) => step.step === 'computation')?.status === 'blocked';
  const reviewBlocked = steps.find((step) => step.step === 'review')?.status === 'blocked';
  const identificationBlocked = steps.find((step) => step.step === 'identification')?.status === 'blocked';

  let status;
  if (intakeBlocked || evidenceBlocked || computeBlocked || reviewBlocked) status = 'blocked';
  else if (identificationBlocked) {
    const code = steps.find((step) => step.step === 'identification')?.code;
    const fatal = new Set([
      CODES.CLAIM_LANGUAGE_OVERREACH,
      CODES.IDENTIFICATION_MISSING_FIELD,
      CODES.IDENTIFICATION_STALE_CONFIRMATION,
      CODES.IDENTIFICATION_HASH_MISMATCH,
    ]);
    status = fatal.has(code) ? 'blocked' : 'draft';
  } else status = 'verified-demo';
  // 因果/预测没有估计，不能算「已验证的演示结论」，最高只能是草稿。
  if (status === 'verified-demo' && (researchType === 'causal' || researchType === 'prediction')) {
    status = 'draft';
  }

  const claims = computationResult ? collectClaims(computationResult, conclusionClass) : [];
  const quant = computationResult && route === 'quant'
    ? {
        manifest: input.quantManifest ?? null,
        periodCount: computationResult.modules.find((module) => module.moduleId === 'quant')?.periods?.length ?? 0,
        verifiedPeriodCount: verification?.summary?.periodsPassed ?? 0,
        metrics: computationResult.modules.find((module) => module.moduleId === 'quant')?.metrics ?? null,
        confirmatory: false,
        confirmatoryBlocks: manifest?.confirmatoryBlocks ?? [CODES.QUANT_CONFIRMATORY_BLOCKED],
      }
    : null;

  const resultPayload = {
    status,
    researchType,
    conclusionClass,
    confirmatory: false,
    steps: steps.map(({ step, status: state, code }) => ({ step, status: state, code })),
    claims: claims.map(({ claimId, method, class: cls, value, unit }) => ({ claimId, method, class: cls, value, unit })),
    quant: quant ? { periodCount: quant.periodCount, verifiedPeriodCount: quant.verifiedPeriodCount, confirmatory: false } : null,
    identification: identification ? { cardHash: identification.cardHash, designComplete: identification.designComplete, confirmed: identification.confirmed } : null,
  };

  const hashes = {
    snapshot: snapshot ? hashOf(snapshot.evidence) : null,
    citations: ledger?.hash ?? null,
    identification: identification?.cardHash ?? null,
    manifest: manifest?.hash ?? null,
    result: hashOf(resultPayload),
  };

  const study = {
    schemaVersion: STUDY_SCHEMA_VERSION,
    caseId,
    researchType,
    question,
    status,
    conclusionClass,
    confirmatory: false,
    asOf: snapshot?.asOf ?? null,
    snapshotId: snapshot?.snapshotId ?? null,
    synthetic: true,
    route,
    steps,
    failureCode: firstBlocked(steps)?.code ?? null,
    reasonCodes: collectReasonCodes(steps, manifest),
    facts: factsInput.map((fact) => ({
      factId: String(fact.factId ?? ''),
      text: String(fact.text ?? ''),
      citationIds: Array.isArray(fact.citationIds) ? [...fact.citationIds] : [],
    })),
    snapshotEvidence: snapshot ? structuredClone(snapshot.evidence) : null,
    citations: ledger
      ? {
          hash: ledger.hash,
          entries: ledger.entries,
          verifiedIds: ledger.verifiedIds,
          errors: ledger.errors,
          warnings: ledger.warnings,
          list: renderCitationList(ledger),
        }
      : null,
    identification,
    quant,
    computation: {
      route,
      claims,
      verification: verification
        ? { ok: verification.ok, summary: verification.summary, failures: verification.failures }
        : null,
    },
    hashes,
    limitations: [...new Set(limitations)],
    mode: { id: mode.id, version: mode.version, language: mode.language },
    runtime: { node: process.versions.node },
    aiUsage: { used: false, note: '确定性脚本执行既有模块，无模型生成内容' },
  };

  study.report = renderStudyReport(study);
  study.fingerprint = hashOf(resultPayload);

  if (status === 'blocked') {
    steps.push(stepRecord('disclosure', 'blocked', study.failureCode, '报告标记 blocked：不发布结论'));
  } else {
    steps.push(stepRecord('disclosure', 'ok', null, `报告状态 ${status}；来源 ${study.citations?.list.length ?? 0} 条`));
  }
  study.steps = steps;
  study.report = renderStudyReport(study);
  return study;
}

/** 稳定指纹：只由内容决定；同一输入复跑必须一致。 */
export function studyFingerprint(study) {
  return study.fingerprint ?? hashOf({
    status: study.status,
    researchType: study.researchType,
    conclusionClass: study.conclusionClass,
    steps: study.steps.map(({ step, status: state, code }) => ({ step, status: state, code })),
    claims: study.computation?.claims?.map(({ claimId, method, class: cls, value, unit }) => ({ claimId, method, class: cls, value, unit })),
    hashes: study.hashes,
  });
}

/**
 * 复现回放：重跑同一输入并对比指纹。
 * @returns {{study:object, matches:boolean, fingerprint:string, expected:string|null}}
 */
export function replayStudy(input, { expectedFingerprint = null, mode } = {}) {
  const study = runStudy(input, mode ? { mode } : {});
  const fingerprint = studyFingerprint(study);
  return {
    study,
    fingerprint,
    expected: expectedFingerprint,
    matches: expectedFingerprint === null ? true : expectedFingerprint === fingerprint,
  };
}
