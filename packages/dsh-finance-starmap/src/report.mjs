// 中文报告渲染。合成数据必须醒目标注；被阻断的模块只出现在诊断区，
// 绝不进入「结论」段落——错误不渲染受影响结论。
import { createEvidenceStore } from './evidence.mjs';

const MODULE_LABELS = {
  fundamentals: '基本面',
  valuation: '估值',
  macro: '宏观',
  quant: '量化',
  portfolio: '组合压力',
};

function pct(value) {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(2)}%`;
}

function num(value, digits = 0) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function money(value) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function valueText(claim) {
  if (claim.unit === 'ratio') return pct(claim.value);
  if (claim.unit === 'money-per-share') return `${money(claim.value)} ${claim.currency ?? ''}`.trim();
  if (claim.unit === 'money') return `${money(claim.value)} ${claim.currency ?? ''}`.trim();
  return `${money(claim.value)} ${claim.unit ?? ''}`.trim();
}

function citationText(claim) {
  if (!claim.inputs || claim.inputs.length === 0) return '模型参数，无外部证据依赖';
  return `证据 ${claim.inputs.map((input) => input.evidenceId).join('、')}`;
}

export function renderReport({ result, verification }) {
  const { snapshotId, synthetic, asOf, route, mode, modules, decisionAt } = result;
  const lines = [];
  const activeModules = modules.filter((module) => module.claims.length > 0);
  const blockedModules = modules.filter((module) => module.blocks.length > 0);

  lines.push('# 金融研究报告（合成演示）');
  lines.push('');
  if (synthetic) {
    lines.push(
      '> ⚠️ **合成演示数据**：本报告全部数值来自仓内固定的合成快照，不含任何真实公司、行情或宏观数据，' +
        '**不可用于任何投资决策**。快照 ID：`' + snapshotId + '`。',
    );
    lines.push('');
  }

  lines.push('## 0. 运行记录');
  lines.push('');
  lines.push(`- 模式：${mode.id} v${mode.version}（schemaVersion=${result.schemaVersion}）`);
  lines.push(`- 快照：\`${snapshotId}\`（synthetic=${synthetic}）`);
  lines.push(`- 路由：${route}；决策时点：${decisionAt}；研究时点 asOf：${asOf}`);
  lines.push(`- 模块：${modules.map((module) => `${module.moduleId}=${module.status}`).join('，')}`);
  lines.push(
    `- 验证：${verification ? (verification.ok ? '通过' : `未通过（${verification.summary.failed} 项）`) : '见第 7 节'}`,
  );
  lines.push('');

  lines.push('## 1. 结论');
  lines.push('');
  if (activeModules.length === 0) {
    lines.push('本次运行没有可发布结论（全部模块被阻断），仅输出诊断。');
  } else {
    for (const module of activeModules) {
      lines.push(`### ${MODULE_LABELS[module.moduleId] ?? module.moduleId}`);
      for (const claim of module.claims) {
        lines.push(`- ${claim.label}：**${valueText(claim)}**（${citationText(claim)}）`);
      }
      lines.push('');
    }
  }

  lines.push('## 2. 截至时间与范围');
  lines.push('');
  lines.push(`- 所有判断的截止时点为 ${decisionAt}；仅有披露时间不晚于该时点的证据版本参与结论。`);
  lines.push(
    `- 覆盖实体：${result.entities.map((entity) => `${entity.name}（${entity.entityId}）`).join('、')}。`,
  );
  lines.push('- 会计口径与币种以证据条目自带的 unit/currency 为准，跨口径不一致时阻断对应主张。');
  lines.push('');

  lines.push('## 3. 关键事实');
  lines.push('');
  lines.push('| 指标 | 口径 | 数值 | 单位 | 证据 |');
  lines.push('| --- | --- | --- | --- | --- |');
  const factRows = [];
  for (const module of activeModules) {
    for (const claim of module.claims) {
      for (const input of claim.inputs ?? []) {
        if (factRows.some((row) => row.evidenceId === input.evidenceId)) continue;
        factRows.push({
          evidenceId: input.evidenceId,
          metric: input.metric,
          period: input.period?.label ?? input.observedAt ?? '—',
          value: input.value,
          unit: input.unit,
          currency: input.currency,
          revision: input.revision,
          disclosedAt: input.disclosedAt,
          source: input.source,
        });
      }
    }
  }
  for (const row of factRows) {
    lines.push(
      `| ${row.metric} | ${row.period} · v${row.revision} | ${money(row.value)} | ${row.unit}/${row.currency} | ${row.evidenceId} |`,
    );
  }
  if (factRows.length === 0) lines.push('| — | — | — | — | — |');
  lines.push('');

  lines.push('## 4. 推断、假设与情景');
  lines.push('');
  const valuation = modules.find((module) => module.moduleId === 'valuation');
  if (valuation && valuation.assumptions) {
    lines.push('### 4.1 估值假设');
    for (const item of valuation.assumptions) lines.push(`- ${item}`);
    if (valuation.sensitivity) {
      lines.push('');
      lines.push('**WACC × g 敏感性（每股内在价值）**');
      lines.push('');
      lines.push(`| WACC \\ g | ${valuation.sensitivity.gSteps.map((g) => pct(g)).join(' | ')} |`);
      lines.push(`| --- | ${valuation.sensitivity.gSteps.map(() => '---').join(' | ')} |`);
      for (const row of valuation.sensitivity.grid) {
        const cells = row.cells.map((cell) =>
          cell.usable ? money(cell.perShare) : `不可用（${cell.reason}）`,
        );
        lines.push(`| ${pct(row.wacc)} | ${cells.join(' | ')} |`);
      }
    }
    lines.push('');
  }
  const macro = modules.find((module) => module.moduleId === 'macro');
  if (macro && macro.replay) {
    lines.push('### 4.2 宏观修订回放');
    lines.push('');
    lines.push(
      `- 修订前（${macro.replay.before.decisionAt}）：v${macro.replay.before.revision} = ${money(macro.replay.before.value)}（${macro.replay.before.evidenceId}）`,
    );
    lines.push(
      `- 修订后（${macro.replay.after.decisionAt}）：v${macro.replay.after.revision} = ${money(macro.replay.after.value)}（${macro.replay.after.evidenceId}）`,
    );
    lines.push(`- 修正幅度：${money(macro.replay.delta)}；是否为修订：${macro.replay.revised ? '是' : '否'}`);
    lines.push('');
  }
  const quant = modules.find((module) => module.moduleId === 'quant');
  if (quant && quant.metrics) {
    lines.push('### 4.3 量化逐时点评估');
    lines.push('');
    lines.push(
      `- 观察样本：${quant.metrics.sample} 个决策时点；进入价取决策后首个合格收盘，持有期按日历日计`,
    );
    lines.push(
      `- 平均净收益 ${pct(quant.metrics.mean)}，胜率 ${pct(quant.metrics.hitRate)}`,
    );
    if (quant.metrics.maxDrawdown === null || quant.metrics.maxDrawdown === undefined) {
      lines.push(`- 最大回撤：不发布（${quant.metrics.drawdownNote ?? '可用不重叠窗口不足'}）`);
    } else {
      lines.push(
        `- 最大回撤 ${pct(quant.metrics.maxDrawdown)}（仅用 ${quant.metrics.nonOverlappingWindows} 段时序不重叠窗口；另有 ${quant.metrics.overlappingWindows} 段重叠样本未参与该指标）`,
      );
    }
    lines.push('- 说明：本例没有训练/测试切分，故不称「样本外」；以上为逐时点评估结果。');
    lines.push('');
  }
  const portfolio = modules.find((module) => module.moduleId === 'portfolio');
  if (portfolio && portfolio.scenarios) {
    lines.push('### 4.4 组合压力');
    for (const scenario of portfolio.scenarios) {
      lines.push('');
      lines.push(`**情景 ${scenario.label}**：组合损益 ${pct(scenario.portfolioImpact)}`);
      lines.push('');
      lines.push('| 资产 | 权重 | 冲击 | 贡献 |');
      lines.push('| --- | --- | --- | --- |');
      for (const row of scenario.contributions) {
        lines.push(`| ${row.assetId} | ${pct(row.weight)} | ${pct(row.shock)} | ${pct(row.contribution)} |`);
      }
      if (Number.isFinite(scenario.activeImpact)) {
        lines.push('');
        lines.push(
          `基准损益 ${pct(scenario.benchmarkImpact)}，主动损益 ${pct(scenario.activeImpact)}（覆盖 ${scenario.coverage * 100}%）`,
        );
      }
    }
    lines.push('');
  }

  lines.push('## 5. 风险与反证');
  lines.push('');
  const riskLines = [];
  for (const module of activeModules) {
    for (const note of module.notes ?? []) riskLines.push(`- [${MODULE_LABELS[module.moduleId] ?? module.moduleId}] ${note}`);
  }
  if (blockedModules.length > 0) {
    riskLines.push(`- 存在被阻断的模块/主张（见第 8 节），相关结论不参与本报告的结论段。`);
  }
  riskLines.push('- 合成数据不反映真实披露质量、交易成本结构与市场微观结构。');
  lines.push(...riskLines);
  lines.push('');

  lines.push('## 6. 证据表');
  lines.push('');
  lines.push('| 证据 ID | 实体/指标 | 期间 | 版本 | 观测期 | 披露（可用）时刻 | 抓取时刻 | 来源定位 | 数值 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const store = createEvidenceStore(result.snapshot);
  for (const row of factRows) {
    const entry = store.get(row.evidenceId);
    if (!entry) continue;
    const locator = Object.entries(entry.source.locator)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ');
    lines.push(
      `| ${entry.evidenceId} | ${entry.entityId}/${entry.metric} | ${entry.period?.label ?? '—'} | v${entry.revision} | ${entry.observedAt ?? '—'} | ${entry.disclosedAt} | ${entry.fetchedAt ?? '—'} | ${entry.source.publisher} · ${entry.source.docId} · ${locator} | ${money(entry.value)} ${entry.unit}/${entry.currency} |`,
    );
  }
  lines.push('');

  lines.push('## 7. 验证状态');
  lines.push('');
  lines.push('| 主张 | 方法 | 状态 | 说明 |');
  lines.push('| --- | --- | --- | --- |');
  if (verification) {
    for (const check of verification.checks) {
      if (check.moduleId === 'report') continue;
      lines.push(
        `| ${check.claimId ?? '—'} | ${check.method} | ${check.status === 'pass' ? '通过' : '失败'} | ${check.message} |`,
      );
    }
  } else {
    lines.push('| — | — | 待验证 | — |');
  }
  lines.push('');

  if (blockedModules.length > 0) {
    lines.push('## 8. 阻断诊断（不参与结论）');
    lines.push('');
    for (const module of blockedModules) {
      lines.push(`### ${MODULE_LABELS[module.moduleId] ?? module.moduleId}（status=${module.status}）`);
      for (const block of module.blocks) {
        lines.push(`- \`${block.code}\`：${block.message}`);
      }
      lines.push('');
    }
  }

  if (result.starmapTrace) appendStarmapSections(lines, result.starmapTrace);

  return {
    text: lines.join('\n'),
    evidenceIds: factRows.map((row) => row.evidenceId),
  };
}

