CREATE TABLE `password_reset` (
	`id` varchar(36) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`secret_hash` varchar(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `password_reset_id` PRIMARY KEY(`id`),
	CONSTRAINT `password_reset_user_id_unique` UNIQUE(`user_id`),
	CONSTRAINT `password_reset_secret_hash_unique` UNIQUE(`secret_hash`)
);
--> statement-breakpoint
ALTER TABLE `email_job` DROP CONSTRAINT `email_job_type_proposal`;--> statement-breakpoint
ALTER TABLE `email_job` MODIFY COLUMN `submission_id` varchar(36);--> statement-breakpoint
ALTER TABLE `email_job` MODIFY COLUMN `revision_id` varchar(36);--> statement-breakpoint
ALTER TABLE `email_job` ADD `locale` varchar(2);--> statement-breakpoint
CREATE TABLE `email_job_next` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36),
	`revision_id` varchar(36),
	`recipient` varchar(255) NOT NULL,
	`job_type` varchar(32) NOT NULL,
	`status` varchar(32) NOT NULL,
	`error` varchar(500),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`locale` varchar(2),
	`recovery_recipient` varchar(255) GENERATED ALWAYS AS (case when job_type = 'password_recovery' then recipient else null end) STORED,
	CONSTRAINT `email_job_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_job_revision_recipient_uid` UNIQUE(`revision_id`,`recipient`,`job_type`),
	CONSTRAINT `email_job_status_known` CHECK(`status` in ('queued', 'sending', 'accepted', 'failed', 'bounced')),
	CONSTRAINT `email_job_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `email_job_revision_id_proposal_revision_id_fk` FOREIGN KEY (`revision_id`) REFERENCES `proposal_revision`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `email_job_status_idx` (`status`)
);
--> statement-breakpoint
INSERT INTO `email_job_next` (`id`, `submission_id`, `revision_id`, `recipient`, `job_type`, `status`, `error`, `created_at`, `updated_at`, `locale`)
SELECT `id`, `submission_id`, `revision_id`, `recipient`, `job_type`, `status`, `error`, `created_at`, `updated_at`, `locale` FROM `email_job`;
--> statement-breakpoint
DROP TABLE `email_job`;
--> statement-breakpoint
RENAME TABLE `email_job_next` TO `email_job`;
--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_recovery_recipient_uid` UNIQUE(`recovery_recipient`);--> statement-breakpoint
ALTER TABLE `password_reset` ADD CONSTRAINT `password_reset_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_type_known` CHECK (`email_job`.`job_type` in ('proposal', 'password_recovery'));--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_shape` CHECK ((
        (`email_job`.`job_type` = 'proposal' and `email_job`.`submission_id` is not null and `email_job`.`revision_id` is not null)
        or (`email_job`.`job_type` = 'password_recovery' and `email_job`.`submission_id` is null and `email_job`.`revision_id` is null and `email_job`.`locale` in ('en', 'ar'))
      ));