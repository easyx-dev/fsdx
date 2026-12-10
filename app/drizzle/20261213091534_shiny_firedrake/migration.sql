ALTER TABLE "client_role" ADD COLUMN "data_scope" jsonb;--> statement-breakpoint
ALTER TABLE "client_user" ADD COLUMN "leader_user_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_client_user_leader" ON "client_user" ("leader_user_id");--> statement-breakpoint
ALTER TABLE "client_user" ADD CONSTRAINT "client_user_leader_user_id_client_user_id_fkey" FOREIGN KEY ("leader_user_id") REFERENCES "client_user"("id");