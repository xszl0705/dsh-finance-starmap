// 量化口径清单（结构化 manifest）。缺项就不给确认性结论。
// 三类偏差必须显式声明：退市成分、时点分类（PIT/重述）、卖空假设；
// 另需写明上游局限、样本切分、搜索次数与多重检验校正。
// 本轮不实现回测切分与校正算法，因此 confirmatory 恒为 false，并给出具体原因码。
import { CODES } from './errors.mjs';
import { hashOf } from './canonical.mjs';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

const SECTION_CODES = {
  delisting: CODES.MANIFEST_DELISTING_MISSING,
  pointInTime: CODES.MANIFEST_PIT_MISSING,
  shortSelling: CODES.MANIFEST_SHORT_SELLING_MISSING,
  upstreamLimits: CODES.MANIFEST_UPSTREAM_LIMITS_MISSING,
  sampleSplit: CODES.MANIFEST_SAMPLE_SPLIT_MISSING,
  trials: CODES.MANIFEST_TRIALS_MISSING,
};

const REQUIRED_SECTIONS = Object.keys(SECTION_CODES);

/**
 * 校验量化口径清单。
 * @param {unknown} manifest
 * @returns {{ok:boolean, errors:object[], limitations:string[], confirmatory:false, confirmatoryBlocks:string[], hash:string|null, declared:object}}
 */
