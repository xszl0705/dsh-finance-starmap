import { parseInstant } from './time.mjs';
import { requireArgs, safeText, packagedJson, pct, rows, result, nativeTool, option, textParam } from './native-helpers.mjs';

const actions = ['analyze', 'financials', 'announcements', 'sources'];
const day = (value) => value.slice(0, 10);
const amount = (value) => (value / 1e8).toFixed(2) + ' 亿元';
const sourceLink = (source, page) => '[' + source.id + ' · 第 ' + page + ' 页](' + source.url + '#page=' + page + ')';
const normalize = (value) => value.normalize('NFKC').toUpperCase().replace(/\s+/gu, '');

export function analyzePublicCompany(input) {
  const disclosures = packagedJson('knowledge/public-disclosures.json');
  const { symbol, action = 'analyze', asOf } = requireArgs(input, ['symbol', 'action', 'asOf']);
  if (!actions.includes(action)) throw new TypeError('未知披露操作');
  const sought = normalize(safeText(symbol, 'symbol'));
  const issuer = disclosures.issuers.find((row) => row.aliases.some((alias) => normalize(alias) === sought));
  if (!issuer) return result(['当前已核验公开披露仅覆盖中矿资源（SZSE:002738）。'], { status: 'not-covered', synthetic: false });
  const at = parseInstant(asOf ?? disclosures.reviewedOn + 'T00:00:00+08:00', 'asOf');
  const allowed = issuer.sources.filter((source) => parseInstant(source.availableFrom).ms <= at.ms);
  const financial = allowed.find(({ id }) => id === issuer.financials.sourceId);
  const events = allowed.filter(({ kind }) => kind === 'event').sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
  const actual = {
    status: financial ? 'disclosure-supported' : events.length ? 'partial' : 'blocked',
    asOf: at.text, reviewedOn: disclosures.reviewedOn, synthetic: false,
    symbol: issuer.symbol, sources: allowed,
    gaps: issuer.gaps,
  };
  const markdown = [
    '# ' + issuer.name + '（' + issuer.symbol + '）',
    '- 公司公开披露选集 · 核对日期 ' + disclosures.reviewedOn + ' · 查询时点 ' + at.text,
    '- 仅知道公告日期时，从北京时间次日零点起计为可用。',
  ];
  if (at.ms > parseInstant(disclosures.reviewedOn + 'T23:59:59.999+08:00').ms) {
    markdown.push('- 当前查询晚于资料核对日期，核对日之后的披露尚未覆盖。');
  }
  if (action === 'analyze' || action === 'financials') {
    if (!financial) markdown.push('', '该时点尚无随包可用财报，本节省略财务数字。');
    else {
      const { facts, notes } = issuer.financials;
      const value = Object.fromEntries(facts.map((item) => [item.id, item]));
      const gross = (revenue, costs) => (revenue - costs) / revenue;
      const cfoAssetSpend = value['ytd-cfo'].value - value['ytd-capex-cash'].value;
      const metrics = {
        grossMargin: gross(value['ytd-revenue'].value, value['ytd-cogs'].value),
        grossMarginPrior: gross(value['ytd-revenue'].prior, value['ytd-cogs'].prior),
        operatingCashToGroupProfit: value['ytd-cfo'].value / value['ytd-group-profit'].value,
        operatingCashLessLongLivedAssetPurchases: cfoAssetSpend,
        liabilitiesToAssets: value['end-liabilities'].value / value['end-assets'].value,
        cashEquivalentsToShortBorrowingsAndMaturities: value['end-cash-equivalents'].value /
          (value['end-short-debt'].value + value['end-current-debt'].value),
      };
      actual.facts = facts;
      actual.metrics = metrics;
      markdown.push('', '报告期末 ' + financial.periodEnd + ' · ' + financial.audit, '',
        ...(action === 'analyze' ? [
          '营收与归母利润增长已披露。经营现金流增幅落后于利润，购建长期资产支出高于经营现金流。利润增长与资金消耗需要分别评估。',
          '',
        ] : []),
        ...rows(['指标', '当期', '对照', '原页'], facts.map((item) => [
          item.label, amount(item.value),
          item.yoy !== undefined ? '同比 ' + pct(item.yoy) : item.prior !== undefined ? amount(item.prior) : '—',
          sourceLink(financial, item.page),
        ])),
        '',
        '- 计算：前三季度毛利率 ' + pct(metrics.grossMargin) + '，上年同期 ' + pct(metrics.grossMarginPrior) + '。'
          + sourceLink(financial, 9),
        '- 计算：经营现金流／合并净利润 ' + pct(metrics.operatingCashToGroupProfit)
          + '；经营现金流扣除购建长期资产现金支出后 ' + amount(cfoAssetSpend)
          + '。该差额不等同于完整 FCFF。' + sourceLink(financial, 10) + ' ' + sourceLink(financial, 11),
        '- 计算：现金及现金等价物／（短期借款＋一年内到期的非流动负债）约 ' +
          metrics.cashEquivalentsToShortBorrowingsAndMaturities.toFixed(2) + ' 倍，仅覆盖列明的两项负债，受限资金和完整到期结构需另核。' +
          sourceLink(financial, 7) + ' ' + sourceLink(financial, 12));
      if (action === 'analyze') for (const note of notes) markdown.push('- ' + note.text + ' ' + sourceLink(financial, note.page));
    }
  }
  if (action === 'analyze' || action === 'announcements') {
    markdown.push('', '## 公告与事件', ...(events.length ? events.map((event) =>
      '- ' + day(event.publishedOn) + ' · ' + event.summary + ' ' + sourceLink(event, event.page))
      : ['截至该时点，随包选集未覆盖公告。']));
  }
  if (action === 'sources') {
    markdown.push('', ...allowed.map((source) => '- [' + source.title + '](' + source.url + ') · 公告日期 ' + source.publishedOn));
  }
  markdown.push('', '## 数据缺口', ...issuer.gaps.map((gap) => '- ' + gap));
  return result(markdown, actual);
}

export const publicCompanyTool = nativeTool('finance_company',
  '研究真实 A 股的公开披露。当前只读已核验选集覆盖中矿资源，支持代码或简称，提供财报、现金流、项目公告及来源。',
  { symbol: textParam('中矿资源、002738 或 SZSE:002738。', true), action: option(actions, '默认 analyze。'), asOf: textParam('可选带时区 ISO 8601 时点。') },
  analyzePublicCompany);
