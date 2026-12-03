CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`opened_on` text NOT NULL,
	`closed_on` text,
	`is_overdue` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_accounts_code` ON `accounts` (`code`);--> statement-breakpoint
CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `billing_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`month` text NOT NULL,
	`ran_on` text NOT NULL,
	`ran_by` text NOT NULL,
	`invoices` integer NOT NULL,
	`estimated` integer NOT NULL,
	`total` real NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_billing_runs_month` ON `billing_runs` (`month`);--> statement-breakpoint
CREATE TABLE `devices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`meter_id` integer NOT NULL,
	`serial` text NOT NULL,
	`start_value` real NOT NULL,
	`installed_on` text NOT NULL,
	`offset` real NOT NULL,
	FOREIGN KEY (`meter_id`) REFERENCES `meters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_devices_meter` ON `devices` (`meter_id`);--> statement-breakpoint
CREATE TABLE `invoice_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`invoice_id` integer NOT NULL,
	`meter_id` integer NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`quantity` real NOT NULL,
	`price` real,
	`amount` real NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`meter_id`) REFERENCES `meters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_invoice_lines_invoice` ON `invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`number` text NOT NULL,
	`account_id` integer NOT NULL,
	`month` text NOT NULL,
	`issued_on` text NOT NULL,
	`due_on` text NOT NULL,
	`total` real NOT NULL,
	`is_estimated` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_invoices_number` ON `invoices` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_invoices_month` ON `invoices` (`account_id`,`month`);--> statement-breakpoint
CREATE TABLE `meters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`account_id` integer NOT NULL,
	`installed_on` text NOT NULL,
	`removed_on` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_meters_code` ON `meters` (`code`);--> statement-breakpoint
CREATE INDEX `ix_meters_account` ON `meters` (`account_id`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`account_id` integer NOT NULL,
	`amount` real NOT NULL,
	`received_on` text NOT NULL,
	`reference` text,
	`status` text NOT NULL,
	`recorded_by` text NOT NULL,
	`reverse_reason` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_payments_account` ON `payments` (`account_id`);--> statement-breakpoint
CREATE TABLE `readings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`meter_id` integer NOT NULL,
	`month` text NOT NULL,
	`kind` text NOT NULL,
	`value` real NOT NULL,
	`total` real NOT NULL,
	`usage` real NOT NULL,
	`estimated_usage` real,
	`corrected_in` text,
	`is_unusual` integer NOT NULL,
	`review_note` text,
	`recorded_on` text NOT NULL,
	`recorded_by` text NOT NULL,
	FOREIGN KEY (`meter_id`) REFERENCES `meters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_readings_month` ON `readings` (`meter_id`,`month`);--> statement-breakpoint
CREATE TABLE `tariff_choices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`meter_id` integer NOT NULL,
	`tariff_id` integer NOT NULL,
	`valid_from` text NOT NULL,
	FOREIGN KEY (`meter_id`) REFERENCES `meters`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tariff_id`) REFERENCES `tariffs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_tariff_choices_from` ON `tariff_choices` (`meter_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `tariff_prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tariff_id` integer NOT NULL,
	`valid_from` text NOT NULL,
	`monthly_charge` real NOT NULL,
	`blocks` text NOT NULL,
	FOREIGN KEY (`tariff_id`) REFERENCES `tariffs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_tariff_prices_from` ON `tariff_prices` (`tariff_id`,`valid_from`);--> statement-breakpoint
CREATE TABLE `tariffs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_tariffs_code` ON `tariffs` (`code`);