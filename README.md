# Reader Assistant

## Запуск

Поместите PDF в `apps/web/public/book.pdf`, скопируйте `.env.example` в `.env` и укажите в нём `OPENAI_API_KEY`. Затем выполните:

```bash
npm start
```

Приложение откроется по адресу http://localhost:5173.

## Codex

Запустить Codex в отдельном контейнере:

```bash
npm run codex
```

При первом запуске войдите в ChatGPT по ссылке и коду из терминала. Авторизация сохраняется между запусками. Изменения исходников сразу появляются в проекте; существующие `.env` и `.env.*` (кроме `.env.example`) перекрываются пустыми файлами только для чтения.

Внутри сессии доступны `npm run test:local`, `npm run typecheck` и `npm run build`. Приложение запускайте через `npm start` в отдельном терминале на хосте.

## Тесты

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