/** v0.7 增量：星图覆盖、冲突/证伪与不可判定清单。未传 trace 时完全不调用。 */
function appendStarmapSections(lines, trace) {
  const coverage = trace.coverage ?? {};
  lines.push('## 星图覆盖与留白');
  lines.push('');
  lines.push(`- 点亮星系：${(trace.activatedGalaxies ?? []).join('、') || '无'}`);
  lines.push(
    `- 主星系覆盖率：${coverage.primaryCovered ?? 0}/${coverage.primaryTotal ?? 0}` +
      `（留白 ${coverage.primaryMissing ?? 0} 个主星系维度）`,
  );
  lines.push(
    `- 命中星座 ${(trace.activatedConstellations ?? []).length} 个、触发相关性边 ${(trace.triggeredLinks ?? []).length} 条；星图层级 ${trace.depth ?? 'standard'}，星图版本 v${trace.starmapVersion ?? '2.0.0'}。`,
  );
  lines.push('');

  lines.push('## 星际冲突与证伪挑战');
  lines.push('');
  const conflicts = trace.conflicts ?? [];
  const falsifications = trace.falsifications ?? [];
  if (conflicts.length === 0 && falsifications.length === 0) {
    lines.push('- 本轮未触发星际冲突或证伪挑战。');
  } else {
    for (const conflict of conflicts) {
      lines.push(
        `- 冲突 \`${conflict.linkId}\`（${conflict.severity ?? 'medium'}）：${conflict.from} ⚔️ ${conflict.to} · ${conflict.reason}`,
      );
    }
    for (const falsification of falsifications) {
      lines.push(`- 证伪 \`${falsification.linkId}\`：${falsification.from} → ${falsification.to} · ${falsification.reason}`);
    }
  }
  lines.push('');

  lines.push('## 不可判定与补证清单');
  lines.push('');
  const indeterminables = trace.indeterminables ?? [];
  if (indeterminables.length === 0) {
    lines.push('- 无：全部主星系维度均已获得核验输入。');
  } else {
    for (const item of indeterminables) {
      const tools = (item.neededTools ?? []).join('、');
      lines.push(`- ${item.starId}（${item.name}）：${item.reason}${tools ? `；建议工具：${tools}` : ''}`);
    }
  }
  lines.push('');
}
