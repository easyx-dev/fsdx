CREATE TABLE "approval_binding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"subject_type" varchar(64) NOT NULL,
	"subject_id" varchar(200),
	"flow_id" uuid,
	"kind" varchar(16) DEFAULT 'flow' NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_chain" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(100) NOT NULL,
	"description" text,
	"source_subject_type" varchar(64) NOT NULL,
	"source_subject_id" varchar(200),
	"trigger_result" varchar(16) DEFAULT 'approved' NOT NULL,
	"target_subject_type" varchar(64) NOT NULL,
	"target_subject_id" varchar(200),
	"target_flow_id" uuid,
	"binding_key" varchar(200),
	"action" jsonb NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "approval_chain_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"chain_id" uuid NOT NULL,
	"source_instance_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"target_instance_id" uuid,
	"target_subject_id" varchar(200),
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"triggered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_flow" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"subject_type" varchar(64) DEFAULT '*' NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"published_version_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "approval_flow_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"flow_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"base_version" integer DEFAULT 0 NOT NULL,
	"config" jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_flow_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"flow_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"flow_id" uuid NOT NULL,
	"flow_version" integer NOT NULL,
	"flow_snapshot" jsonb NOT NULL,
	"subject_type" varchar(64) NOT NULL,
	"subject_id" varchar(200) NOT NULL,
	"subject_title" varchar(200) NOT NULL,
	"subject_url" varchar(500),
	"base_snapshot" jsonb NOT NULL,
	"current_snapshot" jsonb NOT NULL,
	"subject_revision" varchar(100),
	"submitter_id" uuid,
	"submitter_kind" varchar(16) DEFAULT 'client' NOT NULL,
	"submitter_external" jsonb,
	"external_approvers" jsonb,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"result" varchar(16),
	"suspended_at" timestamp with time zone,
	"suspend_reason" varchar(200),
	"round" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"outcome_sync_error" text,
	"outcome_synced_at" timestamp with time zone,
	"idempotency_key" varchar(100),
	"callback_url" varchar(500),
	"callback_client_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_node_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"node_id" varchar(64) NOT NULL,
	"round" integer NOT NULL,
	"entry_seq" integer DEFAULT 1 NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"skip_reason" varchar(200)
);
--> statement-breakpoint
CREATE TABLE "approval_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"task_id" uuid,
	"node_id" varchar(64),
	"round" integer NOT NULL,
	"entry_seq" integer DEFAULT 1 NOT NULL,
	"action" varchar(32) NOT NULL,
	"actor_id" uuid,
	"actor_kind" varchar(16) DEFAULT 'client' NOT NULL,
	"actor_name" varchar(100),
	"target_user_id" uuid,
	"target_node_id" varchar(64),
	"comment" text,
	"attachment_ids" jsonb,
	"changes" jsonb,
	"snapshot_after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"node_id" varchar(64) NOT NULL,
	"round" integer NOT NULL,
	"entry_seq" integer DEFAULT 1 NOT NULL,
	"assignee_id" uuid,
	"assignee_external" jsonb,
	"kind" varchar(16) DEFAULT 'approve' NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"decision" varchar(16),
	"due_at" timestamp with time zone,
	"nudged_at" timestamp with time zone,
	"escalation_level" integer DEFAULT 0 NOT NULL,
	"auto_decide" varchar(16) DEFAULT 'none' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"node_id" varchar(64) NOT NULL,
	"round" integer NOT NULL,
	"entry_seq" integer NOT NULL,
	"state" varchar(16) DEFAULT 'waiting' NOT NULL,
	"split_group_id" varchar(100),
	"due_at" timestamp with time zone,
	"parent_token_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_automation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"trigger_fields" jsonb,
	"condition" text,
	"cron" varchar(64),
	"actions" jsonb NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_engine_data_permission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"scope" varchar(24) DEFAULT 'self' NOT NULL,
	"custom_dept_ids" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_data_view" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"view_type" varchar(16) DEFAULT 'table' NOT NULL,
	"query" jsonb NOT NULL,
	"view_config" jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_engine_definition" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"published_version_id" uuid,
	"is_published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_engine_definition_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"base_version" integer DEFAULT 0 NOT NULL,
	"schema" jsonb NOT NULL,
	"source" varchar(16) DEFAULT 'manual' NOT NULL,
	"ai_prompt" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_definition_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"schema" jsonb NOT NULL,
	"source" varchar(16) DEFAULT 'manual' NOT NULL,
	"ai_prompt" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_field_permission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"field_key" varchar(64) NOT NULL,
	"access" varchar(8) DEFAULT 'write' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"definition_version" integer NOT NULL,
	"schema_snapshot" jsonb NOT NULL,
	"data" jsonb NOT NULL,
	"ref_snapshot" jsonb,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"submitter_id" uuid NOT NULL,
	"submitter_kind" varchar(16) DEFAULT 'client' NOT NULL,
	"submitted_at" timestamp with time zone,
	"ai_pending" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_engine_instance_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"ref_snapshot" jsonb,
	"changed_by" uuid,
	"changed_by_kind" varchar(16) DEFAULT 'client' NOT NULL,
	"source" varchar(16) DEFAULT 'edit' NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_engine_print_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"content" jsonb NOT NULL,
	"paper_size" varchar(8) DEFAULT 'A4' NOT NULL,
	"margin" varchar(16) DEFAULT '15mm' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_engine_serial" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"definition_id" uuid NOT NULL,
	"period_key" varchar(16) NOT NULL,
	"current" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_dashboard" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"widgets" jsonb NOT NULL,
	"layout" jsonb,
	"visible_role_ids" jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "report_dataset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"primary_form_code" varchar(64) NOT NULL,
	"joins" jsonb DEFAULT '[]' NOT NULL,
	"fields" jsonb NOT NULL,
	"filters" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "report_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"dataset_id" uuid NOT NULL,
	"widget_id" uuid NOT NULL,
	"period_key" varchar(32) NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_widget" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"dataset_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"type" varchar(16) NOT NULL,
	"config" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "todo_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"source" varchar(16) NOT NULL,
	"assignee_id" uuid NOT NULL,
	"definition_id" uuid,
	"instance_id" uuid,
	"approval_task_id" uuid,
	"link" varchar(500),
	"title" varchar(200) NOT NULL,
	"due_at" timestamp with time zone,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_binding_target" ON "approval_binding" ("subject_type","subject_id") WHERE "subject_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_binding_default" ON "approval_binding" ("subject_type") WHERE "subject_id" is null;--> statement-breakpoint
