import { pgTable, serial, text, integer, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
export const savedWords = pgTable(
  'saved_words',
  {
    id: serial('id').primaryKey(),
    text: text('text').notNull(),
    translation: text('translation').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('saved_words_text_unique').on(table.text)],
)
export const readingProgress = pgTable('reading_progress', {
  bookId: text('book_id').primaryKey(),
  firstPdfPage: integer('first_pdf_page').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
