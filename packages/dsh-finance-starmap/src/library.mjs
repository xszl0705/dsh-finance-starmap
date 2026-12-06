import { readFileSync } from 'node:fs';
import { ModeError } from './errors.mjs';

const ACTIONS = ['topics', 'list', 'search', 'get'];
const VALUE_FIELDS = ['summary', 'title'];
const LIST_FIELDS = ['tags', 'inputs', 'checks', 'pitfalls', 'sources'];
const KEYS = {
  topics: ['action'],
  list: ['action', 'topic', 'limit'],
  search: ['action', 'query', 'topic', 'limit'],
  get: ['action', 'id'],
};
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 12;
let cached;

function fail(code, message) {
  throw new ModeError(code, message);
}

function isRecord(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

const normalize = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function validateLibrary(catalog) {
  if (!isRecord(catalog) || catalog.schemaVersion !== 1 || !hasText(catalog.version) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(catalog.checkedOn) || !isRecord(catalog.topics) ||
      !isRecord(catalog.sources) || !Array.isArray(catalog.cards) || catalog.cards.length === 0) {
    fail('LIBRARY_INVALID', '知识库格式或版本无效');
  }
  for (const [key, topic] of Object.entries(catalog.topics)) {
    if (!/^[a-z]+(?:-[a-z]+)*$/.test(key) || !hasText(topic)) fail('LIBRARY_INVALID', '知识库主题无效');
  }
  for (const [key, source] of Object.entries(catalog.sources)) {
    if (!/^[A-Z0-9-]+$/.test(key) || !isRecord(source) ||
        !['publisher', 'title', 'url', 'kind', 'scope'].every((field) => hasText(source[field]))) {
      fail('LIBRARY_INVALID', `来源登记不完整 ${key}`);
    }
    let url;
    try { url = new URL(source.url); } catch { fail('LIBRARY_INVALID', `来源网址无效 ${key}`); }
    if (url.protocol !== 'https:' || url.username || url.password) fail('LIBRARY_INVALID', `来源须为 HTTPS 公开网址 ${key}`);
  }
  const ids = new Set();
  for (const card of catalog.cards) {
    if (!isRecord(card) || !/^[A-Z]{2}-\d{2}$/.test(card.id) || ids.has(card.id) || !Object.hasOwn(catalog.topics, card.topic) ||
        !VALUE_FIELDS.every((field) => hasText(card[field])) ||
        !LIST_FIELDS.every((field) => Array.isArray(card[field]) && card[field].length > 0 && card[field].every(hasText)) ||
        !card.sources.every((id) => Object.hasOwn(catalog.sources, id)) ||
        (card.formula !== null && !hasText(card.formula))) {
      fail('LIBRARY_INVALID', `卡片字段、编号或来源无效 ${card?.id ?? ''}`);
    }
    ids.add(card.id);
  }
  return catalog;
}

export function financeLibraryCatalog() {
  cached ??= validateLibrary(JSON.parse(readFileSync(new URL('../knowledge/catalog.json', import.meta.url), 'utf8')));
  return structuredClone(cached);
}

function validateArgs(args, catalog) {
  if (!isRecord(args) || !Object.hasOwn(args, 'action') || !ACTIONS.includes(args.action)) {
    fail('LIBRARY_BAD_ACTION', '可用操作为 topics、list、search 和 get');
  }
  if (Reflect.ownKeys(args).some((key) => !KEYS[args.action].includes(key))) {
    fail('LIBRARY_BAD_ARGS', '包含未声明的知识库参数');
  }
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_LIMIT)) {
    fail('LIBRARY_BAD_ARGS', `limit 必须是 1 至 ${MAX_LIMIT} 的整数`);
  }
  if (args.topic !== undefined && (typeof args.topic !== 'string' || !Object.hasOwn(catalog.topics, args.topic))) {
    fail('LIBRARY_UNKNOWN_TOPIC', '主题不存在，可用 topics 查看主题');
  }
  if (args.action === 'search' &&
      (!hasText(args.query) || args.query.length > 80 || /[\u0000-\u001f]/.test(args.query))) {
    fail('LIBRARY_BAD_ARGS', '输入 1 至 80 字的关键词，多个词可用空格分隔');
  }
  if (args.action === 'get' && (typeof args.id !== 'string' || !/^[a-z]{2}-\d{2}$/i.test(args.id))) {
    fail('LIBRARY_BAD_ARGS', '传入卡片编号，例如 VA-02');
  }
}

function summaryOf(catalog, { id, topic, title, summary }) {
  return { id, topic, topicLabel: catalog.topics[topic], title, summary };
}

