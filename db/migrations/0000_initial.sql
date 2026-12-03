CREATE TABLE `account` (
	`id` varchar(36) NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` timestamp(3),
	`refresh_token_expires_at` timestamp(3),
	`scope` text,
	`password` text,
	`created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` timestamp(3) NOT NULL,
	CONSTRAINT `account_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `attempt` (
	`id` varchar(36) NOT NULL,
	`secret_hash` varchar(64) NOT NULL,
	`version_id` varchar(36) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`payload_digest` varchar(64),
	`submission_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `attempt_id` PRIMARY KEY(`id`),
	CONSTRAINT `attempt_secret_hash_unique` UNIQUE(`secret_hash`)
);
--> statement-breakpoint
CREATE TABLE `download_grant` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`secret_hash` varchar(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `download_grant_id` PRIMARY KEY(`id`),
	CONSTRAINT `download_grant_secret_hash_unique` UNIQUE(`secret_hash`)
);
--> statement-breakpoint
CREATE TABLE `questionnaire_publication` (
	`id` varchar(16) NOT NULL,
	`version_id` varchar(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `questionnaire_publication_id` PRIMARY KEY(`id`),
	CONSTRAINT `questionnaire_publication_singleton` CHECK(`questionnaire_publication`.`id` = 'current')
);
--> statement-breakpoint
CREATE TABLE `questionnaire_version` (
	`id` varchar(36) NOT NULL,
	`label` varchar(64) NOT NULL,
	`definition` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `questionnaire_version_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` varchar(36) NOT NULL,
	`expires_at` timestamp(3) NOT NULL,
	`token` varchar(255) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` timestamp(3) NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` varchar(36) NOT NULL,
	CONSTRAINT `session_id` PRIMARY KEY(`id`),
	CONSTRAINT `session_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `submission` (
	`id` varchar(36) NOT NULL,
	`public_reference` varchar(16) NOT NULL,
	`version_id` varchar(36) NOT NULL,
	`locale` varchar(2) NOT NULL,
	`website_type` varchar(32) NOT NULL,
	`answers` json NOT NULL,
	`stage` varchar(32) NOT NULL,
	`owner_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `submission_id` PRIMARY KEY(`id`),
	CONSTRAINT `submission_public_reference_unique` UNIQUE(`public_reference`),
	CONSTRAINT `submission_stage_known` CHECK(`submission`.`stage` in ('New Discovery', 'Call Scheduled', 'Proposal Sent', 'Onboarded'))
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`email` varchar(255) NOT NULL,
	`email_verified` boolean NOT NULL DEFAULT false,
	`image` text,
	`created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`role` varchar(32) NOT NULL DEFAULT 'staff',
	`deactivated_at` timestamp(3),
	CONSTRAINT `user_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` varchar(36) NOT NULL,
	`identifier` varchar(255) NOT NULL,
	`value` text NOT NULL,
	`expires_at` timestamp(3) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `verification_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `account` ADD CONSTRAINT `account_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `attempt` ADD CONSTRAINT `attempt_version_id_questionnaire_version_id_fk` FOREIGN KEY (`version_id`) REFERENCES `questionnaire_version`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `attempt` ADD CONSTRAINT `attempt_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `download_grant` ADD CONSTRAINT `download_grant_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `questionnaire_publication` ADD CONSTRAINT `questionnaire_publication_version_id_questionnaire_version_id_fk` FOREIGN KEY (`version_id`) REFERENCES `questionnaire_version`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `session` ADD CONSTRAINT `session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `submission` ADD CONSTRAINT `submission_version_id_questionnaire_version_id_fk` FOREIGN KEY (`version_id`) REFERENCES `questionnaire_version`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `submission` ADD CONSTRAINT `submission_owner_id_user_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);