-- Pricing catalog, versioned estimate rules metadata, and generation audit.
-- Existing estimate lines stay manual. Published questionnaire JSON is not rewritten.
-- Older definitions simply have no estimateRules field and keep working.
CREATE TABLE `pricing_setting` (
	`id` varchar(32) NOT NULL,
	`hourly_rate` decimal(12,2),
	`updated_at` datetime(3) NOT NULL,
	`updated_by` varchar(36),
	CONSTRAINT `pricing_setting_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `pricing_setting` ADD CONSTRAINT `pricing_setting_updated_by_user_id_fk` FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE `pricing_catalog_item` (
	`id` varchar(36) NOT NULL,
	`internal_name` varchar(120) NOT NULL,
	`description_en` varchar(255) NOT NULL,
	`description_ar` varchar(255) NOT NULL,
	`service_ids` json NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`pricing_method` varchar(16) NOT NULL,
	`default_hours` decimal(10,2),
	`hourly_rate_override` decimal(12,2),
	`fixed_amount` decimal(12,2),
	`billing_frequency` varchar(16) NOT NULL,
	`billing_party` varchar(16) NOT NULL,
	`show_on_proposal` boolean NOT NULL DEFAULT true,
	`internal_notes` varchar(2000),
	`revision_number` int NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `pricing_catalog_item_id` PRIMARY KEY(`id`),
	CONSTRAINT `pricing_catalog_method_known` CHECK(`pricing_method` in ('hourly', 'fixed')),
	CONSTRAINT `pricing_catalog_frequency_known` CHECK(`billing_frequency` in ('once', 'monthly', 'yearly')),
	CONSTRAINT `pricing_catalog_party_known` CHECK(`billing_party` in ('effective', 'provider'))
);
--> statement-breakpoint
CREATE TABLE `pricing_catalog_revision` (
	`id` varchar(36) NOT NULL,
	`item_id` varchar(36) NOT NULL,
	`revision_number` int NOT NULL,
	`snapshot` json NOT NULL,
	`actor_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `pricing_catalog_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `pricing_catalog_revision_uid` UNIQUE(`item_id`,`revision_number`)
);
--> statement-breakpoint
ALTER TABLE `pricing_catalog_revision` ADD CONSTRAINT `pricing_catalog_revision_item_id_pricing_catalog_item_id_fk` FOREIGN KEY (`item_id`) REFERENCES `pricing_catalog_item`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `pricing_catalog_revision` ADD CONSTRAINT `pricing_catalog_revision_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE `pricing_audit` (
	`id` varchar(36) NOT NULL,
	`actor_id` varchar(36),
	`kind` varchar(32) NOT NULL,
	`item_id` varchar(36),
	`detail` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `pricing_audit_id` PRIMARY KEY(`id`),
	CONSTRAINT `pricing_audit_kind_known` CHECK(`kind` in ('catalog_created', 'catalog_updated', 'catalog_deactivated', 'catalog_duplicated', 'rate_changed'))
);
--> statement-breakpoint
ALTER TABLE `pricing_audit` ADD CONSTRAINT `pricing_audit_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX `pricing_audit_created_idx` ON `pricing_audit` (`created_at`);
--> statement-breakpoint
CREATE TABLE `estimate_generation` (
	`submission_id` varchar(36) NOT NULL,
	`status` varchar(16) NOT NULL,
	`error` varchar(500),
	`note` varchar(32),
	`hourly_rate` decimal(12,2),
	`version_id` varchar(36) NOT NULL,
	`catalog_revisions` json NOT NULL,
	`attempted_at` datetime(3) NOT NULL,
	`actor_id` varchar(36),
	CONSTRAINT `estimate_generation_submission_id` PRIMARY KEY(`submission_id`),
	CONSTRAINT `estimate_generation_status_known` CHECK(`status` in ('ok', 'failed'))
);
--> statement-breakpoint
ALTER TABLE `estimate_generation` ADD CONSTRAINT `estimate_generation_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `estimate_generation` ADD CONSTRAINT `estimate_generation_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE `estimate_dismissal` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`catalog_item_id` varchar(36) NOT NULL,
	`actor_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `estimate_dismissal_id` PRIMARY KEY(`id`),
	CONSTRAINT `estimate_dismissal_uid` UNIQUE(`submission_id`,`catalog_item_id`)
);
--> statement-breakpoint
ALTER TABLE `estimate_dismissal` ADD CONSTRAINT `estimate_dismissal_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `estimate_dismissal` ADD CONSTRAINT `estimate_dismissal_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE `estimate_review` (
	`id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`question_id` varchar(64) NOT NULL,
	`reviewed_by` varchar(36),
	`reviewed_at` datetime(3) NOT NULL,
	CONSTRAINT `estimate_review_id` PRIMARY KEY(`id`),
	CONSTRAINT `estimate_review_uid` UNIQUE(`submission_id`,`question_id`)
);
--> statement-breakpoint
ALTER TABLE `estimate_review` ADD CONSTRAINT `estimate_review_submission_id_submission_id_fk` FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `estimate_review` ADD CONSTRAINT `estimate_review_reviewed_by_user_id_fk` FOREIGN KEY (`reviewed_by`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `origin` varchar(32) NOT NULL DEFAULT 'manual';
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `catalog_item_id` varchar(36);
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `catalog_revision` int;
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `rule_ids` json;
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `sources` json;
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `generated_at` datetime(3);
--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_origin_known` CHECK(`origin` in ('generated', 'manual', 'manual_override'));
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_line_catalog_uid` ON `estimate_line` (`submission_id`,`catalog_item_id`);
--> statement-breakpoint
ALTER TABLE `project_activity` DROP CHECK `project_activity_kind_known`;
--> statement-breakpoint
ALTER TABLE `project_activity` ADD CONSTRAINT `project_activity_kind_known` CHECK(`kind` in ('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed'));
