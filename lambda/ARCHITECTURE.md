# Архитектура hellen-ui

## Назначение

`hellen-ui` — браузерная проекция: архив объектов Hellenic и панель
агентов. Это отдельный продукт, а не часть Агоры: Агора отдаёт HTTP
`/api/v1`, UI его читает. Первый срез — **S1**, только чтение.

Границы:

- UI **не знает домен**: никаких `if kind == "session"` в рендере, только
  generic-карточки и фасеты.
- UI **не пишет** в архив. Правка — через runtime/agent, не через этот
  сервер.
- Панель агентов — клиент рантайма, а не хранилище сессии.

## Модули

| Модуль | Роль |
|---|---|
| `alpha` | пусто: UI не вводит доменных DTO |
| `beta` | пусто: правила рендера живут в JS, не в Python |
| `gamma` | `app.py` (конфиг), `server.py` (статика+прокси), `cli.py` |
| `delta` | пусто: внешних адаптеров нет |
| `iota` | каркас утилит |
| `mu` | версия |
| `sigma` | журналирование |
| `psi` | контракты и `bootstrap`/`run` |
| `static/` | HTML/CSS/ES-модули без сборки |

## Сервер

`UIApp` хранит `static_dir` и `agora_url`. `serve()` поднимает
`ThreadingHTTPServer`; маршруты:

- `GET /` — `index.html`;
- `GET /static/*` — файл с проверкой, что путь не выходит за `static/`;
- `GET /api/v1/*` — прокси на Агору, заголовок `X-Agora-Api: 1`;
- `GET /runtime/api/v1/*` и `POST /runtime/api/v1/*` — прокси на рантайм,
  заголовок `X-Agent-Api: 1`; если задан `agent_token`, добавляется
  `Authorization: Bearer ...`;
- `POST /runtime/api/v1/*/messages/stream` — потоковый прокси SSE без
  буферизации;
- `GET /health` — `{"status":"ok"}`;
- POST вне `/runtime` и любой PUT/PATCH/DELETE — `405 readonly`.

Прокси same-origin: браузер не делает CORS-запросов, UI не получает
отдельный токен. Ответ Агоры пробрасывается с `ETag` и `X-Agora-Api`,
рантайма — с `X-Agent-Api`; ошибки — `502 <backend>_unavailable` /
`504 <backend>_timeout`. `/runtime` — явная граница: архив readonly,
запись только в рантайм. Токен рантайма живёт в UI-сервере, не в браузере.

## Фронтенд

- Нативные ES-модули, без сборщика и зависимостей.
- Оболочка (`app.js`) — матрица как в `design/prototype`: три колонки
  `rail | main | session-panel` и три ряда; `brandcell` слева сверху;
  `mode-header` — три равные вкладки (первая — динамический заголовок
  «Агент: <разговор>»); нижняя левая ячейка `settings-cell` —
  «Настройки» и статус runtime. `setMode` переключает экраны
  `#chat-screen`, `#archive-screen`, `#editor-screen`, `#settings-screen`
  и класс `body.agent-mode`; в не-agent режимах `session-panel` и
  `composer-wrap` скрыты, шапка и `main` занимают col2+col3.
- `Panel` — контракт: `mount(root, context)`, `destroy()`. Три панели:
  `AgentPanel`, `ArchivePanel`, `SettingsPanel`.
- `AgentPanel`: рейл разговоров (`listAgentSessions`), форма нового
  разговора в ленте (`createAgentSession`, `approval_required` → approve
  и повтор), текущая линия (`GET /line`) с ветками (`POST /line`),
  выбор непрерывного диапазона и range summary, порог контекста
  (уведомление, без автосжатия), потоковая отправка
  (`streamAgentMessage`), tool steps и превью blob-изображений,
  вложения, список агентов (`GET /agents` + runtime-события). Черновики —
  per chat в памяти. Свою колонку параметров панель рендерит в
  `#session-body` (`context.session.body`): Разговор, Профиль сессии,
  Модель, Контекст и память, Агенты и approval-карточка; заголовок
  вкладки режима обновляет `renderHead` через `#agent-mode-label`.
- `ArchivePanel`: фильтры `kind`/`text`/`limit` в рейле (состояние в
  query string), карточки, инспектор с фасетами; «Открыть чат» — только
  для `kind=session`.
- `SettingsPanel`: возможности runtime, настройки модели
  (`GET/PUT /model-settings`), редактор ролей (`/roles`).
- Редактор — заглушка режима (workspace-файлы и заметки — позже).
- Все пользовательские данные вставляются через `textContent`/DOM, а не
  `innerHTML` — пользовательские строки не становятся разметкой; через
  `innerHTML` идут только статические шаблоны без данных.

## Контракт API

- `GET /api/v1/entities?kind=&text=&limit=&offset=`;
- `GET /api/v1/entities/{id}`;
- `GET /api/v1/providers`, `/schema`, `/health`;
- `X-Agora-Api: 1` обязателен; `ETag` — из `rev`.

UI не вызывает write-маршруты: их у Агоры нет (readonly v1).

## Что дальше

- `hellen-agent`: HttpResponder отдаёт настоящий SSE модели; command —
  один кусок. Модель — `CommandResponder`/`HttpResponder`, чат идёт через
  HTTP; auth — Bearer-токен.
- `hellen-desk`: та же фронтенд-часть в десктопной оболочке; браузер
  остаётся для быстрых проверок.
- `views`/`mirrors`: сохранённые выборки и файловый экспорт — данные, не
  папки.
