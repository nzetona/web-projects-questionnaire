CREATE TABLE `email_job` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`revision_id` varchar(36) NOT NULL,
	`recipient` varchar(255) NOT NULL,
	`job_type` varchar(32) NOT NULL,
	`status` varchar(32) NOT NULL,
	`error` varchar(500),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `email_job_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_job_revision_recipient_uid` UNIQUE(`revision_id`,`recipient`,`job_type`),
	CONSTRAINT `email_job_type_proposal` CHECK(`email_job`.`job_type` = 'proposal'),
	CONSTRAINT `email_job_status_known` CHECK(`email_job`.`status` in ('queued', 'sending', 'accepted', 'failed', 'bounced'))
);
--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_revision_id_proposal_revision_id_fk` FOREIGN KEY (`revision_id`) REFERENCES `proposal_revision`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `email_job_status_idx` ON `email_job` (`status`);