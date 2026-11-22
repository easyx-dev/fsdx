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
ALTER TABLE "external_call" ADD CONSTRAINT "external_call_trace_id_external_trace_id_fkey" FOREIGN KEY ("trace_id") REFERENCES "external_trace"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "external_call" ADD CONSTRAINT "external_call_parent_call_id_external_call_id_fkey" FOREIGN KEY ("parent_call_id") REFERENCES "external_call"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "external_call_attempt" ADD CONSTRAINT "external_call_attempt_call_id_external_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "external_call"("id") ON DELETE CASCADE;