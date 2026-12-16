CREATE TABLE "clube_video_announcements" (
	"video_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"announced_at" timestamp with time zone DEFAULT now() NOT NULL
);
