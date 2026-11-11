CREATE TABLE `proposal_revision` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`revision_number` int NOT NULL,
	`status` varchar(32) NOT NULL,
	`snapshot` json NOT NULL,
	`return_note` text,
	`storage_key` varchar(255),
	`submitted_by` varchar(36) NOT NULL,
	`reviewed_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`reviewed_at` datetime(3),
	CONSTRAINT `proposal_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `proposal_revision_submission_number_uid` UNIQUE(`submission_id`,`revision_number`),
	CONSTRAINT `proposal_revision_status_known` CHECK(`proposal_revision`.`status` in ('submitted', 'returned', 'approved')),
	CONSTRAINT `proposal_revision_storage_approved` CHECK((`proposal_revision`.`status` = 'approved' and `proposal_revision`.`storage_key` is not null) or (`proposal_revision`.`status` <> 'approved' and `proposal_revision`.`storage_key` is null))
);
--> statement-breakpoint
ALTER TABLE `proposal_revision` ADD CONSTRAINT `proposal_revision_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `proposal_revision` ADD CONSTRAINT `proposal_revision_submitted_by_user_id_fk` FOREIGN KEY (`submitted_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `proposal_revision` ADD CONSTRAINT `proposal_revision_reviewed_by_user_id_fk` FOREIGN KEY (`reviewed_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `proposal_revision_submission_idx` ON `proposal_revision` (`submission_id`);