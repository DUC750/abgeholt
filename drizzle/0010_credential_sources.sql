ALTER TABLE `accounts` ADD `credential_mode` text DEFAULT 'stored' NOT NULL;--> statement-breakpoint
ALTER TABLE `accounts` ADD `credential_template` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `credential_ref` text;