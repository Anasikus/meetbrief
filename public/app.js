'use strict';
const $ = (id) => document.getElementById(id);
const transcript = $('transcript'),
  form = $('form'),
  submit = $('submit');
const limit = 15000;
let dark = false;
function applyTheme() {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  $('theme').setAttribute('aria-pressed', String(dark));
}
try {
  dark = window.localStorage.getItem('meetbrief-theme') === 'dark';
} catch {
  // Storage may be disabled in a private window.
}
applyTheme();
$('theme').addEventListener('click', () => {
  dark = !dark;
  applyTheme();
  try {
    window.localStorage.setItem('meetbrief-theme', dark ? 'dark' : 'light');
  } catch {
    // The theme will only last for this page view.
  }
});
const sample =
  'Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму.';
const sampleResult = {
  summary: 'Команда договорилась выпустить первую версию в пятницу.',
  tasks: [
    { action: 'Подготовить макет', owner: 'Аня', deadline: null },
    { action: 'Проверить форму', owner: 'Борис', deadline: null },
  ],
};
const onlyDemo =
  !window.MEETBRIEF_API &&
  (location.hostname.endsWith('.github.io') || location.protocol === 'file:');
const endpoint = window.MEETBRIEF_API || './api/summarize';
let current,
  busy = false;
if (onlyDemo) {
  $('previewTag').hidden = false;
  $('hint').textContent =
    'Здесь можно проверить интерфейс на примере. Для обработки своего текста нужен работающий сервер.';
}
$('help').addEventListener('click', () => $('guide').showModal());
function resetOutput() {
  current = null;
  $('output').hidden = $('copy').hidden = true;
  $('empty').hidden = false;
  $('status').textContent = '';
  $('copy').textContent = 'Скопировать';
}
let checkedAccess = false;
function changed() {
  $('pasteHint').hidden = true;
  resetOutput();
  count();
  if (transcript.value.trim() && transcript.value.length <= limit && !onlyDemo && !checkedAccess) {
    checkedAccess = true;
    fetch(endpoint)
      .then((response) => response.json())
      .then(({ requiresCode, provider }) => {
        if (provider)
          $('hint').textContent =
            'Текст отправляется в ' +
            provider +
            '. Удалите конфиденциальные данные перед отправкой.';
        if (requiresCode) $('access').hidden = false;
      })
      .catch(() => {
        // A 401 on submit will still reveal the code field.
      });
  }
  showError('');
  $('submitText').textContent = 'Подвести итоги';
  if (transcript.value.length > limit) showError('Сократите расшифровку до 15 000 знаков.', true);
}
$('clear').addEventListener('click', () => {
  transcript.value = '';
  changed();
  transcript.focus();
});
let readingClipboard = false;
function count() {
  $('paste').disabled = busy || readingClipboard;
  $('clear').disabled = busy || !transcript.value;
  $('counter').textContent = transcript.value.length.toLocaleString('ru-RU') + ' / 15 000';
}
function showError(message, invalid = false) {
  $('input-error').textContent = message;
  $('input-error').hidden = !message;
  transcript.setAttribute('aria-invalid', String(invalid));
}
function loading(value) {
  busy = value;
  $('empty').setAttribute('aria-busy', String(value));
  count();
  $('code').readOnly = value;
  submit.disabled = value;
  $('sample').disabled = value;
  transcript.readOnly = value;
  $('spinner').hidden = !value;
  $('arrow').hidden = value;
  $('submitText').textContent = value ? 'Обрабатываем…' : 'Подвести итоги';
  $('status').textContent = value ? 'Обрабатываем текст встречи' : '';
  $('emptyTitle').textContent = value ? 'Готовим итоги' : 'Здесь появятся итоги';
  $('emptyCopy').textContent = value
    ? 'Выделяем решения и проверяем, какие задачи были согласованы.'
    : 'Добавьте текст встречи или начните с готового примера.';
}
function render(result) {
  current = result;
  $('summary').textContent = result.summary;
  $('tasks').replaceChildren();
  $('count').textContent = String(result.tasks.length);
  $('noTasks').hidden = Boolean(result.tasks.length);
  for (const task of result.tasks) {
    const row = document.createElement('li'),
      title = document.createElement('p');
    title.textContent = task.action;
    row.append(title);
    if (task.owner || task.deadline) {
      const details = document.createElement('div');
      details.className = 'meta';
      for (const label of [
        task.owner && 'Ответственный: ' + task.owner,
        task.deadline && 'Срок: ' + task.deadline,
      ].filter(Boolean)) {
        const part = document.createElement('span');
        if (label.startsWith('Срок:')) part.className = 'deadline';
        part.textContent = label;
        details.append(part);
      }
      row.append(details);
    }
    $('tasks').append(row);
  }
  $('empty').hidden = true;
  $('output').hidden = false;
  $('copy').hidden = false;
  $('status').textContent = 'Итоги готовы. Задач: ' + result.tasks.length;
  $('result-title').focus();
}
transcript.addEventListener('input', changed);
function replaceTranscript(text, question) {
  if (transcript.value === text) return transcript.focus();
  if (transcript.value.trim() && !window.confirm(question)) return;
  transcript.value = text;
  changed();
  transcript.focus();
}
$('paste').addEventListener('click', async () => {
  if (busy || readingClipboard) return;
  const before = transcript.value;
  readingClipboard = true;
  count();
  let timer;
  try {
    $('pasteHint').hidden = false;
    const text = await Promise.race([
      navigator.clipboard.readText(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Clipboard timeout')), 15000);
      }),
    ]);
    if (busy || transcript.value !== before) return;
    if (!text.trim()) {
      showError('В буфере обмена нет текста. Скопируйте расшифровку и попробуйте ещё раз.');
      return;
    }
    replaceTranscript(text, 'Заменить текущий текст содержимым буфера обмена?');
  } catch {
    if (busy || transcript.value !== before) return;
    showError(
      'Не удалось прочитать буфер. Нажмите правой кнопкой мыши на поле или удерживайте его пальцем и выберите «Вставить».',
    );
    transcript.focus();
  } finally {
    clearTimeout(timer);
    $('pasteHint').hidden = true;
    readingClipboard = false;
    count();
  }
});
$('sample').addEventListener('click', () => {
  replaceTranscript(sample, 'Заменить текущий текст примером?');
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const text = transcript.value.trim();
  if (!text || transcript.value.length > limit) {
    showError(!text ? 'Вставьте текст встречи.' : 'Сократите расшифровку до 15 000 знаков.', true);
    transcript.focus();
    return;
  }
  showError('');
  if (onlyDemo && text !== sample) {
    showError('В деморежиме доступен только готовый пример. Нажмите «Вставить пример».');
    return;
  }
  resetOutput();
  loading(true);
  let result,
    focusCode = false;
  try {
    if (onlyDemo) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      result = sampleResult;
    } else {
      const code = $('code').value.trim(),
        headers = { 'Content-Type': 'application/json' };
      if (code && !/^[\x20-\x7e]+$/.test(code))
        throw new Error('Проверьте код доступа и раскладку клавиатуры.');
      if (code) headers['X-Demo-Code'] = code;
      let response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ transcript: text }),
          signal: AbortSignal.timeout(49000),
        });
      } catch {
        throw new Error('Сервер не ответил. Проверьте соединение и попробуйте ещё раз.');
      }
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        $('access').hidden = false;
        focusCode = true;
      }
      if (!response.ok)
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : 'Не удалось обработать встречу. Попробуйте ещё раз.',
        );
      if (typeof data.summary !== 'string' || !Array.isArray(data.tasks))
        throw new Error('Сервер вернул неполный результат. Попробуйте ещё раз.');
      result = data;
    }
  } catch (error) {
    showError(error.message);
  } finally {
    loading(false);
  }
  if (result) render(result);
  else if (focusCode) $('code').focus();
  else $('submitText').textContent = 'Повторить попытку';
});
$('copy').addEventListener('click', async () => {
  if (!current) return;
  const items = current.tasks.map(
    (t) =>
      '• ' +
      [t.action, t.owner && 'Ответственный: ' + t.owner, t.deadline && 'Срок: ' + t.deadline]
        .filter(Boolean)
        .join(' · '),
  );
  try {
    await navigator.clipboard.writeText(
      [
        'Резюме встречи',
        current.summary,
        '',
        'Задачи',
        ...(items.length ? items : ['На встрече не обсуждали задачи.']),
      ].join('\n'),
    );
    $('status').textContent = 'Итоги скопированы';
    $('copy').textContent = 'Скопировано';
    setTimeout(() => ($('copy').textContent = 'Скопировать'), 1600);
  } catch {
    $('status').textContent = 'Не удалось скопировать. Выделите текст вручную.';
    $('copy').textContent = 'Не скопировано';
  }
});
count();
