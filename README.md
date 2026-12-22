# Reader Assistant

## Запуск

Поместите PDF в `apps/web/public/book.pdf`, скопируйте `.env.example` в `.env` и укажите в нём `OPENAI_API_KEY`. Затем выполните:

```bash
npm start
```

Приложение откроется по адресу http://localhost:5173.

## Codex

Один раз подготовьте доступ к GitHub и добавьте выведенный публичный ключ в Deploy keys репозитория с правом записи:

```bash
npm run codex:setup
npm run codex:check
```

Запустить Codex в отдельном контейнере:

```bash
npm run codex
```

При первом запуске войдите в ChatGPT по ссылке и коду из терминала. Авторизация сохраняется между запусками. Изменения исходников сразу появляются в проекте; существующие `.env` и `.env.*` (кроме `.env.example`) перекрываются пустыми файлами только для чтения.

Сессия получает сокет отдельного SSH-agent и может выполнять `git commit` и `git push`. Приватный ключ хранится на хосте в `~/.config/reader-assistant/codex/ssh/`; SSH-agent останавливается при завершении сессии.

Внутри сессии доступны `npm test`, `npm run typecheck` и `npm run build`. Приложение запускайте через `npm start` в отдельном терминале на хосте.

## Тесты

В контейнере Codex:

```bash
npm test
```

## Миграции

Создать миграцию после изменения схемы:

```bash
npm run migrate:generate
```

Применить миграции:

```bash
npm run migrate
```
