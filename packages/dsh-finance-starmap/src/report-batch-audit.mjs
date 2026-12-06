import { parseInstant } from './time.mjs';

function instant(value) {
  try { return parseInstant(value).ms; }
  catch { return null; }
}

// 重放结果来自可信快照。这里检查研报导出与可信结果之间的字段投影。
export function auditReportClaims(candidate, replayed) {
  if (!Array.isArray(candidate?.claims) || !Array.isArray(replayed?.claims)) {
    throw new TypeError('候选与重放报告必须提供 claims 数组');
  }
  const cutoff = instant(replayed.asOf?.text);
  if (cutoff === null) throw new TypeError('重放报告缺少有效时点');
  const findings = [];
  const add = (code, claimId, field, context = {}) => findings.push({ code, claimId, field, ...context });
  if (candidate.symbol !== replayed.symbol) add('SYMBOL_MISMATCH', null, 'symbol');
  if (instant(candidate.asOf?.text) !== cutoff) add('ASOF_MISMATCH', null, 'asOf');
  const expectedClaims = new Map(replayed.claims.map((row) => [row.claimId, row]));
  if (expectedClaims.size !== replayed.claims.length) throw new TypeError('重放报告包含重复主张');
  const checked = new Set();
  for (const actual of candidate.claims) {
    const id = actual?.claimId ?? null;
    const expected = expectedClaims.get(id);
    if (!expected) {
      add('CLAIM_UNKNOWN', id, 'claimId');
      continue;
    }
    if (checked.has(id)) {
      add('CLAIM_DUPLICATE', id, 'claimId');
      continue;
    }
    checked.add(id);
    for (const [field, code] of [
      ['value', 'CLAIM_VALUE'], ['display', 'CLAIM_DISPLAY'], ['unit', 'CLAIM_UNIT'],
      ['currency', 'CLAIM_CURRENCY'], ['method', 'CLAIM_METHOD'], ['label', 'CLAIM_LABEL'], ['moduleId', 'CLAIM_MODULE'],
    ]) {
      if (actual[field] !== expected[field]) add(code, id, field);
    }
    if (!Array.isArray(actual.evidence)) {
      add('CITATIONS_MISSING', id, 'evidence');
      continue;
    }
    const expectedEvidence = new Map(expected.evidence.map((row) => [row.evidenceId, row]));
    const cited = new Set();
    for (const citation of actual.evidence) {
      const evidenceId = citation?.evidenceId ?? null;
      const reference = expectedEvidence.get(evidenceId);
      const data = { evidenceId };
      if (!reference) {
        add('CITATION_UNKNOWN', id, 'evidenceId', data);
        continue;
      }
      if (cited.has(evidenceId)) {
        add('CITATION_DUPLICATE', id, 'evidenceId', data);
        continue;
      }
      cited.add(evidenceId);
      if (citation.period !== reference.period) add('CITATION_PERIOD', id, 'period', data);
      if (citation.unit !== reference.unit) add('CITATION_UNIT', id, 'unit', data);
      const time = instant(citation.disclosedAt);
      if (time === null) add('CITATION_TIME_INVALID', id, 'disclosedAt', data);
      else if (time > cutoff) add('CITATION_AFTER_ASOF', id, 'disclosedAt', data);
      else if (time !== instant(reference.disclosedAt)) add('CITATION_TIME_MISMATCH', id, 'disclosedAt', data);
    }
    for (const evidenceId of expectedEvidence.keys()) {
      if (!cited.has(evidenceId)) add('CITATION_MISSING', id, 'evidenceId', { evidenceId });
    }
  }
  for (const id of expectedClaims.keys()) if (!checked.has(id)) add('CLAIM_MISSING', id, 'claimId');
  return { ok: findings.length === 0, matchedClaimIds: checked.size, expectedClaims: expectedClaims.size, findings };
}
