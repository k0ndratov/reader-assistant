#!/bin/sh
set -eu
cd /app
if [ -f apps/web/public/book.pdf ]; then
  if [ ! -f apps/web/public/words.json ] || [ apps/web/public/book.pdf -nt apps/web/public/words.json ]; then
    echo 'Подготавливаем индекс слов из PDF…'
    npm run book:index
  fi
else
  echo 'PDF пока не найден: поместите книгу в apps/web/public/book.pdf и перезапустите web.'
fi
exec npm run dev -w @reader/web
