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
CREATE UNIQUE INDEX "uq_push_channel_code" ON "push_channel" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_push_delivery_retry" ON "push_delivery" ("status","next_retry_at");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_batch" ON "push_delivery" ("batch_id");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_scene" ON "push_delivery" ("scene","created_at");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_dedupe" ON "push_delivery" ("dedupe_key");--> statement-breakpoint
CREATE INDEX "idx_push_delivery_created" ON "push_delivery" ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_policy_code" ON "push_policy" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_template_code" ON "push_template" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
ALTER TABLE "push_delivery" ADD CONSTRAINT "push_delivery_channel_id_push_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "push_channel"("id") ON DELETE SET NULL;