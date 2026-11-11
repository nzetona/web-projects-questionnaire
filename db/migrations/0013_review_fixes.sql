ALTER TABLE `submission` ADD `estimate_revision` int NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `email_job` ADD `claim_expires_at` datetime(3);--> statement-breakpoint
ALTER TABLE `email_job` ADD `attempts` int NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `email_job` ADD `next_attempt_at` datetime(3);--> statement-breakpoint
ALTER TABLE `email_job` ADD `delivery_uncertain` boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_attempts_nonnegative` CHECK (`attempts` >= 0);
