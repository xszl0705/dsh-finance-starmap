// 复现导出（纯 Node 标准库）。
// 原则：
//   1) 只写规范化后的输入、结构化结果与实算哈希；不写当前时间、不把自身哈希写进被哈希的内容；
//   2) 校验函数重算每个哈希：换数据、换结论、换步骤状态都会导致匹配失败；
//   3) 记录模式/运行时版本、合成数据标记、AI 用途、缺失项与审计路径。
import { canonicalJson, hashOf } from './canonical.mjs';
import { validateQuantManifest } from './manifest.mjs';

export const REPRO_SCHEMA_VERSION = '2.0.0';

function hashInputs(inputs) {
  return hashOf({
    caseId: inputs.caseId,
    researchType: inputs.researchType,
    question: inputs.question,
    snapshot: inputs.snapshot ?? null,
    citations: inputs.citations ?? [],
    identification: inputs.identification?.card ?? null,
    manifest: inputs.manifest?.declared ?? null,
  });
}

/**
 * 生成可复核复现包。
 * @param {object} study runStudy 的返回
 * @param {{mode?: object, runtime?: object}} options
 */
export function buildStudyBundle(study, { mode = study.mode, runtime = study.runtime } = {}) {
  const snapshotData = study.snapshotEvidence;
  if (!snapshotData) {
    throw new Error('缺少规范化快照证据：请用 runStudy 返回值构建复现包');
  }
  const declaration = study.quant?.manifest ? validateQuantManifest(study.quant.manifest).declared : null;
  const inputs = {
    caseId: study.caseId,
    researchType: study.researchType,
    question: study.question,
    snapshot: { snapshotId: study.snapshotId, asOf: study.asOf, evidence: snapshotData },
    citations: (study.citations?.entries ?? []).map(({ sourceKey, ...rest }) => rest),
    identification: study.identification ? { card: JSON.parse(study.identification.hashInput), hash: study.identification.cardHash } : null,
    manifest: declaration ? { declared: declaration, hash: validateQuantManifest(study.quant.manifest).hash } : null,
    hashes: { ...study.hashes },
  };
  inputs.hashes.input = hashInputs(inputs);

  const result = {
    status: study.status,
    researchType: study.researchType,
    conclusionClass: study.conclusionClass,
    confirmatory: study.confirmatory,
    failureCode: study.failureCode,
    reasonCodes: [...study.reasonCodes],
    steps: study.steps.map(({ step, status, code }) => ({ step, status, code })),
    claims: (study.computation?.claims ?? []).map(({ claimId, method, class: cls, value, unit, currency }) => ({
      claimId,
      method,
      class: cls,
      value,
      unit,
      currency,
    })),
    quant: study.quant
      ? {
          periodCount: study.quant.periodCount,
          verifiedPeriodCount: study.quant.verifiedPeriodCount,
          confirmatory: study.quant.confirmatory,
          confirmatoryBlocks: [...study.quant.confirmatoryBlocks],
        }
      : null,
    identification: study.identification
      ? {
          cardHash: study.identification.cardHash,
          designComplete: study.identification.designComplete,
          confirmed: study.identification.confirmed,
          effect: study.identification.effect,
          ci: study.identification.ci,
        }
      : null,
  };
  result.resultHash = hashOf(result);

  const bundle = {
    schemaVersion: REPRO_SCHEMA_VERSION,
    kind: 'finance-research-repro',
    mode: { id: mode.id, version: mode.version, language: mode.language },
    runtime: { node: runtime?.node ?? process.versions.node },
    synthetic: true,
    aiUsage: { used: study.aiUsage?.used === true, note: study.aiUsage?.note ?? '确定性脚本，无模型生成内容' },
    missing: [...(study.limitations ?? [])],
    inputs,
    result,
    auditPath: study.steps.map(({ step, status, code }) => ({ step, status, code })),
  };
  bundle.integrity = { algorithm: 'sha256', bundleHash: hashOf(bundle) };
  return bundle;
}

/**
 * 复核复现包：逐项重算哈希。
 * @returns {{ok:boolean, checks:object[]}}
 */
export function verifyStudyBundle(bundle) {
  const checks = [];
  const record = (id, ok, message, extra = {}) => checks.push({ id, status: ok ? 'pass' : 'fail', message, ...extra });

  if (!bundle || bundle.kind !== 'finance-research-repro' || bundle.schemaVersion !== REPRO_SCHEMA_VERSION) {
    return { ok: false, checks: [{ id: 'schema', status: 'fail', message: '不是 v0.2 复现包或版本不符' }] };
  }

  const { integrity, ...body } = bundle;
  record('bundleHash', integrity?.bundleHash === hashOf(body), '复现包整体哈希一致', {
    expected: integrity?.bundleHash ?? null,
    actual: hashOf(body),
  });

  const inputs = bundle.inputs ?? {};
  const recomputed = { ...inputs.hashes };
  delete recomputed.input;
  record('inputHash', inputs.hashes?.input === hashInputs(inputs), '输入指纹一致', {
    expected: inputs.hashes?.input ?? null,
    actual: hashInputs(inputs),
  });
  record('snapshotHash', recomputed.snapshot === hashOf(inputs.snapshot?.evidence ?? []), '快照证据哈希一致', {
    expected: recomputed.snapshot ?? null,
    actual: hashOf(inputs.snapshot?.evidence ?? []),
  });
  record('citationsHash', recomputed.citations === hashOf(inputs.citations ?? []), '引文台账哈希一致', {
    expected: recomputed.citations ?? null,
    actual: hashOf(inputs.citations ?? []),
  });
  if (inputs.identification) {
    record(
      'identificationHash',
      inputs.identification.hash === hashOf(inputs.identification.card),
      '识别卡哈希一致',
      { expected: inputs.identification.hash, actual: hashOf(inputs.identification.card) },
    );
  } else {
    record('identificationHash', recomputed.identification === null, '未使用识别卡（一致）');
  }
  if (inputs.manifest) {
    record('manifestHash', inputs.manifest.hash === hashOf(inputs.manifest.declared), '口径清单哈希一致', {
      expected: inputs.manifest.hash,
      actual: hashOf(inputs.manifest.declared),
    });
  } else {
    record('manifestHash', recomputed.manifest === null, '未使用口径清单（一致）');
  }

  const { resultHash, ...resultBody } = bundle.result ?? {};
  record('resultHash', resultHash === hashOf(resultBody), '结果哈希一致（换结论会导致失败）', {
    expected: resultHash ?? null,
    actual: hashOf(resultBody),
  });

  // 口径自洽：confirmatory 不允许在没有声明的情况下为 true。
  record('confirmatory', bundle.result?.confirmatory === false, '不发布确认性结论（本轮能力边界）');

  return { ok: checks.every((check) => check.status === 'pass'), checks };
}

/** 生成可复核 JSON 文本（稳定缩进、键序固定）。 */
export function serializeBundle(bundle) {
  return `${JSON.stringify(JSON.parse(canonicalJson(bundle)), null, 2)}\n`;
}
