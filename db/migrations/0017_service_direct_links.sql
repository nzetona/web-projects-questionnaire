ALTER TABLE `attempt` ADD `locked_service_id` varchar(64);
--> statement-breakpoint
CREATE TABLE `service_slug` (
	`slug` varchar(120) NOT NULL,
	`service_id` varchar(64) NOT NULL,
	`is_current` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `service_slug_slug` PRIMARY KEY(`slug`)
);
--> statement-breakpoint
CREATE INDEX `service_slug_service_current_idx` ON `service_slug` (`service_id`, `is_current`);

