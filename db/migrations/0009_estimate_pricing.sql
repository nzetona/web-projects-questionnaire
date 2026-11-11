ALTER TABLE `estimate_line` ADD `pricing_method` varchar(16) NOT NULL DEFAULT 'fixed';--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `hours` decimal(10,2);--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `hourly_rate` decimal(12,2);--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `billing_frequency` varchar(16) NOT NULL DEFAULT 'once';--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `billing_party` varchar(16) NOT NULL DEFAULT 'effective';--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `show_on_proposal` boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE `estimate_line` ADD `internal_notes` varchar(2000);--> statement-breakpoint
UPDATE `estimate_line` SET `billing_party` = 'provider' WHERE `provider_direct` = 1;--> statement-breakpoint
ALTER TABLE `estimate_line` DROP COLUMN `provider_direct`;--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_pricing_method_known` CHECK (`pricing_method` in ('hourly', 'fixed'));--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_billing_frequency_known` CHECK (`billing_frequency` in ('once', 'monthly', 'yearly'));--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_billing_party_known` CHECK (`billing_party` in ('effective', 'provider'));--> statement-breakpoint
ALTER TABLE `estimate_line` ADD CONSTRAINT `estimate_line_hourly_shape` CHECK ((`pricing_method` = 'fixed' and `hours` is null and `hourly_rate` is null) or (`pricing_method` = 'hourly' and `hours` is not null and `hourly_rate` is not null and `hours` >= 0 and `hourly_rate` >= 0));--> statement-breakpoint
ALTER TABLE `proposal_revision` ADD `pricing_snapshot` json;
