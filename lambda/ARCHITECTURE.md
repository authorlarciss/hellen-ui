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
- `Panel` — контракт: `mount(root, context)`, `destroy()`. Сейчас две
  встроенные панели: `ArchivePanel` и `AgentPanel`.
- `ArchivePanel`: форма `kind`/`text`/`limit`, список карточек, детальная
  карточка с фасетами; состояние в query string.
- `AgentPanel`: форма создания сессии (роль/каталог), список сессий,
  текущая линия (`GET /line`) с чекбоксами непрерывного диапазона,
  sibling-ветки (`POST /line`), range summary
  (`POST/GET /range-summaries`), порог контекста по символам
  (уведомление, без автосжатия), потоковая отправка
  (`streamAgentMessage`), `frame_id`; роли берутся из `GET /roles`.
  При `409 approval_required` панель показывает `approval_id` и кнопку
  «Одобрить и создать»: approve, затем повторный POST с `approval_id`.
  При недоступном рантайме — ошибка и отключённый composer.
  Панель не пишет в архив, только в `/runtime`.
- Все данные вставляются через `textContent`/DOM, а не `innerHTML` —
  пользовательские строки не становятся разметкой.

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
