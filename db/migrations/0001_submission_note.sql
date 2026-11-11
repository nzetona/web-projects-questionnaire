CREATE TABLE `submission_note` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`author_id` varchar(36) NOT NULL,
	`body` text NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `submission_note_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `submission_note` ADD CONSTRAINT `submission_note_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `submission_note` ADD CONSTRAINT `submission_note_author_id_user_id_fk` FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `submission_note_submission_idx` ON `submission_note` (`submission_id`);