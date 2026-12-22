# Reader Assistant

## Запуск

Поместите PDF в `apps/web/public/book.pdf`, скопируйте `.env.example` в `.env` и укажите в нём `OPENAI_API_KEY`. Затем выполните:

```bash
npm start
```

Приложение откроется по адресу http://localhost:5173.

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
