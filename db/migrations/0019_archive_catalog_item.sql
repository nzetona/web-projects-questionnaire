ALTER TABLE `pricing_catalog_item` ADD `archived` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `pricing_audit` DROP CHECK `pricing_audit_kind_known`;--> statement-breakpoint
ALTER TABLE `pricing_audit` ADD CONSTRAINT `pricing_audit_kind_known` CHECK (`kind` in ('catalog_created', 'catalog_updated', 'catalog_deactivated', 'catalog_duplicated', 'catalog_archived', 'catalog_restored', 'rate_changed'));
