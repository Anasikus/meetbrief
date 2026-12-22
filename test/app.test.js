import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHandler } from '../api/summarize.js';
import { makeServer } from '../server.js';
const example = 'Релиз в пятницу. Аня подготовит макет, Борис проверит форму.';
const sampleResult = {
  summary: 'Релиз в пятницу.',
  tasks: [
    { action: 'Подготовить макет', owner: 'Аня', deadline: null },
    { action: 'Проверить форму', owner: 'Борис', deadline: null },
  ],
};
const response = (answer, reason = 'stop') =>
  Response.json({
    choices: [{ finish_reason: reason, message: { content: JSON.stringify(answer) } }],
  });
async function withServer(t, fetcher, env = { DEEPSEEK_API_KEY: 'test-placeholder' }) {
  const server = makeServer(createHandler({ env, fetcher })).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  return {
    root,
    post: (value, headers = {}) =>
      fetch(root + '/api/summarize', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ transcript: value }),
      }),
  };
}
test('Пустой текст и превышение лимита не вызывают модель', async (t) => {
  const { post } = await withServer(t, () => assert.fail('provider called'));
  assert.equal((await post(' \n\t ')).status, 400);
  assert.equal((await post('я'.repeat(15001))).status, 413);
});
test('HTTP: резюме отдельно; дата релиза не присваивается задачам в контрольном ответе', async (t) => {
  const { post } = await withServer(t, async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const req = JSON.parse(options.body);
    assert.equal(req.model, 'deepseek-v4-pro');
    assert.equal(req.messages[1].content, example);
    assert.match(req.messages[0].content, /Общий срок релиза — не срок отдельной задачи/);
    assert.deepEqual(req.response_format, { type: 'json_object' });
    return response(sampleResult);
  });
  const result = await post(example);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), sampleResult);
});
test('Встреча без задач и упомянутый срок конкретной задачи', async (t) => {
  const { post } = await withServer(t, async (_url, { body }) =>
    response(
      JSON.parse(body).messages[1].content === 'Обсудили отчёт.'
        ? { summary: 'Обсудили отчёт.', tasks: [] }
        : {
            summary: 'Договорились отправить отчёт.',
            tasks: [{ action: 'Отправить отчёт', owner: null, deadline: 'до среды' }],
          },
    ),
  );
  assert.deepEqual((await (await post('Обсудили отчёт.')).json()).tasks, []);
  assert.equal(
    (await (await post('Отчёт надо отправить до среды.')).json()).tasks[0].deadline,
    'до среды',
  );
});
test('Ошибки провайдера и неполный JSON превращаются в понятные ответы; повтор успешен', async (t) => {
  let i = 0;
  const { post } = await withServer(
    t,
    async () =>
      [new Response('', { status: 429 }), response(sampleResult, 'length'), response(sampleResult)][
        i++
      ],
  );
  assert.equal((await post(example)).status, 429);
  assert.equal((await post(example)).status, 502);
  assert.equal((await post(example)).status, 200);
});
test('Без ключа сервер не выдаёт фиктивный результат; демо-код и CORS проверяются', async (t) => {
  const { root, post } = await withServer(t, () => assert.fail('provider called'), {
    DEMO_ACCESS_CODE: 'review123',
    PAGES_ORIGIN: 'https://demo.example',
  });
  assert.equal((await post(example)).status, 401);
  assert.equal((await post(example, { 'X-Demo-Code': 'wrong' })).status, 401);
  assert.equal((await post(example, { 'X-Demo-Code': 'review123' })).status, 503);
  const preflight = await fetch(root + '/api/summarize', {
    method: 'OPTIONS',
    headers: { Origin: 'https://demo.example' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://demo.example');
  assert.equal(
    (
      await fetch(root + '/api/summarize', {
        method: 'OPTIONS',
        headers: { Origin: 'https://other.example' },
      })
    ).headers.get('access-control-allow-origin'),
    null,
  );
});
test('Корневой HTML, JS и CSS доступны, .env не отдаётся', async (t) => {
  const { root } = await withServer(t, () => assert.fail('provider called'));
  assert.match(await (await fetch(root)).text(), /Расшифровка встречи/);
  for (const path of [
    '/app.js',
    '/examples.html',
    '/examples.js',
    '/style.css',
    '/config.js',
    '/mark.svg',
    '/notes.svg',
    '/manrope-cyrillic-wght-normal.woff2',
    '/manrope-latin-wght-normal.woff2',
    '/Manrope-LICENSE.txt',
  ])
    assert.equal((await fetch(root + path)).status, 200);
  assert.equal((await fetch(root + '/.env')).status, 404);
});
async function createClient(fetchMock, window = {}, navigator = {}) {
  class Element {
    constructor() {
      this.value = '';
      this.hidden = true;
      this.children = [];
      this.handlers = {};
    }
    addEventListener(name, fn) {
      this.handlers[name] = fn;
    }
    setAttribute(key, value) {
      this[key] = value;
    }
    focus() {
      this.focused = true;
    }
    replaceChildren() {
      this.children = [];
    }
    append(node) {
      this.children.push(node);
    }
  }
  const dom = new Map();
  const el = (id) => {
    if (!dom.has(id)) dom.set(id, new Element());
    return dom.get(id);
  };
  vm.runInNewContext(await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), {
    document: {
      documentElement: el('html'),
      getElementById: el,
      createElement: () => new Element(),
    },
    location: { protocol: 'http:', hostname: 'localhost' },
    window,
    navigator,
    fetch: fetchMock,
    AbortSignal,
    setTimeout,
    clearTimeout,
  });
  return el;
}

test('Буфер обмена: вставка, отмена замены, пустой текст и запрет браузера', async () => {
  const methods = [];
  let text = 'Лена: Сверим отчёт.\nАнтон: Хорошо.';
  let replace = false;
  const clipboard = { readText: async () => text };
  const el = await createClient(
    async (_, options) => {
      methods.push(options?.method || 'GET');
      return Response.json({ requiresCode: true });
    },
    { confirm: () => replace },
    { clipboard },
  );
  const paste = el('paste').handlers.click;
  await paste();
  assert.equal(el('transcript').value, text);
  assert.equal(el('counter').textContent, text.length + ' / 15 000');
  text = 'Другой разговор';
  await paste();
  assert.match(el('transcript').value, /Антон/);
  replace = true;
  await paste();
  assert.equal(el('transcript').value, text);
  text = '  ';
  await paste();
  assert.match(el('input-error').textContent, /нет текста/);
  clipboard.readText = async () => {
    throw new Error('denied');
  };
  await paste();
  assert.match(el('input-error').textContent, /правой кнопкой/);
  assert.equal(el('transcript').value, 'Другой разговор');
  assert.equal(el('paste').disabled, false);
  assert.deepEqual(methods, ['GET']);
});

test('Ожидание разрешения на вставку ограничено по времени', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = await createClient(() => assert.fail('unexpected request'), {}, {
    clipboard: { readText: () => new Promise(() => {}) },
  });
  const pending = el('paste').handlers.click();
  assert.equal(el('pasteHint').hidden, false);
  t.mock.timers.tick(15000);
  await pending;
  assert.equal(el('paste').disabled, false);
  assert.equal(el('pasteHint').hidden, true);
  assert.match(el('input-error').textContent, /Вставить/);
});

test('Клиент: пустой ввод, загрузка, ошибка, повтор и отсутствие задач', async () => {
  let calls = 0,
    unblock;
  const deferred = new Promise((resolve) => (unblock = resolve));
  const el = await createClient(async () =>
    ++calls === 1 ? deferred : Response.json({ summary: 'Обсудили отчёт.', tasks: [] }),
  );
  assert.equal(el('html')['data-theme'], 'light');
  el('theme').handlers.click();
  assert.equal(el('html')['data-theme'], 'dark');
  assert.equal(el('theme')['aria-pressed'], 'true');
  const submit = () => el('form').handlers.submit({ preventDefault() {} });
  el('transcript').value = '  ';
  await submit();
  assert.equal(calls, 0);
  assert.equal(el('input-error').hidden, false);
  el('transcript').value = 'я'.repeat(15001);
  el('transcript').handlers.input();
  await submit();
  assert.equal(calls, 0);
  assert.equal(el('transcript').value.length, 15001);
  el('transcript').value = 'Обсудили отчёт.';
  const first = submit();
  assert.equal(el('submit').disabled, true);
  assert.equal(el('paste').disabled, true);
  assert.equal(el('spinner').hidden, false);
  await submit();
  assert.equal(calls, 1);
  unblock(Response.json({ error: 'Попробуйте ещё раз.' }, { status: 502 }));
  await first;
  assert.equal(el('transcript').value, 'Обсудили отчёт.');
  assert.equal(el('submit').disabled, false);
  assert.match(el('input-error').textContent, /ещё раз/);
  await submit();
  assert.equal(el('noTasks').hidden, false);
  assert.equal(el('output').hidden, false);
  el('transcript').handlers.input();
  assert.equal(el('output').hidden, true);
  assert.equal(el('copy').hidden, true);
  el('clear').handlers.click();
  assert.equal(el('transcript').value, '');
});

test('Пустые метаданные от модели не отображаются как имена и даты', async (t) => {
  const { post } = await withServer(t, async () =>
    response({
      summary: 'Запланировали отчёт.',
      tasks: [{ action: 'Отправить отчёт', owner: 'не назначен', deadline: 'null' }],
    }),
  );
  const result = await (await post('Надо отправить отчёт.')).json();
  assert.deepEqual(result.tasks, [{ action: 'Отправить отчёт', owner: null, deadline: null }]);
});

test('Проверка доступа не раскрывает код и не обращается к модели', async (t) => {
  const { root } = await withServer(t, () => assert.fail('provider called'), {
    DEMO_ACCESS_CODE: 'review123',
  });
  const result = await fetch(root + '/api/summarize');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { requiresCode: true, provider: null });
});

test('Workers AI получает текст и серверный токен, клиент получает только результат', async (t) => {
  const account = 'a'.repeat(32);
  const { root, post } = await withServer(
    t,
    async (url, options) => {
      assert.equal(
        url,
        'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/v1/chat/completions',
      );
      assert.equal(options.headers.Authorization, 'Bearer cf-test');
      const body = JSON.parse(options.body);
      assert.equal(body.model, '@cf/openai/gpt-oss-120b');
      assert.equal(body.messages[1].content, example);
      assert.equal(body.thinking, undefined);
      return response(sampleResult);
    },
    { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: 'cf-test' },
  );
  assert.deepEqual(await (await fetch(root + '/api/summarize')).json(), {
    requiresCode: false,
    provider: 'Cloudflare Workers AI',
  });
  assert.deepEqual(await (await post(example)).json(), sampleResult);
});

test('При неполной настройке Cloudflare текст не уходит в DeepSeek', async (t) => {
  const { post } = await withServer(t, () => assert.fail('provider called'), {
    CLOUDFLARE_API_TOKEN: 'cf-test',
    DEEPSEEK_API_KEY: 'test',
  });
  assert.equal((await post(example)).status, 503);
});
