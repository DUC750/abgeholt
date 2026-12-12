ALTER TABLE `accounts` ADD `released` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `accounts` ADD `question_notified_at` text;--> statement-breakpoint
-- Bestehende Konten verhalten sich wie vor #84: keine Frage, ihre Rechnungen gehen sofort an die Ziele
UPDATE `accounts` SET `released` = true;