export function validateQuantManifest(manifest) {
  const errors = [];
  const limitations = [];
  const confirmatoryBlocks = [];

  if (!isPlainObject(manifest)) {
    return {
      ok: false,
      errors: REQUIRED_SECTIONS.map((section) => ({
        code: SECTION_CODES[section],
        message: `量化口径清单缺少 ${section}`,
        field: section,
      })),
      limitations: ['没有量化口径清单：只能做逐时点观察，不给确认性结论'],
      confirmatory: false,
      confirmatoryBlocks: [CODES.QUANT_CONFIRMATORY_BLOCKED],
      hash: null,
      declared: null,
    };
  }

  for (const section of REQUIRED_SECTIONS) {
    if (manifest[section] === undefined || manifest[section] === null) {
      errors.push({
        code: SECTION_CODES[section],
        message: `量化口径清单缺少 ${section}`,
        field: section,
      });
    }
  }

  const delisting = isPlainObject(manifest.delisting) ? manifest.delisting : null;
  if (delisting) {
    const policy = textOf(delisting.policy);
    if (!['excluded', 'included'].includes(policy)) {
      errors.push({
        code: CODES.MANIFEST_DELISTING_MISSING,
        message: 'delisting.policy 必须是 excluded 或 included',
        field: 'delisting.policy',
      });
    }
    if (policy === 'included') {
      const rate = delisting.coverageRate;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
        errors.push({
          code: CODES.MANIFEST_DELISTING_MISSING,
          message: '纳入退市样本时必须给出 0..1 的 coverageRate',
          field: 'delisting.coverageRate',
        });
      }
    }
    if (textOf(delisting.method) === '') {
      errors.push({
        code: CODES.MANIFEST_DELISTING_MISSING,
        message: 'delisting.method 必须说明退市处理办法',
        field: 'delisting.method',
      });
    }
  }

  const pit = isPlainObject(manifest.pointInTime) ? manifest.pointInTime : null;
  if (pit) {
    const classification = pit.classification;
    if (classification !== true && classification !== 'full') {
      errors.push({
        code: CODES.MANIFEST_PIT_MISSING,
        message: 'pointInTime.classification 必须为 true 或 full（时点分类已覆盖）',
        field: 'pointInTime.classification',
      });
    }
    if (!['as-of', 'final'].includes(textOf(pit.restatementPolicy))) {
      errors.push({
        code: CODES.MANIFEST_PIT_MISSING,
        message: 'pointInTime.restatementPolicy 必须是 as-of 或 final',
        field: 'pointInTime.restatementPolicy',
      });
    }
    if (textOf(pit.vintageSource) === '') {
      errors.push({
        code: CODES.MANIFEST_PIT_MISSING,
        message: 'pointInTime.vintageSource 必须说明版本来源',
        field: 'pointInTime.vintageSource',
      });
    }
    if (textOf(pit.restatementPolicy) === 'final') {
      limitations.push('使用最终重述值（final）而非当时可见版本，存在前视风险，不能称样本外验证');
      confirmatoryBlocks.push(CODES.MANIFEST_PIT_MISSING);
    }
  }

  const shortSelling = isPlainObject(manifest.shortSelling) ? manifest.shortSelling : null;
  if (shortSelling) {
    if (typeof shortSelling.assumed !== 'boolean') {
      errors.push({
        code: CODES.MANIFEST_SHORT_SELLING_MISSING,
        message: 'shortSelling.assumed 必须是布尔值（是否假设可卖空）',
        field: 'shortSelling.assumed',
      });
    }
    if (shortSelling.assumed === true) {
      const cost = shortSelling.borrowCostBps;
      if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) {
        errors.push({
          code: CODES.MANIFEST_SHORT_SELLING_MISSING,
          message: '假设可卖空时必须给出非负 borrowCostBps',
          field: 'shortSelling.borrowCostBps',
        });
      }
      if (textOf(shortSelling.locate) === '') {
        errors.push({
          code: CODES.MANIFEST_SHORT_SELLING_MISSING,
          message: '假设可卖空时必须说明券源/locate 假设',
          field: 'shortSelling.locate',
        });
      }
      limitations.push('结果含卖空信号：依赖借券可得性与成本假设，非无摩擦收益');
      confirmatoryBlocks.push(CODES.MANIFEST_SHORT_SELLING_MISSING);
    }
  }

  const upstream = manifest.upstreamLimits;
  if (!Array.isArray(upstream) || upstream.length === 0) {
    errors.push({
      code: CODES.MANIFEST_UPSTREAM_LIMITS_MISSING,
      message: 'upstreamLimits 必须至少列一条已知上游局限',
      field: 'upstreamLimits',
    });
  } else {
    for (const [index, item] of upstream.entries()) {
      if (!isPlainObject(item) || textOf(item.description) === '') {
        errors.push({
          code: CODES.MANIFEST_UPSTREAM_LIMITS_MISSING,
          message: `upstreamLimits[${index}] 缺少 description`,
          field: `upstreamLimits[${index}]`,
        });
      }
    }
  }

  const split = isPlainObject(manifest.sampleSplit) ? manifest.sampleSplit : null;
  if (split) {
    const design = textOf(split.design);
    if (!['none', 'train-test', 'walk-forward'].includes(design)) {
      errors.push({
        code: CODES.MANIFEST_SAMPLE_SPLIT_MISSING,
        message: 'sampleSplit.design 必须是 none/train-test/walk-forward',
        field: 'sampleSplit.design',
      });
    }
    if (design === 'none') {
      limitations.push('未做训练/验证切分：不得声称样本外或预测验证');
      confirmatoryBlocks.push(CODES.QUANT_SAMPLE_SPLIT_UNVERIFIED);
    } else if (split.implemented !== true) {
      errors.push({
        code: CODES.MANIFEST_SAMPLE_SPLIT_MISSING,
        message: '声明了切分设计，但 implemented !== true：本轮引擎未实现该切分',
        field: 'sampleSplit.implemented',
      });
      confirmatoryBlocks.push(CODES.QUANT_SAMPLE_SPLIT_UNVERIFIED);
    }
  }

  const trials = isPlainObject(manifest.trials) ? manifest.trials : null;
  let nTrials = null;
  let correction = null;
  if (trials) {
    nTrials = trials.nTrials;
    correction = textOf(trials.correction);
    if (!Number.isInteger(nTrials) || nTrials < 1) {
      errors.push({
        code: CODES.MANIFEST_TRIALS_MISSING,
        message: 'trials.nTrials 必须是 >=1 的整数（探索性搜索次数）',
        field: 'trials.nTrials',
      });
    }
    if (!['none', 'bonferroni', 'holm', 'bh'].includes(correction)) {
      errors.push({
        code: CODES.MANIFEST_TRIALS_MISSING,
        message: 'trials.correction 必须是 none/bonferroni/holm/bh',
        field: 'trials.correction',
      });
    }
    if (Number.isInteger(nTrials) && nTrials > 1) {
      limitations.push(`探索性搜索 ${nTrials} 次：结果只能视为探索性，不进入确认性结论`);
      if (correction === 'none') {
        confirmatoryBlocks.push(CODES.MANIFEST_TRIALS_MISSING);
        limitations.push('搜索次数 >1 且未声明多重检验校正，确认性结论被阻断');
      } else if (trials.correctionImplemented !== true) {
        errors.push({
          code: CODES.QUANT_CORRECTION_NOT_IMPLEMENTED,
          message: '仅标注了校正方法但未实现校正计算，不能声称已校正',
          field: 'trials.correctionImplemented',
        });
        confirmatoryBlocks.push(CODES.QUANT_CORRECTION_NOT_IMPLEMENTED);
      }
    }
  }

  // 本轮引擎能力边界：即使清单齐全，也不具备确认性回测所需的切分/校正实现。
  if (!confirmatoryBlocks.includes(CODES.QUANT_SAMPLE_SPLIT_UNVERIFIED)) {
    confirmatoryBlocks.push(CODES.QUANT_SAMPLE_SPLIT_UNVERIFIED);
  }
  limitations.push('本轮未实现完整回测栈（切分、校正、退市成分重建），确认性结论一律不发布');

  const declared = {
    delisting: delisting
      ? { policy: textOf(delisting.policy), coverageRate: delisting.coverageRate ?? null, method: textOf(delisting.method) }
      : null,
    pointInTime: pit
      ? {
          classification: pit.classification,
          restatementPolicy: textOf(pit.restatementPolicy),
          vintageSource: textOf(pit.vintageSource),
        }
      : null,
    shortSelling: shortSelling
      ? { assumed: shortSelling.assumed, borrowCostBps: shortSelling.borrowCostBps ?? null, locate: textOf(shortSelling.locate) }
      : null,
    upstreamLimits: Array.isArray(upstream)
      ? upstream.map((item) => ({ id: textOf(item?.id), description: textOf(item?.description), impact: textOf(item?.impact) }))
      : [],
    sampleSplit: split ? { design: textOf(split.design), implemented: split.implemented === true } : null,
    trials: trials ? { nTrials, correction, correctionImplemented: trials.correctionImplemented === true } : null,
  };

  return {
    ok: errors.length === 0,
    errors,
    limitations: [...new Set(limitations)],
    confirmatory: false,
    confirmatoryBlocks: [...new Set(confirmatoryBlocks)],
    hash: hashOf(declared),
    declared,
  };
}

