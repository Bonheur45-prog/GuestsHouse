-- The email log belongs to a company (or to the platform when it has none): row-level
-- security as everywhere else. Rows with no company are seen only in the platform scope.
SELECT apply_tenancy('email_log');
--> statement-breakpoint
ALTER TABLE email_log ADD CONSTRAINT email_log_status CHECK (status IN ('sent', 'failed', 'not_set_up'));
--> statement-breakpoint
ALTER TABLE user_tokens ADD CONSTRAINT user_tokens_kind CHECK (kind IN ('invite', 'reset'));
--> statement-breakpoint
-- Tokens are reached only by the login code, in the platform scope.
ALTER TABLE user_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_tokens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_only ON user_tokens USING (app_is_platform()) WITH CHECK (app_is_platform());
