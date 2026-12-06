import { readFileSync } from 'node:fs';

export const PACKAGE = new URL('../', import.meta.url);
export function packagedJson(path) {
  return JSON.parse(readFileSync(new URL(path, PACKAGE), 'utf8'));
}

export function requireArgs(args, allowed) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('参数必须为对象');
  for (const key of Object.keys(args)) if (!allowed.includes(key)) throw new TypeError('未知参数 ' + key);
  return args;
}

export function safeText(value, field, size = 80) {
  if (typeof value !== 'string' || !value.trim() || value.length > size || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new TypeError(field + ' 必须是长度在 1 至 ' + size + ' 之间的单行文本');
  }
  return value.trim();
}

export function result(markdown, fields = {}) {
  return { ...fields, markdown: markdown.join('\n') };
}

export function nativeTool(name, description, parameters, execute) {
  return {
    name, description, parameters,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: value.markdown }],
    },
    async execute(args) { return execute(args); },
  };
}

export const option = (values, description, required = false) => ({
  type: 'string', enum: values, description, ...(required ? { required: true } : {}),
});
export const textParam = (description, required = false) => ({
  type: 'string', description, ...(required ? { required: true } : {}),
});
export const pct = (value) => (value * 100).toFixed(2) + '%';
export const rows = (headers, values) => [
  '| ' + headers.join(' | ') + ' |',
  '| ' + headers.map(() => '---').join(' | ') + ' |',
  ...values.map((line) => '| ' + line.join(' | ') + ' |'),
];
