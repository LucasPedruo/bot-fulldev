import type { BaileysEventMap } from "@whiskeysockets/baileys";
import { env } from "../config/env.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { resolvePhoneJids } from "../shared/mentions.js";
import { whatsapp } from "../whatsapp/client.js";
import { buildWelcome } from "./clube-content.js";

export type ClubeMembershipListenerOptions = {
  group?: string;
  queue?: { enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage> };
  resolveParticipantJids?: (jids: string[]) => Promise<string[]>;
};

export function createClubeMembershipListener(
  options: ClubeMembershipListenerOptions = {}
): (update: BaileysEventMap["group-participants.update"]) => Promise<void> {
  const queue = options.queue ?? queueService;
  const resolveParticipantJids =
    options.resolveParticipantJids ??
    (async (jids: string[]) => {
      const socket = whatsapp.getSocket();
      return socket ? resolvePhoneJids(jids, socket) : jids;
    });

  return async function handleParticipantsUpdate(update): Promise<void> {
    const group = options.group ?? env.CLUBE_GROUP;
    if (!group || update.id !== group || update.action !== "add") {
      return;
    }

    const jids = await resolveParticipantJids(update.participants.map((participant) => participant.id));
    if (jids.length === 0) {
      return;
    }

    const { text, mentions } = buildWelcome(jids);
    await queue.enqueue({
      type: "networking",
      destinationGroup: group,
      payload: { text, mentions },
      // Reactive and low-frequency, like the networking welcome - not subject to quiet hours.
      bypassQuietHours: true
    });
    logger.info({ groupJid: group, jids }, "Clube welcome message queued");
  };
}