function sourceLinks(sources) {
  return sources.map(({ id, publisher, title, url, scope }) =>
    `- ${id} · ${publisher} · ${scope}。[${title}](${url})`);
}

export function renderKnowledgeCard(card) {
  const points = (title, values) => [`### ${title}`, '', ...values.map((value) => `- ${value}`), ''];
  return [
    `## ${card.id} · ${card.title}`, '',
    card.summary, '',
    ...(card.formula ? [`**计算口径**　${card.formula}`, ''] : []),
    ...points('所需输入', card.inputs),
    ...points('核对动作', card.checks),
    ...points('容易误判', card.pitfalls),
    '### 方法来源', '',
    ...sourceLinks(card.references), '',
  ].join('\n');
}

export function runFinanceLibrary(args) {
  const catalog = financeLibraryCatalog();
  validateArgs(args, catalog);
  const { action, topic } = args;
  const base = { tool: 'finance_library', action, version: catalog.version, checkedOn: catalog.checkedOn };
  if (action === 'topics') {
    const topics = Object.entries(catalog.topics).map(([id, label]) => ({
      id, label, count: catalog.cards.filter((card) => card.topic === id).length,
    }));
    return {
      ...base, status: 'ok', topics, count: catalog.cards.length,
      markdown: [
        `## 经金专业库 · ${catalog.cards.length} 张方法卡`, '',
        ...topics.map(({ id, label, count }) => `- ${label}（${count}）　\`${id}\``),
        '', '搜索可用术语、缩写或卡片主题，例如「WACC」「回测 滑点」「退市」。',
      ].join('\n'),
    };
  }
  if (action === 'get') {
    const item = catalog.cards.find(({ id }) => id === args.id.toUpperCase());
    if (!item) return { ...base, status: 'no-match', card: null, markdown: '未找到该知识卡。可用 topics、list 或 search 查找。' };
    const card = {
      ...item, topicLabel: catalog.topics[item.topic],
      references: item.sources.map((id) => ({ id, ...catalog.sources[id] })),
    };
    return { ...base, status: 'ok', card, markdown: renderKnowledgeCard(card) };
  }

  let items = catalog.cards.filter((item) => topic === undefined || topic === item.topic);
  if (action === 'search') {
    const terms = [...new Set(normalize(args.query).split(' '))];
    items = items
      .map((card) => ({ card, score: rank(card, catalog, terms) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.card.id.localeCompare(b.card.id, 'en'))
      .map(({ card }) => card);
  }
  const matches = items.slice(0, args.limit ?? DEFAULT_LIMIT).map((item) => summaryOf(catalog, item));
  return {
    ...base, status: matches.length ? 'ok' : 'no-match', total: items.length, matches,
    markdown: matches.length
      ? [`## 经金专业库 · 显示 ${matches.length}／${items.length} 条`, '',
        ...matches.map(({ id, title, summary }) => `- **${id} · ${title}**　${summary}`),
        '', '用卡片编号获取所需数据、核对动作和来源。'].join('\n')
      : '未找到匹配条目。尝试单个更短的关键词，或先查看主题。',
  };
}

function rank(card, catalog, terms) {
  const title = normalize(card.title);
  const tags = card.tags.map(normalize);
  const detail = normalize([card.topic, catalog.topics[card.topic], card.summary, ...card.checks].join(' '));
  let score = 0;
  for (const term of terms) {
    if (normalize(card.id) === term) score += 24;
    else if (tags.includes(term)) score += 9;
    else if (title.includes(term)) score += 6;
    else if (tags.some((tag) => tag.includes(term))) score += 4;
    else if (detail.includes(term)) score += 1;
    else return 0;
  }
  return score;
}

export const financeLibraryTool = {
  name: 'finance_library',
  description: '离线检索专业方法。查行情时点、财务、估值、K 线、回测、风险、宏观与审计。先用 topics 或 search 查编号，再用 get 获取核对步骤及一手来源。库内资料用于解释方法。',
  parameters: {
    action: { type: 'string', required: true, enum: ACTIONS, description: 'topics 查看主题，list 列表，search 搜索，get 查卡片。' },
    topic: { type: 'string', description: '仅 list 或 search 可选，可从 topics 获取。' },
    query: { type: 'string', description: '仅 search 使用。关键词以空格分隔，例如「回测 滑点」或「WACC」。' },
    id: { type: 'string', description: '仅 get 使用。卡片编号，例如 VA-02。' },
    limit: { type: 'number', description: '仅 list 或 search 可选，1 到 12。' },
  },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: value.markdown }],
  },
  async execute(args) { return runFinanceLibrary(args); },
};
