// 引文小台账（合成，离线）。只做本地记录与一致性校验，不声称联网双源核验。
// 规则：
//   1) 稳定 ID + 来源类别 + 标题/作者/年份/定位/短摘录，缺一即报错；
//   2) 同 ID 重复、同来源同字段冲突、交叉核对不独立、条目伪造、仅在线未验证，都给出明确错误码；
//   3) 只有 verification.mode 为 independent-hit 或 manual-check 的条目才能进正文。
import { CODES } from './errors.mjs';
import { hashOf } from './canonical.mjs';

export const CITATION_ID_RE = /^CIT-[A-Z]{3,8}-\d{3}$/;

export const SOURCE_CLASSES = Object.freeze({
  regulatory: '监管披露',
  exchange: '交易所',
  statistical: '统计机构',
  academic: '学术文献',
  company: '公司公告',
  vendor: '授权数据商',
  synthetic: '合成资料',
});

const VERIFICATION_MODES = new Set(['independent-hit', 'manual-check', 'unverified-online']);
const REQUIRED = ['citationId', 'sourceClass', 'title', 'author', 'year', 'locator', 'quote', 'verification'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function error(code, message, detail = {}) {
  return { code, message, detail };
}

/**
 * 校验引文台账。
 * @param {unknown} entries
 * @returns {{ok:boolean, entries:object[], verifiedIds:string[], errors:object[], warnings:string[], hash:string}}
 */
export function validateCitations(entries) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(entries)) {
    return {
      ok: false,
      entries: [],
      verifiedIds: [],
      errors: [error(CODES.CITATION_MISSING_FIELD, 'citations 必须是数组')],
      warnings,
      hash: null,
    };
  }
  if (entries.length === 0) {
    errors.push(error(CODES.CITATION_MISSING_FIELD, '引文台账为空：正文事实没有可用来源'));
  }

  const seen = new Map();
  const normalized = [];
  for (const [index, raw] of entries.entries()) {
    const where = `citations[${index}]`;
    if (!isPlainObject(raw)) {
      errors.push(error(CODES.CITATION_MISSING_FIELD, `${where} 必须是对象`));
      continue;
    }
    for (const field of REQUIRED) {
      if (raw[field] === undefined || raw[field] === null) {
        errors.push(error(CODES.CITATION_MISSING_FIELD, `${where}.${field} 必填`, { field, index }));
      }
    }
    const citationId = textOf(raw.citationId);
    if (!CITATION_ID_RE.test(citationId)) {
      errors.push(
        error(CODES.CITATION_MISSING_FIELD, `${where}.citationId 不符合 CIT-* 稳定 ID 规则: ${citationId}`, {
          citationId,
        }),
      );
    }
    if (seen.has(citationId)) {
      errors.push(
        error(CODES.CITATION_DUPLICATE_ID, `引文 ID 重复: ${citationId}`, {
          citationId,
          indexes: [seen.get(citationId).index, index],
        }),
      );
    }

    const sourceClass = textOf(raw.sourceClass);
    if (!Object.hasOwn(SOURCE_CLASSES, sourceClass)) {
      errors.push(
        error(CODES.CITATION_UNKNOWN_SOURCE_CLASS, `${where}.sourceClass 未知: ${sourceClass}`, {
          citationId,
          allowed: Object.keys(SOURCE_CLASSES),
        }),
      );
    }

    const title = textOf(raw.title);
    const author = textOf(raw.author);
    const year = raw.year;
    if (!Number.isInteger(year) || year < 1900 || year > 2100) {
      errors.push(
        error(CODES.CITATION_MISSING_FIELD, `${where}.year 必须是 1900..2100 的整数`, { citationId, year }),
      );
    }

    const locator = raw.locator;
    const locatorKeys = isPlainObject(locator) ? Object.keys(locator).filter((key) => textOf(locator[key]) !== '') : [];
    const hasQuote = textOf(raw.quote).length >= 8;
    if (locatorKeys.length === 0) {
      errors.push(
        error(CODES.CITATION_MISSING_LOCATOR, `${where}.locator 必须给出页码/表格/章节等定位`, { citationId }),
      );
    }
    if (!hasQuote) {
      errors.push(
        error(CODES.CITATION_MISSING_LOCATOR, `${where}.quote 必须给出至少 8 字的原文短摘录`, { citationId }),
      );
    } else if (textOf(raw.quote).length > 240) {
      errors.push(
        error(CODES.CITATION_MISSING_LOCATOR, `${where}.quote 超过 240 字，请截取短摘录`, {
          citationId,
          length: textOf(raw.quote).length,
        }),
      );
    }

    const verification = raw.verification;
    if (!isPlainObject(verification) || !VERIFICATION_MODES.has(verification.mode)) {
      errors.push(
        error(CODES.CITATION_MISSING_FIELD, `${where}.verification.mode 必须是 independent-hit/manual-check/unverified-online`, {
          citationId,
        }),
      );
    }

    const synthetic = raw.synthetic === true;
    // 合成条目不得伪装成真实 DOI/URL：本轮不联网，也不制造「看起来真」的标识。
    const forgedKeys = ['doi', 'isbn', 'url', 'permalink'].filter((key) => textOf(raw[key]) !== '');
    if (synthetic && forgedKeys.length > 0) {
      errors.push(
        error(CODES.CITATION_SYNTHETIC_FORGERY, `${where} 是合成条目，不得编造 ${forgedKeys.join('/')}`, {
          citationId,
          fields: forgedKeys,
        }),
      );
    }
    if (!synthetic && textOf(raw.doi) !== '' && !/^10\.\d{4,9}\//.test(textOf(raw.doi))) {
      errors.push(
        error(CODES.CITATION_SYNTHETIC_FORGERY, `${where}.doi 形式不合法，疑似伪造标识`, { citationId }),
      );
    }

    const sourceKey = `${author.toLowerCase()}|${title.toLowerCase()}`;
    const entry = {
      citationId,
      sourceClass,
      title,
      author,
      year,
      locator: isPlainObject(locator) ? { ...locator } : {},
      quote: textOf(raw.quote),
      verification: isPlainObject(verification) ? { ...verification } : { mode: 'unverified-online' },
      synthetic,
      supports: Array.isArray(raw.supports) ? [...raw.supports] : [],
      note: textOf(raw.note) || null,
      sourceKey,
    };
    normalized.push(entry);
    if (!seen.has(citationId)) seen.set(citationId, { index, entry });
  }

  // 同一来源的字段冲突：标题+作者相同，但年份/出版者不同。
  const bySource = new Map();
  for (const entry of normalized) {
    if (!bySource.has(entry.sourceKey)) bySource.set(entry.sourceKey, []);
    bySource.get(entry.sourceKey).push(entry);
  }
  for (const [sourceKey, group] of bySource) {
    const years = new Set(group.map((entry) => entry.year));
    const publishers = new Set(group.map((entry) => textOf(entry.locator.publisher)).filter(Boolean));
    if (years.size > 1 || publishers.size > 1) {
      errors.push(
        error(CODES.CITATION_FIELD_CONFLICT, `同一来源的年份/出版者不一致: ${sourceKey}`, {
          citationIds: group.map((entry) => entry.citationId),
          years: [...years],
          publishers: [...publishers],
        }),
      );
    }
  }

  // 交叉命中必须真的来自另一个来源；合成对合成的「独立命中」只能算本地演示。
  const byId = new Map(normalized.map((entry) => [entry.citationId, entry]));
  for (const entry of normalized) {
    const mode = entry.verification.mode;
    if (mode === 'independent-hit') {
      const crossId = textOf(entry.verification.crossSourceId);
      const cross = byId.get(crossId);
      if (!crossId || !cross) {
        errors.push(
          error(CODES.CITATION_NOT_INDEPENDENT, `${entry.citationId} 声明独立命中，但缺少有效的 crossSourceId`, {
            citationId: entry.citationId,
            crossSourceId: crossId || null,
          }),
        );
      } else if (cross.sourceKey === entry.sourceKey) {
        errors.push(
          error(CODES.CITATION_NOT_INDEPENDENT, `${entry.citationId} 的交叉来源与自身同源，不算独立命中`, {
            citationId: entry.citationId,
            crossSourceId: crossId,
          }),
        );
      } else if (entry.synthetic || cross.synthetic) {
        warnings.push(`${entry.citationId} 的独立命中来自合成记录，仅演示本地一致性，不构成真实双源核验`);
      }
    }
    if (mode === 'manual-check' && textOf(entry.verification.reviewer) === '') {
      errors.push(
        error(CODES.CITATION_MISSING_FIELD, `${entry.citationId} 的 manual-check 缺少 reviewer`, {
          citationId: entry.citationId,
        }),
      );
    }
    if (mode === 'unverified-online') {
      warnings.push(`${entry.citationId} 仅在线未验证，不得进入正文`);
    }
  }

  const verifiedIds = normalized
    .filter((entry) => entry.verification.mode !== 'unverified-online')
    .map((entry) => entry.citationId)
    .filter((id) => !errors.some((item) => item.detail?.citationId === id));

  return {
    ok: errors.length === 0,
    entries: normalized,
    verifiedIds,
    errors,
    warnings,
    hash: normalized.length > 0 ? hashOf(normalized.map(({ sourceKey, ...rest }) => rest)) : null,
  };
}

