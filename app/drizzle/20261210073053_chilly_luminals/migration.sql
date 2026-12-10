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
CREATE TABLE "client_user_dept" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"dept_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_dept_org_code" ON "client_dept" ("org_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_client_dept_org" ON "client_dept" ("org_id");--> statement-breakpoint
CREATE INDEX "idx_client_dept_parent" ON "client_dept" ("parent_id");--> statement-breakpoint
CREATE INDEX "idx_client_dept_path" ON "client_dept" ("path");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_org_code" ON "client_org" ("code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_user_dept" ON "client_user_dept" ("user_id","dept_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_user_dept_primary" ON "client_user_dept" ("user_id") WHERE "is_primary" = true;--> statement-breakpoint
CREATE INDEX "idx_client_user_dept_dept" ON "client_user_dept" ("dept_id");--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_org_id_client_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "client_org"("id");--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_parent_id_client_dept_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "client_dept"("id");--> statement-breakpoint
ALTER TABLE "client_dept" ADD CONSTRAINT "client_dept_leader_user_id_client_user_id_fkey" FOREIGN KEY ("leader_user_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "client_user_dept" ADD CONSTRAINT "client_user_dept_user_id_client_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "client_user"("id");--> statement-breakpoint
ALTER TABLE "client_user_dept" ADD CONSTRAINT "client_user_dept_dept_id_client_dept_id_fkey" FOREIGN KEY ("dept_id") REFERENCES "client_dept"("id");