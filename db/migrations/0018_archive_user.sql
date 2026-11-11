ALTER TABLE `user` DROP CHECK `user_status_known`;--> statement-breakpoint
ALTER TABLE `user` ADD CONSTRAINT `user_status_known` CHECK (`status` in ('invited', 'active', 'deactivated', 'archived'));
