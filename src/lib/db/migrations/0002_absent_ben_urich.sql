CREATE TABLE `catalog_settings` (
	`id` text PRIMARY KEY DEFAULT 'global' NOT NULL,
	`mode` text DEFAULT 'core' NOT NULL,
	`updated_at` text DEFAULT (current_timestamp) NOT NULL
);
