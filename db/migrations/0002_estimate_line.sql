CREATE TABLE `estimate_line` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`description` varchar(255) NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`provider_direct` boolean NOT NULL,
	`question_id` varchar(64),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `estimate_line_id` PRIMARY KEY(`id`),
	CONSTRAINT `estimate_line_amount_nonnegative` CHECK(`estimate_line`.`amount` >= 0)
);
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `estimate_line_submission_idx` ON `estimate_line` (`submission_id`);