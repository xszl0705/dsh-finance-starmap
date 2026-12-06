// 审计报告渲染：状态只有 draft / verified-demo / blocked，绝不提供«对外发布»标记。
// 所有数字都从已验证结果字段取，不在这里重新计算。
import { manifestDisclosureRows } from './manifest.mjs';

const STATUS_LABEL = Object.freeze({
  draft: 'draft（草稿：存在未完成或未确认项）',
  'verified-demo': 'verified-demo（合成数据演示：已通过独立复核）',
  blocked: 'blocked（已阻断：不发布结论）',
});

function fmt(value, digits = 6) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'number') return String(value);
  if (!Number.isFinite(value)) return 'null';
  return value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

function typeLabel(type) {
  return {
    description: '描述性研究',
    prediction: '预测研究（方法待定）',
    causal: '因果研究（仅识别设计审阅）',
    valuation: '估值研究',
  }[type] ?? type;
}

function claimClassLabel(cls) {
  return {
    descriptive: '描述性事实',
    evaluative: '逐时点评估',
    valuation: '估值区间（非投资评级）',
    causal: '因果（本轮不产出）',
    predictive: '预测（本轮不产出）',
    none: '无',
  }[cls] ?? String(cls);
}

/**
 * 渲染中文审计报告。
 * @param {object} study runStudy 的返回
 * @returns {string}
 */
