ALTER TABLE `user` ADD `status` varchar(16) NOT NULL DEFAULT 'active';--> statement-breakpoint
UPDATE `user` SET `status` = 'deactivated' WHERE `deactivated_at` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `user` ADD `activated_at` datetime(3);--> statement-breakpoint
UPDATE `user` SET `activated_at` = `created_at` WHERE `status` = 'active';--> statement-breakpoint
ALTER TABLE `user` ADD `last_login_at` datetime(3);--> statement-breakpoint
ALTER TABLE `user` ADD `pending_email` varchar(255);--> statement-breakpoint
ALTER TABLE `user` ADD CONSTRAINT `user_status_known` CHECK (`status` in ('invited', 'active', 'deactivated'));--> statement-breakpoint
CREATE TABLE `account_token` (
	`id` varchar(36) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`purpose` varchar(32) NOT NULL,
	`secret_hash` varchar(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`consumed_at` datetime(3),
	`revoked_at` datetime(3),
	`pending_email` varchar(255),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `account_token_id` PRIMARY KEY(`id`),
	CONSTRAINT `account_token_secret_hash_unique` UNIQUE(`secret_hash`),
	CONSTRAINT `account_token_purpose_known` CHECK (`purpose` in ('invitation', 'password_reset', 'email_change'))
);--> statement-breakpoint
ALTER TABLE `account_token` ADD CONSTRAINT `account_token_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `account_token_user_purpose_idx` ON `account_token` (`user_id`,`purpose`);--> statement-breakpoint
INSERT INTO `account_token` (`id`, `user_id`, `purpose`, `secret_hash`, `expires_at`, `created_at`)
SELECT `id`, `user_id`, 'password_reset', `secret_hash`, `expires_at`, `created_at` FROM `password_reset`;--> statement-breakpoint
CREATE TABLE `account_audit` (
	`id` varchar(36) NOT NULL,
	`actor_id` varchar(36),
	`actor_label` varchar(32) NOT NULL,
	`target_user_id` varchar(36),
	`event` varchar(64) NOT NULL,
	`detail` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `account_audit_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
ALTER TABLE `account_audit` ADD CONSTRAINT `account_audit_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `account_audit` ADD CONSTRAINT `account_audit_target_user_id_user_id_fk` FOREIGN KEY (`target_user_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `account_audit_created_idx` ON `account_audit` (`created_at`);--> statement-breakpoint
CREATE TABLE `auth_rate_limit` (
	`id` varchar(191) NOT NULL,
	`window_start` datetime(3) NOT NULL,
	`attempts` int NOT NULL,
	CONSTRAINT `auth_rate_limit_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
ALTER TABLE `email_job` DROP CHECK `email_job_type_known`;--> statement-breakpoint
ALTER TABLE `email_job` DROP CHECK `email_job_shape`;--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_type_known` CHECK (`email_job`.`job_type` in ('proposal', 'password_recovery', 'invitation', 'email_change', 'email_notice'));--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_shape` CHECK ((
        (`email_job`.`job_type` = 'proposal' and `email_job`.`submission_id` is not null and `email_job`.`revision_id` is not null)
        or (`email_job`.`job_type` in ('password_recovery', 'invitation', 'email_change', 'email_notice') and `email_job`.`submission_id` is null and `email_job`.`revision_id` is null and `email_job`.`locale` in ('en', 'ar'))
      ));
