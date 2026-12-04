ALTER TABLE `email_job` DROP CHECK `email_job_type_known`;--> statement-breakpoint
ALTER TABLE `email_job` DROP CHECK `email_job_shape`;--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_type_known` CHECK (`email_job`.`job_type` in ('proposal', 'brief_receipt', 'brief_notification', 'password_recovery', 'invitation', 'email_change', 'email_notice'));--> statement-breakpoint
ALTER TABLE `email_job` ADD CONSTRAINT `email_job_shape` CHECK ((
        (`email_job`.`job_type` = 'proposal' and `email_job`.`submission_id` is not null and `email_job`.`revision_id` is not null)
        or (`email_job`.`job_type` in ('brief_receipt', 'brief_notification') and `email_job`.`submission_id` is not null and `email_job`.`revision_id` is null and `email_job`.`locale` in ('en', 'ar'))
        or (`email_job`.`job_type` in ('password_recovery', 'invitation', 'email_change', 'email_notice') and `email_job`.`submission_id` is null and `email_job`.`revision_id` is null and `email_job`.`locale` in ('en', 'ar'))
      ));