CREATE INDEX "idx_approval_binding_flow" ON "approval_binding" ("flow_id");--> statement-breakpoint
CREATE INDEX "idx_approval_chain_source" ON "approval_chain" ("source_subject_type","source_subject_id");--> statement-breakpoint
CREATE INDEX "idx_approval_chain_target" ON "approval_chain" ("target_subject_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_chain_run" ON "approval_chain_run" ("source_instance_id","chain_id");--> statement-breakpoint
CREATE INDEX "idx_approval_chain_run_chain" ON "approval_chain_run" ("chain_id");--> statement-breakpoint
CREATE INDEX "idx_approval_chain_run_status" ON "approval_chain_run" ("status","triggered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_flow_code" ON "approval_flow" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_approval_flow_subject" ON "approval_flow" ("subject_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_flow_draft" ON "approval_flow_draft" ("flow_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_flow_version" ON "approval_flow_version" ("flow_id","version");--> statement-breakpoint
CREATE INDEX "idx_approval_instance_status" ON "approval_instance" ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_approval_instance_subject" ON "approval_instance" ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "idx_approval_instance_submitter" ON "approval_instance" ("submitter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_instance_idempotency" ON "approval_instance" ("idempotency_key") WHERE "idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_node_run" ON "approval_node_run" ("instance_id","node_id","round","entry_seq");--> statement-breakpoint
CREATE INDEX "idx_approval_node_run_instance" ON "approval_node_run" ("instance_id","round");--> statement-breakpoint
CREATE INDEX "idx_approval_record_instance" ON "approval_record" ("instance_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_approval_record_action" ON "approval_record" ("action");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_task_assignee" ON "approval_task" ("instance_id","node_id","round","entry_seq","assignee_id") WHERE "assignee_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_task_external" ON "approval_task" ("instance_id","node_id","round","entry_seq",("assignee_external" ->> 'externalId')) WHERE "assignee_id" is null;--> statement-breakpoint
CREATE INDEX "idx_approval_task_assignee_status" ON "approval_task" ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "idx_approval_task_instance" ON "approval_task" ("instance_id","round");--> statement-breakpoint
CREATE INDEX "idx_approval_task_due" ON "approval_task" ("status","due_at");--> statement-breakpoint
CREATE INDEX "idx_approval_token_instance" ON "approval_token" ("instance_id","round","state");--> statement-breakpoint
CREATE INDEX "idx_approval_token_node" ON "approval_token" ("instance_id","node_id","round","entry_seq");--> statement-breakpoint
CREATE INDEX "idx_approval_token_group" ON "approval_token" ("instance_id","split_group_id");--> statement-breakpoint
CREATE INDEX "idx_approval_token_due" ON "approval_token" ("state","due_at");--> statement-breakpoint
CREATE INDEX "idx_form_engine_automation_definition" ON "form_engine_automation" ("definition_id");--> statement-breakpoint
CREATE INDEX "idx_form_engine_automation_enabled" ON "form_engine_automation" ("trigger") WHERE "is_enabled" = true and "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_data_permission" ON "form_engine_data_permission" ("definition_id","role_id");--> statement-breakpoint
CREATE INDEX "idx_form_engine_data_view_definition" ON "form_engine_data_view" ("definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_definition_code" ON "form_engine_definition" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_definition_draft" ON "form_engine_definition_draft" ("definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_definition_version" ON "form_engine_definition_version" ("definition_id","version");--> statement-breakpoint
CREATE INDEX "idx_form_engine_definition_version_definition" ON "form_engine_definition_version" ("definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_field_permission" ON "form_engine_field_permission" ("definition_id","role_id","field_key");--> statement-breakpoint
CREATE INDEX "idx_form_engine_instance_definition_time" ON "form_engine_instance" ("definition_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_form_engine_instance_submitter" ON "form_engine_instance" ("submitter_id");--> statement-breakpoint
CREATE INDEX "idx_form_engine_instance_data_gin" ON "form_engine_instance" USING gin ("data" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "idx_form_engine_instance_ai_pending" ON "form_engine_instance" ("created_at") WHERE "ai_pending" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_instance_revision" ON "form_engine_instance_revision" ("instance_id","revision");--> statement-breakpoint
CREATE INDEX "idx_form_engine_instance_revision_instance" ON "form_engine_instance_revision" ("instance_id","revision" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_form_engine_print_template_definition" ON "form_engine_print_template" ("definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_form_engine_serial" ON "form_engine_serial" ("definition_id","period_key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_report_dashboard_code" ON "report_dashboard" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_report_dataset_code" ON "report_dataset" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_report_snapshot" ON "report_snapshot" ("dataset_id","period_key","widget_id");--> statement-breakpoint
CREATE INDEX "idx_report_snapshot_dataset" ON "report_snapshot" ("dataset_id");--> statement-breakpoint
CREATE INDEX "idx_report_widget_dataset" ON "report_widget" ("dataset_id");--> statement-breakpoint
CREATE INDEX "idx_todo_item_assignee_status" ON "todo_item" ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "idx_todo_item_instance" ON "todo_item" ("instance_id");--> statement-breakpoint
CREATE INDEX "idx_todo_item_approval_task" ON "todo_item" ("approval_task_id");--> statement-breakpoint
CREATE INDEX "idx_todo_item_due" ON "todo_item" ("due_at");--> statement-breakpoint
ALTER TABLE "approval_binding" ADD CONSTRAINT "approval_binding_flow_id_approval_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "approval_flow"("id");--> statement-breakpoint
ALTER TABLE "approval_chain" ADD CONSTRAINT "approval_chain_target_flow_id_approval_flow_id_fkey" FOREIGN KEY ("target_flow_id") REFERENCES "approval_flow"("id");--> statement-breakpoint
ALTER TABLE "approval_chain_run" ADD CONSTRAINT "approval_chain_run_chain_id_approval_chain_id_fkey" FOREIGN KEY ("chain_id") REFERENCES "approval_chain"("id");--> statement-breakpoint
ALTER TABLE "approval_chain_run" ADD CONSTRAINT "approval_chain_run_source_instance_id_approval_instance_id_fkey" FOREIGN KEY ("source_instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "approval_chain_run" ADD CONSTRAINT "approval_chain_run_target_instance_id_approval_instance_id_fkey" FOREIGN KEY ("target_instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "approval_flow_draft" ADD CONSTRAINT "approval_flow_draft_flow_id_approval_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "approval_flow"("id");--> statement-breakpoint
ALTER TABLE "approval_flow_version" ADD CONSTRAINT "approval_flow_version_flow_id_approval_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "approval_flow"("id");--> statement-breakpoint
ALTER TABLE "approval_instance" ADD CONSTRAINT "approval_instance_flow_id_approval_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "approval_flow"("id");--> statement-breakpoint
ALTER TABLE "approval_node_run" ADD CONSTRAINT "approval_node_run_instance_id_approval_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "approval_record" ADD CONSTRAINT "approval_record_instance_id_approval_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "approval_record" ADD CONSTRAINT "approval_record_task_id_approval_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "approval_task"("id");--> statement-breakpoint
ALTER TABLE "approval_task" ADD CONSTRAINT "approval_task_instance_id_approval_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "approval_task" ADD CONSTRAINT "approval_task_assignee_id_client_user_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "approval_token" ADD CONSTRAINT "approval_token_instance_id_approval_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "approval_instance"("id");--> statement-breakpoint
ALTER TABLE "form_engine_automation" ADD CONSTRAINT "form_engine_automation_1KrFL8V72zxh_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_data_permission" ADD CONSTRAINT "form_engine_data_permission_rrshnsEEdoHK_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_data_permission" ADD CONSTRAINT "form_engine_data_permission_role_id_client_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "client_role"("id");--> statement-breakpoint
ALTER TABLE "form_engine_data_view" ADD CONSTRAINT "form_engine_data_view_DQnzHmb1ECj0_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_definition_draft" ADD CONSTRAINT "form_engine_definition_draft_D86D4RfJvOtN_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_definition_version" ADD CONSTRAINT "form_engine_definition_version_QVHyrkW4dmE4_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_field_permission" ADD CONSTRAINT "form_engine_field_permission_mTAiS002KM0e_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_field_permission" ADD CONSTRAINT "form_engine_field_permission_role_id_client_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "client_role"("id");--> statement-breakpoint
ALTER TABLE "form_engine_instance" ADD CONSTRAINT "form_engine_instance_0YLVja1sjScP_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_instance_revision" ADD CONSTRAINT "form_engine_instance_revision_4XFlL9MHZ0u5_fkey" FOREIGN KEY ("instance_id") REFERENCES "form_engine_instance"("id");--> statement-breakpoint
ALTER TABLE "form_engine_print_template" ADD CONSTRAINT "form_engine_print_template_aqypp8WyTcX0_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "form_engine_serial" ADD CONSTRAINT "form_engine_serial_definition_id_form_engine_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "report_snapshot" ADD CONSTRAINT "report_snapshot_dataset_id_report_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "report_dataset"("id");--> statement-breakpoint
ALTER TABLE "report_snapshot" ADD CONSTRAINT "report_snapshot_widget_id_report_widget_id_fkey" FOREIGN KEY ("widget_id") REFERENCES "report_widget"("id");--> statement-breakpoint
ALTER TABLE "report_widget" ADD CONSTRAINT "report_widget_dataset_id_report_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "report_dataset"("id");--> statement-breakpoint
ALTER TABLE "todo_item" ADD CONSTRAINT "todo_item_assignee_id_client_user_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "todo_item" ADD CONSTRAINT "todo_item_definition_id_form_engine_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_engine_definition"("id");--> statement-breakpoint
ALTER TABLE "todo_item" ADD CONSTRAINT "todo_item_instance_id_form_engine_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "form_engine_instance"("id");--> statement-breakpoint
ALTER TABLE "todo_item" ADD CONSTRAINT "todo_item_approval_task_id_approval_task_id_fkey" FOREIGN KEY ("approval_task_id") REFERENCES "approval_task"("id");