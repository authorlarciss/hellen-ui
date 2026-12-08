# hellen-ui

Браузерная проекция Hellenic: архив и панель агентов. Первый срез —
**S1**: смотреть сессии/турны/пины, искать по `kind` и `text`, ничего не
писать. Панель агентов уже отделена контрактом `Panel`, но чат появится
после `hellen-agent`.

## Запуск

```bash
uv sync --extra dev
uv run hellen-ui --agora http://127.0.0.1:8765
# http://127.0.0.1:8766/
```

Агора должна быть запущена отдельно (`hellen-agora`, порт 8765). UI
проксирует `/api/v1` на неё same-origin, поэтому CORS не нужен.

## Что умеет S1

- список объектов `/api/v1/entities` с фильтрами `kind` и `text`;
- карточка объекта: `id`, `kind`, `address`, `rev`, `readonly`, фасеты;
- ссылка на объект в URL (`?kind=session&text=...`) — состояние переживает
  перезагрузку;
- панель агентов: выбранная сессия, роль, composer отключён до рантайма;
- только чтение: любые не-GET запросы UI-сервер отвергает `405`.

## Чего нет

- чата/approvals — нужен `hellen-agent`;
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
