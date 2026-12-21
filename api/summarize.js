import { timingSafeEqual } from 'node:crypto';
import { Problem, summarize } from '../lib/summarize.js';

function allowedCode(a, b) {
  if (typeof a !== 'string' || a.length > 300) return false;
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function parseBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let length = 0;
  const parts = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length <= 100000) parts.push(chunk);
    else throw new Problem(413, 'Расшифровка слишком длинная.');
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export function createHandler({ env = process.env, fetcher = fetch } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Vary', 'Origin');
    function send(status, value) {
      res.statusCode = status;
      res.end(JSON.stringify(value));
    }
    try {
      if (req.headers.origin && req.headers.origin === env.PAGES_ORIGIN) {
        res.setHeader('Access-Control-Allow-Origin', env.PAGES_ORIGIN);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Demo-Code');
      }
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        return res.end();
      }
      if (req.method === 'GET') {
        const provider = env.CLOUDFLARE_API_TOKEN
          ? 'Cloudflare Workers AI'
          : env.DEEPSEEK_API_KEY ? 'DeepSeek' : null;
        return send(200, { requiresCode: Boolean(env.DEMO_ACCESS_CODE), provider });
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST, OPTIONS');
        throw new Problem(405, 'Используйте POST.');
      }
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        throw new Problem(415, 'Отправьте JSON.');
      if (Number(req.headers['content-length']) > 100000)
        throw new Problem(413, 'Расшифровка слишком длинная.');
      if (env.DEMO_ACCESS_CODE && !allowedCode(req.headers['x-demo-code'], env.DEMO_ACCESS_CODE))
        throw new Problem(401, 'Введите код доступа к демо.');
      let data;
      try {
        data = await parseBody(req);
      } catch (error) {
        if (error instanceof Problem) throw error;
        throw new Problem(400, 'Не удалось прочитать запрос.');
      }
      const result = await summarize(data?.transcript, { env, fetcher });
      return send(200, result);
    } catch (error) {
      return send(error instanceof Problem ? error.status : 500, {
        error:
          error instanceof Problem
            ? error.message
            : 'На сервере возникла ошибка. Попробуйте ещё раз.',
      });
    }
  };
}
export default createHandler();
