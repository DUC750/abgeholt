CREATE TABLE `webhook_document_kinds` (
	`webhook_id` text NOT NULL,
	`document_kind` text NOT NULL,
	PRIMARY KEY(`webhook_id`, `document_kind`),
	FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhook_document_kinds_kind_idx` ON `webhook_document_kinds` (`document_kind`);--> statement-breakpoint
ALTER TABLE `invoices` ADD `document_kind` text DEFAULT 'invoice' NOT NULL;--> statement-breakpoint
INSERT INTO `webhook_document_kinds` (`webhook_id`, `document_kind`) SELECT `id`, 'invoice' FROM `webhooks`;