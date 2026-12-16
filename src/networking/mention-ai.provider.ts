import { env } from "../config/env.js";
import { logger } from "../shared/logger.js";
import { buildPersonaSystemPrompt } from "./persona.js";

// Groq's free tier (https://console.groq.com) - OpenAI-compatible chat completions endpoint, no
// credit card required, rate limits (~30 req/min) far above what this feature can ever need
// (capped at NETWORKING_MENTION_MAX_PER_HOUR replies per group). Any failure (missing key, rate
// limit, timeout, malformed response) falls back to the existing template replies - this must
// never block or crash the mention-reply flow.
// A identidade do Quackson (nome, personalidade e contexto da comunidade) vive em persona.ts.
const systemPrompt = buildPersonaSystemPrompt();

// Matches someone directly accusing/asking if the bot is "o Igor" (accent-insensitive). Deliberately
// narrow - only fires on "você é/virou o Igor"-shaped phrasing, not every passing mention of the name.
function isIgorCallout(messageText: string): boolean {
  const normalized = messageText
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

  return (
    /(voce|\bce\b).{0,15}(e|virou).{0,10}\bigor\b/.test(normalized) ||
    /\bigor\b.{0,15}(voce|\bce\b)\b/.test(normalized)
  );
}

export function buildMentionPrompt(messageText?: string): string {
  if (messageText && isIgorCallout(messageText)) {
    return 'Alguém insinuou que você é "o Igor". Responda com bom humor negando que você é ele, mas dizendo que é um amigo muito próximo dele - tão próximo que pegou algumas manias dele. Não invente sobrenome, história ou qualquer outro detalhe novo sobre essa pessoa.';
  }

  if (messageText && messageText.trim().length > 0) {
    return `Alguém te mencionou no grupo dizendo: "${messageText.trim()}". Responda de verdade ao que essa pessoa disse ou perguntou, de forma direta e simpática, sem fugir do assunto.`;
  }

  return "Alguém te mencionou no grupo, sem mais contexto na mensagem. Responda de forma simpática e curta.";
}

export async function generateMentionReply(messageText?: string): Promise<string | undefined> {
  if (!env.GROQ_API_KEY) {
    return undefined;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL,
        // gpt-oss models (the current default) spend part of the token budget "thinking" in a
        // separate reasoning field before writing the actual reply - low effort plus a generous
        // token budget leaves enough room for both, or the reply comes back empty.
        reasoning_effort: "low",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: buildMentionPrompt(messageText) }
        ],
        max_tokens: 200,
        temperature: 0.9
      })
    });

    if (!response.ok) {
      throw new Error(`Groq request failed with HTTP ${response.status}: ${await response.text()}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();

    if (!text) {
      logger.warn({ data }, "Groq returned an empty reply, falling back to template");
      return undefined;
    }

    return text;
  } catch (err) {
    logger.warn({ err }, "Groq mention reply generation failed, falling back to template");
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}
