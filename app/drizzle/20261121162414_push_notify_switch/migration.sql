DROP TABLE "user_config";--> statement-breakpoint
ALTER TABLE "message" RENAME COLUMN "type" TO "category";--> statement-breakpoint
ALTER TABLE "message" ALTER COLUMN "category" SET DATA TYPE varchar(20) USING "category"::varchar(20);
--> statement-breakpoint
-- 站内信类别值收敛：旧的 type 列只有 system 一种取值，其余一律归为 notification
UPDATE "message" SET "category" = 'system' WHERE "category" IS NULL OR "category" = '';
--> statement-breakpoint
-- 迁移后废弃的系统配置项（邮件 / 短信凭据已迁到推送渠道，通知总闸取消）
DELETE FROM "system_config" WHERE "key" IN (
	'smtp_host','smtp_port','smtp_secure','smtp_user','smtp_pass','smtp_from',
	'sms_provider','sms_aliyun_access_key_id','sms_aliyun_access_key_secret',
	'sms_aliyun_sign_name','sms_aliyun_template_code','notify_enabled'
);
