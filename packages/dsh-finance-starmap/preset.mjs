// 金融星图模式 v0.7 的宿主侧预设工具插件：
//   - 注册 11 个金融研究工具（含与星图面板同源的 finance_roadmap，v0.7 增 4 个星图动作）；
//   - 额外放行 18 个经审定的只读 DSH 生态工具（行情 / 证据链 / 一手宏观新闻 / 长期记忆）；
//   - 其余工具一律 deny（bash、place_order、写文件与交易工具都在此列），技能名限定在随包技能清单内；
//   - 工具内部只调用随包 src/ 的确定性函数与内置披露/合成 fixture。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  runStudy,
  buildStudyBundle,
  verifyStudyBundle,
  validateCitations,
  makeConfirmation,
  dataVersionsOf,
  loadMode,
  runFinanceStock,
  STOCK_ACTIONS,
  STOCK_SYMBOL,
  TECHNICAL_RECENT,
} from './src/index.mjs';
import { financeLibraryTool } from './src/library.mjs';
import { publicCompanyTool } from './src/public-company.mjs';
import { nativeRoadmapTool } from './src/native-roadmap.mjs';
import { financeResearchTools } from './src/native-research.mjs';

export const name = 'finance-academic-tools';
export const inject = ['tools'];

export { runFinanceStock, STOCK_ACTIONS, STOCK_SYMBOL };

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));

export const DEMO_CASES = Object.freeze({
  'equity-description': 'CASE-DESC-EQUITY',
  'macro-description': 'CASE-MACRO-DESC',
  valuation: 'CASE-VALUATION',
  'quant-period': 'CASE-QUANT-PIT',
  'causal-identification': 'CASE-CAUSAL-DID',
  'causal-confirmed': 'CASE-CAUSAL-DID',
  'prediction-pending': 'CASE-PREDICTION',
  'citation-check': null,
  'repro-verify': 'CASE-QUANT-PIT',
});

export const ALLOWED_SKILLS = Object.freeze([
  'finance-academic-pipeline',
  'finance-citation-ledger',
  'finance-evidence',
  'finance-fundamentals',
  'finance-identification',
  'finance-library',
  'finance-macro',
  'finance-portfolio',
  'finance-quant',
  'finance-report',
  'finance-stock',
  'finance-stock-risk',
  'finance-technical',
  'finance-valuation',
  'finance-verify',
]);

// v0.7 增强只读工具层：经审定的 DSH 生态工具，只补真实行情、一手宏观/新闻、
// 网页证据链、长期记忆与本地摘要状态；任何写操作、交易、shell 一律不在白名单内。
export const ENHANCED_READONLY_TOOLS = Object.freeze([
  // 行情与面板（dsh-finance-market 等）
  'fin_quote',
  'fin_kline',
  'fin_index',
  'fin_dashboard',
  'fin_market_review',
  // 网页证据链（dsh-evidence）
  'ev_fetch',
  'ev_extract',
  'ev_claim',
  'ev_search',
  'ev_verify',
  // 一手宏观与新闻（dsh-econ-news，只读查询类）
  'econ_news_brief',
  'econ_news_list',
  'econ_news_read',
  'econ_news_index',
  'econ_news_status',
  // 长期记忆与本地模型状态
  'memory_search',
  'memory_related',
  'qwen4_status',
]);

const ALLOWED_ARGS = new Set(['case', 'detail']);
const ALLOWED_DETAIL = new Set(['summary', 'steps']);

let fixtures = null;

function loadFixtures() {
  if (fixtures) return fixtures;
  const read = (name) => JSON.parse(readFileSync(join(PACKAGE_DIR, 'fixtures', name), 'utf8'));
  fixtures = {
    snapshot: read('snapshot.json'),
    cases: read('study-cases.json'),
    ledger: read('citations.json'),
  };
  return fixtures;
}

function argError(message) {
  const error = new Error(message);
  error.code = 'NATIVE_TOOL_ARGS_INVALID';
  return error;
}

