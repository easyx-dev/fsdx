CREATE TABLE "admin_role" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(50) NOT NULL UNIQUE,
	"slug" varchar(50) NOT NULL UNIQUE,
	"permissions" jsonb DEFAULT '[]' NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "admin_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"username" varchar(50) NOT NULL UNIQUE,
	"email" varchar(255) NOT NULL UNIQUE,
	"password_hash" varchar(255) NOT NULL,
	"avatar" varchar(500),
	"admin_role_ids" jsonb DEFAULT '[]' NOT NULL,
	"is_root" boolean DEFAULT false NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_conversation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"scene" varchar(64) NOT NULL,
	"subject_type" varchar(64) NOT NULL,
	"subject_id" uuid NOT NULL,
	"owner_id" uuid,
	"title" text,
	"messages" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "api_client" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(100) NOT NULL,
	"description" text,
	"client_id" varchar(64) NOT NULL,
	"client_secret" varchar(128) NOT NULL,
	"client_type" varchar(16) DEFAULT 'user' NOT NULL,
	"client_user_id" uuid,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "captcha_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"type" varchar(20) NOT NULL,
	"target" varchar(255) NOT NULL,
	"code" varchar(10) NOT NULL,
	"used" boolean DEFAULT false NOT NULL,
	"expired_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_dept" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"org_id" uuid NOT NULL,
	"code" varchar(50) NOT NULL,
	"name" varchar(50) NOT NULL,
	"parent_id" uuid,
	"path" varchar(500) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"leader_user_id" uuid,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "client_org" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(50) NOT NULL,
	"name" varchar(50) NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "client_role" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(50) NOT NULL UNIQUE,
	"slug" varchar(50) NOT NULL UNIQUE,
	"permissions" jsonb DEFAULT '[]' NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "client_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"username" varchar(50) NOT NULL UNIQUE,
	"email" varchar(255) NOT NULL UNIQUE,
	"password_hash" varchar(255) NOT NULL,
	"avatar" varchar(500),
	"client_role_ids" jsonb DEFAULT '[]' NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "client_user_dept" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"dept_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_translation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"entity_type" varchar(50) NOT NULL,
	"entity_id" uuid NOT NULL,
	"field_name" varchar(100) NOT NULL,
	"locale" varchar(10) NOT NULL,
	"value" text NOT NULL,
	"value_type" varchar(20) DEFAULT 'text' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_ct_entity_field_locale" UNIQUE("entity_type","entity_id","field_name","locale")
);
--> statement-breakpoint
CREATE TABLE "dict" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(100) NOT NULL,
	"slug" varchar(50) NOT NULL UNIQUE,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "dict_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"dict_slug" varchar(50) NOT NULL,
	"label" varchar(100) NOT NULL,
	"value" varchar(100) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"extra_type" varchar(20),
	"extra" text,
	"color" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "external_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"trace_id" uuid,
	"parent_call_id" uuid,
	"step_index" integer,
	"span_id" varchar(16),
	"parent_span_id" varchar(16),
	"system" varchar(100) NOT NULL,
	"operation" varchar(100) NOT NULL,
	"kind" varchar(20) DEFAULT 'http' NOT NULL,
	"method" varchar(10),
	"url" varchar(2000),
	"status" varchar(20) DEFAULT 'running' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"next_retry_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"error_kind" varchar(30),
	"last_error" text,
	"retry_after_seconds" integer,
	"http_status" integer,
	"duration_ms" integer,
	"response_size" integer,
	"request_snapshot" jsonb,
	"response_body" text,
	"replay_mode" varchar(10) DEFAULT 'none' NOT NULL,
	"replay_key" varchar(200),
	"replay_payload" jsonb,
	"idempotency_key" varchar(200),
	"request_id" varchar(100),
	"operator_id" uuid,
	"operator_name" varchar(100),
	"operator_type" varchar(20),
	"started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_call_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"call_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"trigger" varchar(10) DEFAULT 'auto' NOT NULL,
	"status" varchar(20) DEFAULT 'failed' NOT NULL,
	"duration_ms" integer,
	"http_status" integer,
	"error_kind" varchar(30),
	"error" text,
	"response_body" text,
	"operator_id" uuid,
	"operator_name" varchar(100),
	"started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_target" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(100) NOT NULL,
	"name" varchar(100) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"base_url" varchar(500),
	"timeout_ms" integer DEFAULT 10000 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"retry_policy" jsonb,
	"capture" varchar(10) DEFAULT 'meta' NOT NULL,
	"alert_on_failure" boolean DEFAULT true NOT NULL,
	"silence_window_seconds" integer DEFAULT 0 NOT NULL,
	"inject_traceparent" boolean DEFAULT false NOT NULL,
	"inject_idempotency_key" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "external_trace" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"trace_key" varchar(32),
	"source" varchar(50) NOT NULL,
	"source_ref" varchar(200),
	"name" varchar(200),
	"status" varchar(20) DEFAULT 'running' NOT NULL,
	"call_total" integer DEFAULT 0 NOT NULL,
	"call_success" integer DEFAULT 0 NOT NULL,
	"call_failed" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"context" jsonb,
	"request_id" varchar(100),
	"operator_id" uuid,
	"operator_name" varchar(100),
	"operator_type" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"sha256" varchar(64) NOT NULL,
	"original_name" varchar(500) NOT NULL,
	"stored_name" varchar(500) NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size" bigint NOT NULL,
	"path" varchar(1000) NOT NULL,
	"width" integer,
	"height" integer,
	"tags" text[],
	"status" varchar(20) DEFAULT 'temp' NOT NULL,
	"expired_at" timestamp with time zone,
	"created_by_type" varchar(20),
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"user_type" varchar(20) NOT NULL,
	"title" varchar(200) NOT NULL,
	"content" text,
	"category" varchar(20) DEFAULT 'system' NOT NULL,
	"status" varchar(20) DEFAULT 'unread' NOT NULL,
	"related_link" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "news" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"title" varchar(500) NOT NULL,
	"slug" varchar(500) NOT NULL UNIQUE,
	"description" text,
	"content" text,
	"cover_image_id" uuid,
	"external_url" text,
	"is_published" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"is_recommended" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "operation_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" varchar(100),
	"operatorId" uuid,
	"operatorName" varchar(100) NOT NULL,
	"operatorType" varchar(20) DEFAULT 'admin' NOT NULL,
	"module" varchar(50) NOT NULL,
	"action" varchar(50) NOT NULL,
	"targetType" varchar(50) NOT NULL,
	"targetId" varchar(500),
	"targetName" varchar(500),
	"detail" jsonb,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_channel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"type" varchar(20) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"target" varchar(1000),
	"secret" text,
	"config" jsonb NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "push_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"batch_id" uuid NOT NULL,
	"scene" varchar(50) NOT NULL,
	"stage_index" integer,
	"dedupe_key" varchar(200),
	"event_key" varchar(100),
	"channel_id" uuid,
	"channel_snapshot" jsonb NOT NULL,
	"template_code" varchar(50),
	"payload" jsonb,
	"recipient" varchar(500) NOT NULL,
	"title" varchar(300),
	"content" text,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"next_retry_at" timestamp with time zone,
	"last_error" text,
	"error_kind" varchar(30),
	"response_status" integer,
	"response_body" text,
	"duration_ms" integer,
	"request_id" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_policy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"stages" jsonb DEFAULT '[]' NOT NULL,
	"template_code" varchar(50),
	"alert_on_failure" boolean DEFAULT true NOT NULL,
	"silence_window_seconds" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "push_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"channel_type" varchar(20),
	"format" varchar(20) DEFAULT 'text' NOT NULL,
	"title" varchar(300),
	"content" text NOT NULL,
	"variables" jsonb DEFAULT '[]' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "system_config" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"key" varchar(100) NOT NULL UNIQUE,
	"value" text NOT NULL,
	"client_visible" boolean DEFAULT false NOT NULL,
	"is_secret" boolean DEFAULT false NOT NULL,
	"value_type" varchar(20),
	"group_name" varchar(50),
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "track_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"time" timestamp with time zone NOT NULL,
	"user_id" uuid,
	"session_id" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"properties" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_event_meta" (
	"name" varchar(100) PRIMARY KEY,
	"label" varchar(100) NOT NULL,
	"category" varchar(50) NOT NULL,
	"description" text,
	"is_preset" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_property_meta" (
	"key" varchar(100) PRIMARY KEY,
	"label" varchar(100) NOT NULL,
	"data_type" varchar(20) DEFAULT 'string' NOT NULL,
	"description" text,
	"is_preset" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ui_translation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"locale" varchar(10) NOT NULL,
	"key" varchar(300) NOT NULL,
	"value" text NOT NULL,
	"value_type" varchar(20) DEFAULT 'input' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_ui_trans_locale_key" UNIQUE("locale","key")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "idx_admin_user_single_root" ON "admin_user" ("is_root") WHERE "is_root" = true;--> statement-breakpoint
