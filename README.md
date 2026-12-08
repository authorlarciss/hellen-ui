# hellen-ui

Браузерная проекция Hellenic: архив и панель агентов. Первый срез —
**S1**: смотреть сессии/турны/пины, искать по `kind` и `text`, ничего не
писать. Панель агентов уже отделена контрактом `Panel`, но чат появится
после `hellen-agent`.

## Запуск

```bash
uv sync --extra dev
HELLEN_AGENT_TOKEN=secret \
uv run hellen-ui --agora http://127.0.0.1:8765 --agent http://127.0.0.1:8767
# http://127.0.0.1:8766/
```

Агора (`hellen-agora`, 8765) и рантайм (`hellen-agent serve`, 8767)
запускаются отдельно. UI проксирует `/api/v1` на Агору и
`/runtime/api/v1` на рантайм same-origin, поэтому CORS не нужен. Если у
рантайма задан токен, UI передаёт его из `HELLEN_AGENT_TOKEN`/`--agent-token`;
браузер токен не видит.

## Что умеет S1

- список объектов `/api/v1/entities` с фильтрами `kind` и `text`;
- карточка объекта: `id`, `kind`, `address`, `rev`, `readonly`, фасеты;
- ссылка на объект в URL (`?kind=session&text=...`) — состояние переживает
  перезагрузку;
- панель агентов: создание сессии по роли/каталогу, список сессий,
  **текущая линия** и переключатель sibling-веток, выбор непрерывного
  диапазона, range summary, порог контекста (уведомление, без автосжатия),
  потоковая отправка сообщений (SSE: user/delta/done), `frame_id`;
- если политика требует approval, `409` показывает `approval_id` и кнопку
  «Одобрить и создать»; после approve сессия создаётся повторно;
- архив только для чтения: POST вне `/runtime` отвергается `405`;
- запись идёт только в `/runtime/api/v1`, не в Агору;
- токен рантайма добавляет UI-прокси, а не JavaScript.

## Чего нет

- CommandResponder пока отдаёт один кусок; HttpResponder уже отдаёт
  настоящий SSE; модель подключается через `--responder-command` или
  `--responder http`;
- UI-прокси держит общий токен; scopes/пользователи — позже;
- approval на опасные send, а не только на создание сессии;
- сохранённых `views` и `mirrors` — это следующий слой (см. `hellen-docs`);
- правки архива из UI — только через runtime/agent, не через этот сервер;
- десктопной оболочки — `hellen-desk` позже на том же frontend.

## Проверки

```bash
uv run ruff format --check .
uv run ruff check .
uv run mypy .
uv run pytest
PATH="$PWD/.venv/bin:$HOME/Projects/Hellenic/hellen-omicron/.venv/bin:$PATH" hellen check .
```

`hellen check .` — 7/7. Тесты поднимают фейковую Агору и проверяют статику,
прокси, `ETag`, `readonly` и защиту от path traversal.