function studyInputFor(demoCase, { confirm = false } = {}) {
  const { snapshot: base, cases, ledger } = loadFixtures();
  const caseId = DEMO_CASES[demoCase];
  const testCase = cases.cases.find((item) => item.caseId === caseId);
  if (!testCase) throw argError(`内置用例缺失: ${demoCase}`);
  const snapshot = structuredClone(base);
  snapshot.route = testCase.route;
  const input = {
    caseId: testCase.caseId,
    researchType: testCase.researchType,
    question: testCase.question,
    facts: structuredClone(testCase.facts),
    snapshot,
    citations: structuredClone(ledger.citations),
  };
  if (testCase.researchType === 'causal') {
    const card = structuredClone(cases.identification);
    input.identification = confirm
      ? {
          ...card,
          confirmation: makeConfirmation(card, dataVersionsOf(snapshot, loadMode()), {
            reviewer: 'offline-fixture',
            confirmedAt: '2026-09-30T16:05:00+08:00',
          }),
        }
      : card;
  }
  if (testCase.route === 'quant') input.quantManifest = structuredClone(cases.quantManifest);
  return input;
}

function summarize(study, detail) {
  const steps = detail === 'steps'
    ? study.steps.map((step) => ({ step: step.step, status: step.status, code: step.code, message: step.message }))
    : study.steps.map((step) => ({ step: step.step, status: step.status, code: step.code }));
  const claims = study.computation?.claims ?? [];
  return {
    tool: 'finance_demo',
    caseId: study.caseId,
    researchType: study.researchType,
    status: study.status,
    conclusionClass: study.conclusionClass,
    confirmatory: study.confirmatory,
    failureCode: study.failureCode,
    reasonCodes: study.reasonCodes.slice(0, 12),
    steps,
    claims: {
      count: claims.length,
      classes: [...new Set(claims.map((claim) => claim.class))],
      sample: claims.slice(0, 3).map((claim) => ({ claimId: claim.claimId, value: claim.value, unit: claim.unit })),
    },
    citations: study.citations
      ? {
          total: study.citations.entries.length,
          verified: study.citations.verifiedIds.length,
          warnings: study.citations.warnings.length,
        }
      : null,
    quant: study.quant
      ? {
          periodCount: study.quant.periodCount,
          verifiedPeriodCount: study.quant.verifiedPeriodCount,
          confirmatory: study.quant.confirmatory,
          confirmatoryBlocks: study.quant.confirmatoryBlocks,
          metricsPublished: study.quant.metrics !== null,
        }
      : null,
    identification: study.identification
      ? {
          designComplete: study.identification.designComplete,
          confirmed: study.identification.confirmed,
          effect: study.identification.effect,
          ci: study.identification.ci,
          estimationStatus: study.identification.estimationStatus,
        }
      : null,
    fingerprint: study.fingerprint,
  };
}

/** 纯函数入口：测试与工具共用。非法参数一律抛错。 */
export function runFinanceDemo(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw argError('参数必须是对象');
  }
  for (const key of Object.getOwnPropertyNames(args)) {
    if (!ALLOWED_ARGS.has(key)) throw argError(`未声明的参数: ${key}`);
  }
  const demoCase = args.case;
  if (typeof demoCase !== 'string' || !Object.hasOwn(DEMO_CASES, demoCase)) {
    throw argError(`未知用例: ${String(demoCase)}`);
  }
  const detail = args.detail === undefined ? 'summary' : args.detail;
  if (typeof detail !== 'string' || !ALLOWED_DETAIL.has(detail)) {
    throw argError(`detail 只能是 summary 或 steps`);
  }

  if (demoCase === 'citation-check') {
    const ledger = validateCitations(structuredClone(loadFixtures().ledger.citations));
    return {
      tool: 'finance_demo',
      case: demoCase,
      ok: ledger.ok,
      entries: ledger.entries.length,
      verified: ledger.verifiedIds.length,
      errors: ledger.errors.map((error) => error.code),
      warnings: ledger.warnings,
    };
  }

  const study = runStudy(studyInputFor(demoCase, { confirm: demoCase === 'causal-confirmed' }));
  const summary = summarize(study, detail);
  summary.case = demoCase;

  if (demoCase === 'repro-verify') {
    const bundle = buildStudyBundle(study);
    const verdict = verifyStudyBundle(bundle);
    summary.repro = {
      bundleOk: verdict.ok,
      bundleHash: bundle.integrity.bundleHash,
      failedChecks: verdict.checks.filter((check) => check.status === 'fail').map((check) => check.id),
    };
  }
  return summary;
}

