CREATE TABLE `edges` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`src` text NOT NULL,
	`dst` text NOT NULL,
	`type` text NOT NULL,
	`props` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `edges_src_type_idx` ON `edges` (`src`,`type`);--> statement-breakpoint
CREATE INDEX `edges_dst_type_idx` ON `edges` (`dst`,`type`);--> statement-breakpoint
CREATE TABLE `embeddings` (
	`node_id` text PRIMARY KEY NOT NULL,
	`dim` integer NOT NULL,
	`vector` blob NOT NULL
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`label` text NOT NULL,
	`props` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `nodes_type_idx` ON `nodes` (`type`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`title` text NOT NULL,
	`document` text NOT NULL,
	`content_hash` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text DEFAULT (current_timestamp) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `provenance` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`parent_id` text,
	`activity` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text DEFAULT (current_timestamp) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `provenance_plan_idx` ON `provenance` (`plan_id`);--> statement-breakpoint
CREATE TABLE `seed_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
