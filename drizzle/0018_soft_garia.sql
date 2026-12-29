CREATE TABLE "jetbrains_licenses" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "jetbrains_licenses_email_unique" UNIQUE("email")
);
