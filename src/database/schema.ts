import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const appMetadata = pgTable("app_metadata", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull().unique(),
  value: text("value").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});

export const messageQueueStatus = pgEnum("message_queue_status", ["pending", "processing", "sent", "failed", "cancelled"]);

export const messageQueueType = pgEnum("message_queue_type", [
  "manual",
  "job",
  "contest",
  "event",
  "event_reminder",
  "event_promo",
  "networking"
]);

export const messageQueue = pgTable(
  "message_queue",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: messageQueueType("type").notNull(),
    destinationGroup: text("destination_group").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: messageQueueStatus("status").notNull().default("pending"),
    priority: integer("priority").notNull().default(0),
    bypassQuietHours: boolean("bypass_quiet_hours").notNull().default(false),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    lastError: text("last_error"),
    processingStartedAt: timestamp("processing_started_at", { withTimezone: true })
  },
  (table) => [
    index("message_queue_pending_idx").on(table.status, table.scheduledFor, table.priority),
    index("message_queue_destination_idx").on(table.destinationGroup)
  ]
);

export const jobLevel = pgEnum("job_level", ["intern", "junior", "mid", "senior"]);

export const jobCategory = pgEnum("job_category", [
  "frontend",
  "backend",
  "fullstack",
  "mobile",
  "devops",
  "data",
  "qa",
  "design",
  "other"
]);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalId: text("external_id").notNull(),
    source: text("source").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    remote: boolean("remote").notNull(),
    level: jobLevel("level"),
    category: jobCategory("category").notNull(),
    technologies: jsonb("technologies").$type<string[]>().notNull().default([]),
    url: text("url").notNull(),
    fingerprint: text("fingerprint").notNull().unique(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("jobs_source_external_id_unique").on(table.source, table.externalId),
    index("jobs_source_idx").on(table.source),
    index("jobs_discovered_at_idx").on(table.discoveredAt)
  ]
);

export const jobDeliveries = pgTable(
  "job_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    destinationGroup: text("destination_group").notNull(),
    queueMessageId: uuid("queue_message_id").references(() => messageQueue.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("job_deliveries_job_destination_unique").on(table.jobId, table.destinationGroup),
    index("job_deliveries_destination_idx").on(table.destinationGroup)
  ]
);

export const contests = pgTable(
  "contests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalId: text("external_id").notNull(),
    source: text("source").notNull(),
    organ: text("organ").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    url: text("url").notNull(),
    fingerprint: text("fingerprint").notNull().unique(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("contests_source_external_id_unique").on(table.source, table.externalId),
    index("contests_source_idx").on(table.source),
    index("contests_discovered_at_idx").on(table.discoveredAt)
  ]
);

export const contestDeliveries = pgTable(
  "contest_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => contests.id),
    destinationGroup: text("destination_group").notNull(),
    queueMessageId: uuid("queue_message_id").references(() => messageQueue.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("contest_deliveries_contest_destination_unique").on(table.contestId, table.destinationGroup),
    index("contest_deliveries_destination_idx").on(table.destinationGroup)
  ]
);

export const groupActivity = pgTable("group_activity", {
  groupJid: text("group_jid").primaryKey(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  mentionMuteUntil: timestamp("mention_mute_until", { withTimezone: true }),
  messagesToday: integer("messages_today").notNull().default(0),
  messagesTodayDate: date("messages_today_date"),
  ambientReplyMuteUntil: timestamp("ambient_reply_mute_until", { withTimezone: true }),
  lastAmbientReactionAt: timestamp("last_ambient_reaction_at", { withTimezone: true })
});

export const groupMembershipAction = pgEnum("group_membership_action", ["add", "remove"]);

export const groupMembershipLog = pgTable(
  "group_membership_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    participantJid: text("participant_jid").notNull(),
    action: groupMembershipAction("action").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [index("group_membership_log_group_occurred_idx").on(table.groupJid, table.occurredAt)]
);

export const networkingSpotlightSlot = pgEnum("networking_spotlight_slot", ["morning", "lunch", "night"]);

export const networkingSpotlightLog = pgTable(
  "networking_spotlight_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    participantJid: text("participant_jid").notNull(),
    slot: networkingSpotlightSlot("slot").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [index("networking_spotlight_log_group_slot_used_idx").on(table.groupJid, table.slot, table.usedAt)]
);

export const mentionReplyLog = pgTable(
  "mention_reply_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    repliedAt: timestamp("replied_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [index("mention_reply_log_group_replied_idx").on(table.groupJid, table.repliedAt)]
);

export const ambientReplyLog = pgTable(
  "ambient_reply_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    repliedAt: timestamp("replied_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [index("ambient_reply_log_group_replied_idx").on(table.groupJid, table.repliedAt)]
);

export const eventModality = pgEnum("event_modality", ["in_person", "online", "hybrid"]);

export const events = pgTable(
  "events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalId: text("external_id").notNull(),
    source: text("source").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    modality: eventModality("modality").notNull(),
    url: text("url").notNull(),
    fingerprint: text("fingerprint").notNull().unique(),
    // Null for "to be announced" events with no confirmed date.
    startDate: timestamp("start_date", { withTimezone: true }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("events_source_external_id_unique").on(table.source, table.externalId),
    index("events_source_idx").on(table.source),
    index("events_discovered_at_idx").on(table.discoveredAt),
    index("events_start_date_idx").on(table.startDate)
  ]
);

export const eventNotificationType = pgEnum("event_notification_type", [
  "new_event",
  "registration_open",
  "event_7_days",
  "event_3_days",
  "event_tomorrow",
  "event_today",
  "event_promo"
]);

export const eventNotifications = pgTable(
  "event_notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    type: eventNotificationType("type").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [unique("event_notifications_event_type_unique").on(table.eventId, table.type)]
);


// One row per person per group. Strikes are scoped to the group so a slip in one jobs group does
// not count towards a removal from another.
export const moderationStrikes = pgTable(
  "moderation_strikes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    participantJid: text("participant_jid").notNull(),
    strikes: integer("strikes").notNull().default(0),
    lastStrikeAt: timestamp("last_strike_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [unique("moderation_strikes_group_participant_unique").on(table.groupJid, table.participantJid)]
);

// Someone removed for hitting the strike limit. `blockedUntil` is what the join-request approver
// checks - once it passes, the person may come back and their strikes start over.
export const groupBlocklist = pgTable(
  "group_blocklist",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupJid: text("group_jid").notNull(),
    participantJid: text("participant_jid").notNull(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique("group_blocklist_group_participant_unique").on(table.groupJid, table.participantJid),
    index("group_blocklist_until_idx").on(table.blockedUntil)
  ]
);

// Access tokens for the site's /clube-da-luta page. A new row is created every rotation period;
// the newest unexpired one is the "current" token, older ones stay valid for a short grace window.
export const clubeTokens = pgTable("clube_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
});

// Which Clube da Luta videos (the roadmap at clube-luta.data.ts on the site) the bot has already
// announced in the group - so a poll only ever notifies once per video id, and the first-ever poll
// can baseline the existing roadmap instead of replaying it as "new".
export const clubeVideoAnnouncements = pgTable("clube_video_announcements", {
  videoId: text("video_id").primaryKey(),
  title: text("title").notNull(),
  announcedAt: timestamp("announced_at", { withTimezone: true }).notNull().defaultNow()
});

// JetBrains giveaway: one row per discount code, filled with who redeemed it.
export const jetbrainsLicenses = pgTable("jetbrains_licenses", {
  code: text("code").primaryKey(),
  name: text("name"),
  email: text("email").unique(),
  claimedAt: timestamp("claimed_at", { withTimezone: true })
});