export function renderStudyReport(study) {
  const lines = [];
  const c = study.citations;
  const numbers = new Map((c?.list ?? []).map((row) => [row.citationId, row.number]));
  const citationsOf = (ids) =>
    (ids ?? []).map((id) => `[${numbers.get(id) ?? '?'}]`).join('') || '[无来源]';

  lines.push(`# 研究审计报告 · ${study.caseId}`);
  lines.push('');
  lines.push(`- 状态：**${STATUS_LABEL[study.status] ?? study.status}**`);
  lines.push(`- 研究类型：${typeLabel(study.researchType)}（\`${study.researchType}\`）`);
  lines.push(`- 结论层级：${claimClassLabel(study.conclusionClass)}；确认性结论：${study.confirmatory ? '是' : '否'}`);
  lines.push(`- 研究截止（asOf）：${study.asOf}；快照：${study.snapshotId}（合成数据）`);
  lines.push(`- 模式版本：${study.mode.id}@${study.mode.version}`);
  lines.push('');

  lines.push('## 1. 研究问题');
  lines.push('');
  lines.push(study.question);
  lines.push('');

  lines.push('## 2. 结论与允许的口径');
  lines.push('');
  if (study.status === 'blocked') {
    lines.push(`本报告已被阻断，不给出研究结论。首个阻断原因：\`${study.failureCode}\`。`);
  } else if (study.conclusionClass === 'period-evaluation') {
    lines.push('本轮只发布「逐时点评估」：每个决策点独立计算，不构成统计显著、预测、样本外验证或投资评级。');
  } else if (study.conclusionClass === 'design-review') {
    lines.push('本轮只完成识别设计审阅：不估计效应、不运行反驳、不给因果结论。');
  } else if (study.conclusionClass === 'none') {
    lines.push('本轮没有可发布的结论（方法待定）。');
  } else {
    lines.push('以下为合成数据上的描述/估值结果，不构成统计显著、因果结论或投资评级。');
  }
  lines.push('');
  if (study.computation?.claims?.length) {
    lines.push('| 主张 | 类别 | 数值 | 单位 | 币种 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const claim of study.computation.claims) {
      lines.push(`| ${claim.claimId} · ${claim.label} | ${claimClassLabel(claim.class)} | ${fmt(claim.value)} | ${claim.unit} | ${claim.currency} |`);
    }
    lines.push('');
  }

  lines.push('## 3. 关键事实与来源');
  lines.push('');
  if ((study.facts ?? []).length === 0) {
    lines.push('没有进入正文的事实条目。');
  } else {
    for (const fact of study.facts) {
      lines.push(`- ${fact.text} ${citationsOf(fact.citationIds)}`);
    }
  }
  lines.push('');

  if (study.quant) {
    lines.push('## 4. 量化逐时点评估与口径披露');
    lines.push('');
    lines.push(`- 有效决策样本：${study.quant.periodCount}；通过复核：${study.quant.verifiedPeriodCount}`);
    lines.push(`- 聚合指标（仅在同一批分期全部通过复核时发布）：${study.quant.metrics ? `平均净收益 ${fmt(study.quant.metrics.mean)}，胜率 ${fmt(study.quant.metrics.hitRate)}，最大回撤 ${fmt(study.quant.metrics.maxDrawdown)}` : '未发布'}`);
    lines.push(`- 确认性结论：不发布；原因码：${study.quant.confirmatoryBlocks.map((code) => `\`${code}\``).join('、') || '—'}`);
    lines.push('');
    lines.push('| 口径 | 声明 |');
    lines.push('| --- | --- |');
    for (const [key, value] of manifestDisclosureRows(study.quant.manifest)) {
      lines.push(`| ${key} | ${value} |`);
    }
    lines.push('');
  }

  if (study.identification) {
    lines.push('## 5. 因果识别设计审阅');
    lines.push('');
    const id = study.identification;
    lines.push(`- 设计完整性：${id.designComplete ? '完整' : '不完整'}`);
    lines.push(`- 人工确认摘要：${id.confirmed ? '匹配' : '未确认或已失效'}`);
    lines.push(`- 卡片哈希：\`${id.cardHash}\``);
    lines.push(`- 估计状态：${id.estimationStatus}；反驳状态：${id.refutationStatus}`);
    lines.push(`- 效应值：${fmt(id.effect)}；置信区间：${id.ci === null ? 'null' : JSON.stringify(id.ci)}`);
    lines.push('- 结论：不产出因果结论。确认字段只表示卡片与数据版本一致，不表示已证明可识别。');
    if ((id.limitations ?? []).length > 0) {
      for (const item of id.limitations) lines.push(`  - 局限：${item}`);
    }
    lines.push('');
  }

  lines.push('## 6. 审计路径');
  lines.push('');
  lines.push('| 步骤 | 状态 | 原因码 | 说明 |');
  lines.push('| --- | --- | --- | --- |');
  for (const step of study.steps) {
    lines.push(`| ${step.step} | ${step.status} | ${step.code ?? '—'} | ${step.message} |`);
  }
  lines.push('');

  lines.push('## 7. 来源台账');
  lines.push('');
  if ((c?.list ?? []).length === 0) {
    lines.push('无可用来源条目。');
  } else {
    for (const row of c.list) {
      lines.push(`${row.number}. ${row.text}${row.synthetic ? '（合成条目）' : ''}`);
      lines.push(`   - 摘录：「${row.quote}」；核对方式：${row.verification}`);
    }
  }
  if ((c?.warnings ?? []).length > 0) {
    lines.push('');
    for (const warning of c.warnings) lines.push(`- 局限：${warning}`);
  }
  lines.push('');

  lines.push('## 8. 局限与未完成项');
  lines.push('');
  const limitations = study.limitations ?? [];
  if (limitations.length === 0) lines.push('- 未记录额外局限。');
  else for (const item of limitations) lines.push(`- ${item}`);
  lines.push('');

  lines.push('## 9. 可复现指纹');
  lines.push('');
  for (const [key, value] of Object.entries(study.hashes ?? {})) {
    lines.push(`- ${key}：\`${value}\``);
  }
  lines.push(`- 运行时：Node ${study.runtime?.node ?? 'unknown'}；AI 使用：${study.aiUsage?.used ? '是' : '否'}（${study.aiUsage?.note ?? ''}）`);
  lines.push('');
  lines.push('> 本报告为合成数据审计演示，不对外发布，也不构成任何投资建议。');
  return lines.join('\n');
}
