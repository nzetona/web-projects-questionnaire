CREATE TABLE `questionnaire_draft` (
	`id` varchar(16) NOT NULL,
	`definition` json NOT NULL,
	`revision` int NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `questionnaire_draft_id` PRIMARY KEY(`id`),
	CONSTRAINT `questionnaire_draft_singleton` CHECK(`questionnaire_draft`.`id` = 'current'),
	CONSTRAINT `questionnaire_draft_revision_positive` CHECK(`questionnaire_draft`.`revision` > 0)
);