CREATE INDEX "idx_ai_conversation_subject" ON "ai_conversation" ("subject_id");--> statement-breakpoint
CREATE INDEX "idx_ai_conversation_subject_updated" ON "ai_conversation" ("subject_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_api_client_client_id" ON "api_client" ("client_id");--> statement-breakpoint
CREATE INDEX "idx_api_client_owner" ON "api_client" ("client_user_id");--> statement-breakpoint
CREATE INDEX "idx_api_client_type_enabled" ON "api_client" ("client_type","is_enabled");--> statement-breakpoint
CREATE INDEX "idx_captcha_target_type" ON "captcha_code" ("target","type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_dept_org_code" ON "client_dept" ("org_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_client_dept_org" ON "client_dept" ("org_id");--> statement-breakpoint
CREATE INDEX "idx_client_dept_parent" ON "client_dept" ("parent_id");--> statement-breakpoint
CREATE INDEX "idx_client_dept_path" ON "client_dept" ("path");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_org_code" ON "client_org" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_user_dept" ON "client_user_dept" ("user_id","dept_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_user_dept_primary" ON "client_user_dept" ("user_id") WHERE "is_primary" = true;--> statement-breakpoint
CREATE INDEX "idx_client_user_dept_dept" ON "client_user_dept" ("dept_id");--> statement-breakpoint
CREATE INDEX "idx_ct_entity_locale" ON "content_translation" ("entity_type","entity_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dict_item_dict_slug_value" ON "dict_item" ("dict_slug","value");--> statement-breakpoint
CREATE INDEX "idx_external_call_trace" ON "external_call" ("trace_id","step_index");--> statement-breakpoint
CREATE INDEX "idx_external_call_system" ON "external_call" ("system","created_at");--> statement-breakpoint
CREATE INDEX "idx_external_call_created" ON "external_call" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_external_call_retry" ON "external_call" ("status","next_retry_at");--> statement-breakpoint
CREATE INDEX "idx_external_call_error" ON "external_call" ("error_kind","created_at");--> statement-breakpoint
CREATE INDEX "idx_external_attempt_call" ON "external_call_attempt" ("call_id","attempt_no");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_external_target_code" ON "external_target" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_external_target_kind" ON "external_target" ("kind");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_external_trace_key" ON "external_trace" ("trace_key");--> statement-breakpoint
CREATE INDEX "idx_external_trace_created" ON "external_trace" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_external_trace_source" ON "external_trace" ("source","created_at");--> statement-breakpoint
CREATE INDEX "idx_external_trace_status" ON "external_trace" ("status","created_at");--> statement-breakpoint
CREATE INDEX "idx_external_trace_ref" ON "external_trace" ("source_ref");--> statement-breakpoint
CREATE INDEX "idx_file_sha256" ON "file" ("sha256");--> statement-breakpoint
CREATE INDEX "idx_message_user" ON "message" ("user_type","user_id");--> statement-breakpoint
CREATE INDEX "idx_news_created_at" ON "news" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_operation_log_module" ON "operation_log" ("module");--> statement-breakpoint
CREATE INDEX "idx_operation_log_operator" ON "operation_log" ("operatorId");--> statement-breakpoint
CREATE INDEX "idx_operation_log_created_at" ON "operation_log" ("createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_channel_code" ON "push_channel" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_push_delivery_retry" ON "push_delivery" ("status","next_retry_at");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_batch" ON "push_delivery" ("batch_id");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_scene" ON "push_delivery" ("scene","created_at");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_dedupe" ON "push_delivery" ("dedupe_key");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_created" ON "push_delivery" ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_policy_code" ON "push_policy" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_template_code" ON "push_template" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_system_config_group" ON "system_config" ("group_name");--> statement-breakpoint
CREATE INDEX "idx_track_event_time" ON "track_event" ("time" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_track_event_name_time" ON "track_event" ("name","time" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_track_event_user_id" ON "track_event" ("user_id");--> statement-breakpoint
CREATE INDEX "idx_track_event_session_id" ON "track_event" ("session_id");--> statement-breakpoint
CREATE INDEX "idx_track_event_created_at" ON "track_event" ("created_at");--> statement-breakpoint
ALTER TABLE "api_client" ADD CONSTRAINT "api_client_client_user_id_client_user_id_fkey" FOREIGN KEY ("client_user_id") REFERENCES "client_user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_org_id_client_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "client_org"("id");--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_parent_id_client_dept_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "client_dept"("id");--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_leader_user_id_client_user_id_fkey" FOREIGN KEY ("leader_user_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "client_user_dept" ADD CONSTRAINT "client_user_dept_user_id_client_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "client_user_dept" ADD CONSTRAINT "client_user_dept_dept_id_client_dept_id_fkey" FOREIGN KEY ("dept_id") REFERENCES "client_dept"("id");--> statement-breakpoint
ALTER TABLE "dict_item" ADD CONSTRAINT "dict_item_dict_slug_dict_slug_fkey" FOREIGN KEY ("dict_slug") REFERENCES "dict"("slug") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "external_call" ADD CONSTRAINT "external_call_trace_id_external_trace_id_fkey" FOREIGN KEY ("trace_id") REFERENCES "external_trace"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "external_call" ADD CONSTRAINT "external_call_parent_call_id_external_call_id_fkey" FOREIGN KEY ("parent_call_id") REFERENCES "external_call"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "external_call_attempt" ADD CONSTRAINT "external_call_attempt_call_id_external_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "external_call"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "news" ADD CONSTRAINT "news_cover_image_id_file_id_fkey" FOREIGN KEY ("cover_image_id") REFERENCES "file"("id");--> statement-breakpoint
ALTER TABLE "news" ADD CONSTRAINT "news_created_by_id_admin_user_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admin_user"("id");--> statement-breakpoint
ALTER TABLE "news" ADD CONSTRAINT "news_updated_by_id_admin_user_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admin_user"("id");--> statement-breakpoint
ALTER TABLE "push_delivery" ADD CONSTRAINT "push_delivery_channel_id_push_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "push_channel"("id") ON DELETE SET NULL;