/** 正文引用编号：按稳定 ID 排序后 1 起编号，只给已验证条目。 */
export function citationNumbering(verifiedIds) {
  const ordered = [...new Set(verifiedIds)].sort();
  const numbers = new Map();
  ordered.forEach((id, index) => numbers.set(id, index + 1));
  return { ordered, numbers };
}

/** 事实引用检查：返回缺号/未验证/不存在的引用。 */
export function checkFactCitations(facts, ledger) {
  const problems = [];
  const verified = new Set(ledger.verifiedIds);
  for (const [index, fact] of (Array.isArray(facts) ? facts : []).entries()) {
    const ids = Array.isArray(fact?.citationIds) ? fact.citationIds : [];
    if (ids.length === 0) {
      problems.push(
        error(CODES.CITATION_MISSING_FIELD, `facts[${index}] 没有引文编号，事实无来源`, { factId: fact?.factId ?? null }),
      );
      continue;
    }
    for (const id of ids) {
      if (!ledger.entries.some((entry) => entry.citationId === id)) {
        problems.push(
          error(CODES.CITATION_MISSING_FIELD, `facts[${index}] 引用了台账中不存在的条目: ${id}`, {
            factId: fact?.factId ?? null,
            citationId: id,
          }),
        );
        continue;
      }
      if (!verified.has(id)) {
        problems.push(
          error(CODES.CITATION_UNVERIFIED, `facts[${index}] 引用的条目未通过验证: ${id}`, {
            factId: fact?.factId ?? null,
            citationId: id,
          }),
        );
      }
    }
  }
  return problems;
}

/** 正文渲染只认已验证条目；返回带编号的行。 */
export function renderCitationList(ledger) {
  const { ordered, numbers } = citationNumbering(ledger.verifiedIds);
  const byId = new Map(ledger.entries.map((entry) => [entry.citationId, entry]));
  return ordered.map((id) => {
    const entry = byId.get(id);
    return {
      number: numbers.get(id),
      citationId: id,
      text: `${entry.title} / ${entry.author} / ${entry.year} / ${SOURCE_CLASSES[entry.sourceClass]} / ${describeLocator(entry.locator)}`,
      quote: entry.quote,
      verification: entry.verification.mode,
      synthetic: entry.synthetic,
    };
  });
}

function describeLocator(locator) {
  const parts = [];
  if (locator.page !== undefined) parts.push(`p.${locator.page}`);
  if (locator.table !== undefined) parts.push(`表 ${locator.table}`);
  if (locator.section !== undefined) parts.push(`节 ${locator.section}`);
  if (locator.paragraph !== undefined) parts.push(`段 ${locator.paragraph}`);
  if (locator.publisher !== undefined) parts.push(String(locator.publisher));
  return parts.length > 0 ? parts.join('，') : '未提供定位';
}
