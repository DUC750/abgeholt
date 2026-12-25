ALTER TABLE `runs` ADD `gap_rule` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `deliveries_invoice_idx` ON `deliveries` (`invoice_id`);