import { env } from "../config/env.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { whatsapp } from "../whatsapp/client.js";
import { applyTokenToDescription, buildTokenAnnouncement } from "./clube-content.js";
import { clubeTokenService, type ClubeTokenService } from "./clube-token.service.js";

export type ClubeRotationServiceOptions = {
  tokens?: Pick<ClubeTokenService, "rotateIfNeeded">;
  queue?: { enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage> };
  group?: string;
  descriptionGroups?: string[];
  updateDescription?: (groupJid: string, token: string) => Promise<void>;
};

export class ClubeRotationService {
  constructor(private readonly options: ClubeRotationServiceOptions = {}) {}

  /**
   * Generates a new token when the current one expired (every CLUBE_TOKEN_ROTATION_DAYS days),
   * then publishes it: pinned in the group descriptions and announced in the Clube group. Calling
   * it while a token is still valid is a no-op, so it is safe to run on boot and on a daily cron.
   */
  async run(): Promise<{ rotated: boolean }> {
    const group = this.options.group ?? env.CLUBE_GROUP;
    if (!group) {
      logger.warn("CLUBE_GROUP is not set - skipping Clube token rotation");
      return { rotated: false };
    }

    const tokens = this.options.tokens ?? clubeTokenService;
    const queue = this.options.queue ?? queueService;
    const updateDescription = this.options.updateDescription ?? defaultUpdateDescription;
    const descriptionGroups = [...new Set([group, ...(this.options.descriptionGroups ?? env.CLUBE_TOKEN_DESCRIPTION_GROUPS)])];

    const { current, rotated } = await tokens.rotateIfNeeded();

    if (rotated) {
      logger.info({ expiresAt: current.expiresAt }, "Clube token rotated");
      // Only announced on an actual rotation - members don't need to be told the same token again.
      await queue.enqueue({
        type: "networking",
        destinationGroup: group,
        payload: { text: buildTokenAnnouncement(current.token, current.expiresAt) },
        priority: 10
      });
    }

    // Synced every run, not just on rotation: at boot the WhatsApp socket may not be ready yet
    // when this first runs, so a run that didn't rotate is what repairs a description left stale
    // by an earlier failed attempt (otherwise it would stay wrong until the next rotation days away).
    for (const groupJid of descriptionGroups) {
      try {
        await updateDescription(groupJid, current.token);
      } catch (error) {
        logger.warn({ err: error, groupJid }, "Could not update the group description with the Clube token");
      }
    }

    return { rotated };
  }
}

const SOCKET_WAIT_TIMEOUT_MS = 20_000;
const SOCKET_WAIT_POLL_MS = 500;

async function defaultUpdateDescription(groupJid: string, token: string): Promise<void> {
  // At boot this runs right after `whatsapp.start()` is kicked off (not awaited), so the socket is
  // very likely still connecting - give it a bounded window instead of failing immediately.
  const deadline = Date.now() + SOCKET_WAIT_TIMEOUT_MS;
  while (whatsapp.getStatus() !== "connected" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SOCKET_WAIT_POLL_MS));
  }

  const socket = whatsapp.getSocket();
  if (!socket || whatsapp.getStatus() !== "connected") {
    throw new Error("WhatsApp socket is not available");
  }

  const metadata = await socket.groupMetadata(groupJid);
  await whatsapp.updateGroupDescription(groupJid, applyTokenToDescription(metadata.desc, token));
}

export const clubeRotationService = new ClubeRotationService();
