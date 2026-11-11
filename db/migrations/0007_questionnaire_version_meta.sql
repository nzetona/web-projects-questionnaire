ALTER TABLE `questionnaire_draft` ADD `base_version_id` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_draft` ADD `restored_from_version_id` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_draft` ADD `updated_by` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD `version_number` int;--> statement-breakpoint
UPDATE `questionnaire_version` AS versioned
JOIN (
  SELECT `id`, ROW_NUMBER() OVER (ORDER BY `created_at`, `id`) AS `next_number`
  FROM `questionnaire_version`
) AS ranked ON ranked.`id` = versioned.`id`
SET versioned.`version_number` = ranked.`next_number`
WHERE versioned.`version_number` IS NULL;--> statement-breakpoint
ALTER TABLE `questionnaire_version` MODIFY `version_number` int NOT NULL;--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD `change_summary` varchar(500);--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD `published_by` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD `based_on_version_id` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD `restored_from_version_id` varchar(36);--> statement-breakpoint
ALTER TABLE `questionnaire_version` ADD CONSTRAINT `questionnaire_version_number_uid` UNIQUE(`version_number`);
