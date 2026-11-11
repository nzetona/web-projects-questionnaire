CREATE TABLE `project_activity` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`actor_id` varchar(36),
	`kind` varchar(32) NOT NULL,
	`detail` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `project_activity_id` PRIMARY KEY(`id`),
	CONSTRAINT `project_activity_kind_known` CHECK(`project_activity`.`kind` in ('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced'))
);
--> statement-breakpoint
ALTER TABLE `project_activity` ADD CONSTRAINT `project_activity_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `project_activity` ADD CONSTRAINT `project_activity_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX `project_activity_submission_idx` ON `project_activity` (`submission_id`,`created_at`);