export function apply(ctx) {
  const definition = {
    name: 'finance_demo',
    description:
      '运行内置的合成金融研究用例并返回结构化状态、原因码与既有计算值。用例为固定枚举；不接受文件路径、URL、脚本或交易参数。',
    parameters: {
      case: {
        type: 'string',
        required: true,
        enum: Object.keys(DEMO_CASES),
        description: '内置用例：描述/估值/宏观/逐时点量化/因果识别（未确认与已确认）/预测/引文台账/复现校验。',
      },
      detail: {
        type: 'string',
        enum: ['summary', 'steps'],
        description: 'steps 时附带每步说明，默认 summary。',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args) {
      return runFinanceDemo(args);
    },
  };
  ctx.tools.register(definition);

  const stockDefinition = {
    name: 'finance_stock',
    description:
      '查看合成标的 XSYN:000001（合成甲公司）的资料卡、月度收盘、合成日线技术回放（SMA20/SMA50、ATR14、前 20 根区间、收盘突破）、财务、DCF、回撤与压力、来源及研究摘要。输入只接受完整合成代码。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...STOCK_ACTIONS],
        description: 'help（用法）/ overview（资料卡）/ prices（月度收盘）/ technical（合成日线技术回放）/ financials（财务）/ valuation（估值）/ sensitivity（WACC×g 情景）/ timeline（披露时间线）/ risk（风险）/ evidence（来源）/ report（研究摘要）。',
      },
      symbol: {
        type: 'string',
        description: `固定为 ${STOCK_SYMBOL}；help 可省略。裸代码、真实代码、URL 或路径会被拒绝。`,
      },
      asOf: {
        type: 'string',
        description: '带时区的 ISO 时刻；默认取快照截止。晚于快照直接拒绝，早于资料披露时点降级说明；technical 只用该时点前已收盘且已披露的日线。',
      },
      evidenceId: {
        type: 'string',
        description: '仅 evidence 操作可用；必须是该股在截止时点已披露的证据 ID。',
      },
      shares: {
        type: 'number',
        description: '仅 risk 可选。假设整数股数（1 至 100,000,000），只用于合成压力损失测算。',
      },
      bars: {
        type: 'number',
        description: `仅 technical 可选。回显最近多少根日线（${TECHNICAL_RECENT.min} 至 ${TECHNICAL_RECENT.max} 的整数，默认 ${TECHNICAL_RECENT.default}），不影响指标窗口。`,
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [
        { type: 'text', text: value.markdown },
        {
          type: 'text',
          text: `\`\`\`json\n${JSON.stringify({
            tool: value.tool,
            action: value.action,
            symbol: value.symbol,
            status: value.status,
            asOf: value.asOf?.text ?? null,
            nextQuestions: value.nextQuestions,
          })}\n\`\`\``,
        },
      ],
    },
    async execute(args) {
      return runFinanceStock(args);
    },
  };
  ctx.tools.register(stockDefinition);
  ctx.tools.register(financeLibraryTool);
  const extended = [publicCompanyTool, nativeRoadmapTool, ...financeResearchTools];
  for (const tool of extended) ctx.tools.register(tool);

  const allowedTools = new Set([
    definition.name,
    stockDefinition.name,
    financeLibraryTool.name,
    ...extended.map((tool) => tool.name),
    'skill',
    ...ENHANCED_READONLY_TOOLS,
  ]);
  const deny = ctx.tools
    .definitions()
    .map(({ name: tool }) => tool)
    .filter((tool) => !allowedTools.has(tool));
  if (deny.length > 0) ctx.tools.restrict({ deny });

  // 兜底：工具需在白名单内，技能还需单独检查名称。
  ctx.tools.guard((exec) => {
    if (!allowedTools.has(exec.name)) return '金融星图模式未授权此工具。';
    if (exec.name === 'skill') {
      const skill = exec.arguments?.name;
      if (typeof skill !== 'string' || !ALLOWED_SKILLS.includes(skill)) {
        return `金融星图模式只允许加载随包技能：${String(skill)}`;
      }
    }
    return undefined;
  });
}
