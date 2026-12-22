CREATE TABLE "reading_progress" (
	"book_id" text PRIMARY KEY NOT NULL,
	"first_pdf_page" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_words" (
	"id" serial PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"translation" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "saved_words_text_unique" ON "saved_words" USING btree ("text");