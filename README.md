# Reader Assistant

## Запуск

Поместите PDF в `apps/web/public/book.pdf`, затем выполните:

```bash
npm start
```

Приложение откроется по адресу http://localhost:5173.

## Тесты

```bash
npm test
```

Автоматических тестов пока нет.

## Миграции

Создать миграцию после изменения схемы:

```bash
npm run migrate:generate
```

Применить миграции:

```bash
npm run migrate
```
