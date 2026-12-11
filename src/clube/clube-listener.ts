import type { WAMessage } from "@whiskeysockets/baileys";
import { env } from "../config/env.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { extractMessageText } from "../shared/messages.js";
import { buildMentionTag, resolvePhoneJid } from "../shared/mentions.js";
import { whatsapp } from "../whatsapp/client.js";
import { buildCommandReply, isTokenQuestion, parseClubeCommand } from "./clube-commands.js";
import { buildTokenMessage, buildTokenUnavailableMessage } from "./clube-content.js";
import { clubeTokenService, type ClubeTokenService } from "./clube-token.service.js";

export type ClubeListenerOptions = {
  group?: string;
  tokens?: Pick<ClubeTokenService, "getCurrent">;
  queue?: { enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage> };
  resolveSenderJid?: (jid: string) => Promise<string>;
  /** Minimum gap between two automatic "what's the password?" answers to the same person. */
  questionCooldownMs?: number;
  now?: () => number;
};

// Answers /commands and "qual a senha?" questions inside the Clube group. Replies are queued (not
// sent directly) so they share the bot's send pacing; priority is raised so they are not stuck
// behind a batch of scheduled posts, and they ignore quiet hours because someone is waiting.
export function createClubeListener(options: ClubeListenerOptions = {}): (message: WAMessage) => Promise<void> {
  const tokens = options.tokens ?? clubeTokenService;
  const queue = options.queue ?? queueService;
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.questionCooldownMs ?? 10 * 60 * 1000;
  const lastAnswered = new Map<string, number>();
  const resolveSenderJid =
    options.resolveSenderJid ??
    (async (jid: string) => {
      const socket = whatsapp.getSocket();
      return socket ? resolvePhoneJid(jid, socket) : jid;
    });

  return async function handleIncomingMessage(message: WAMessage): Promise<void> {
    const group = options.group ?? env.CLUBE_GROUP;
    const groupJid = message.key?.remoteJid;

    if (!group || groupJid !== group || message.key.fromMe) {
      return;
    }

    const text = extractMessageText(message);
    const command = parseClubeCommand(text);
    const question = !command && isTokenQuestion(text);

    if (!command && !question) {
      return;
    }

    const rawSender = message.key.participant;
    const sender = rawSender ? await resolveSenderJid(rawSender) : undefined;

    try {
      const token = await tokens.getCurrent();
      let reply: string;
      let mentions: string[] | undefined;

      if (command) {
        reply = buildCommandReply(command, token);
      } else {
        if (!sender) {
          return;
        }

        const last = lastAnswered.get(sender);
        if (last !== undefined && now() - last < cooldownMs) {
          return;
        }
        lastAnswered.set(sender, now());

        const body = token ? buildTokenMessage(token.token, token.expiresAt) : buildTokenUnavailableMessage();
        reply = `${buildMentionTag(sender)} ${body}`;
        mentions = [sender];
      }

      await queue.enqueue({
        type: "networking",
        destinationGroup: groupJid,
        payload: mentions ? { text: reply, mentions } : { text: reply },
        priority: 10,
        bypassQuietHours: true
      });
    } catch (error) {
      logger.error({ err: error, groupJid }, "Failed to answer a Clube da Luta command");
    }
  };
}
