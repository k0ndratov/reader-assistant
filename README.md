# Reader Assistant

Монорепозиторий: `apps/web` — Vue 3, TypeScript и Vite; `apps/api` — Hono, Drizzle и PostgreSQL.

## Запуск

Требуются Node.js 22.12+, npm и запущенный Docker с Compose. Поместите PDF с текстовым слоем в `apps/web/public/book.pdf` и выполните:

```bash
npm start
```

Приложение доступно на http://localhost:5173. При старте запускаются PostgreSQL и приложения, применяются миграции и создаётся индекс PDF. Изменения исходников подхватываются автоматически. PDF и индекс исключены из Git. Если PDF добавлен после запуска, выполните `docker compose restart web`.

Для остановки нажмите `Ctrl+C`; `docker compose down` удалит контейнеры, сохранив том PostgreSQL.

## Команды

```bash
npm test                                    # заглушка: тестов пока нет
docker compose exec api npm run typecheck -w @reader/api
docker compose exec web npm run typecheck -w @reader/web
docker compose run --rm api npm run db:generate  # создать миграцию
docker compose run --rm api npm run db:migrate   # применить миграции
```

Схема БД: `apps/api/src/db/schema.ts`. После изменения зависимостей запустите `npm start` для пересборки образа.

Приложение однопользовательское, без авторизации; конфигурация Docker предназначена для локальной разработки. Текст для перевода отправляется сервису MyMemory. Номера страниц настроены для текущего издания «1984».