/** 供报告渲染的口径表。 */
export function manifestDisclosureRows(manifest) {
  const result = validateQuantManifest(manifest);
  const d = result.declared;
  return [
    ['退市成分', d?.delisting ? `${d.delisting.policy}；${d.delisting.method}${d.delisting.coverageRate !== null ? `；覆盖率 ${d.delisting.coverageRate}` : ''}` : '未声明'],
    ['时点分类（PIT）', d?.pointInTime ? `分类 ${String(d.pointInTime.classification)}；重述口径 ${d.pointInTime.restatementPolicy}；版本源 ${d.pointInTime.vintageSource}` : '未声明'],
    ['卖空假设', d?.shortSelling ? (d.shortSelling.assumed ? `假设可卖空；借券成本 ${d.shortSelling.borrowCostBps}bp；券源 ${d.shortSelling.locate}` : '不假设卖空') : '未声明'],
    ['样本切分', d?.sampleSplit ? `${d.sampleSplit.design}${d.sampleSplit.implemented ? '（已实现）' : '（未实现）'}` : '未声明'],
    ['搜索次数/校正', d?.trials ? `nTrials=${d.trials.nTrials}；correction=${d.trials.correction}${d.trials.correctionImplemented ? '' : '（未实现校正计算）'}` : '未声明'],
  ];
}
