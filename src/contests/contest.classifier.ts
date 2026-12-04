import { env } from "../config/env.js";
import { logger } from "../shared/logger.js";

// This classifier is the last gate before a concurso público notice reaches a real WhatsApp group,
// and the keyword heuristics in contest.normalizer.ts are necessarily loose (a document mentioning
// "tecnologia da informação" says nothing about whether THIS posting is open, future, or already
// decided). The cost asymmetry here is the opposite of message moderation: posting something wrong
// is a visible, embarrassing mistake in front of the whole community, while silently skipping a
// real opportunity costs nothing - nobody notices a message that never arrived. So every failure
// path (no key, timeout, bad response, unparseable answer) resolves to "exclude".
const systemPrompt = [
  "Você analisa um trecho de um edital publicado no Diário Oficial da União e decide se ele deve",
  "ser divulgado em um grupo de WhatsApp de tecnologia para vagas e concursos públicos de TI.",
  "",
  "INCLUA (responda include) somente se TODAS as condições forem verdadeiras:",
  "- O cargo/vaga do próprio edital é especificamente de tecnologia da informação (ex.: analista",
  "  de sistemas, desenvolvedor, programador, técnico em informática, analista de TI, segurança da",
  "  informação, banco de dados, redes). Não basta o documento mencionar TI entre várias áreas -",
  "  precisa ser um cargo de TI.",
  "- As inscrições estão abertas agora OU o edital anuncia uma abertura futura (ex.: 'abrirá",
  "  inscrições em', 'edital de abertura previsto para').",
  "",
  "EXCLUA (responda exclude) sempre que:",
  "- O edital for homologação de inscrições ou de resultado, resultado preliminar ou final,",
  "  convocação, nomeação, posse, classificação, julgamento de recurso, errata de gabarito ou",
  "  qualquer ato que trate de um concurso já em andamento ou encerrado.",
  "- O cargo não for especificamente de TI (ex.: professor de qualquer área, concurso unificado",
  "  cobrindo múltiplas áreas sem o cargo específico ser de TI, cargos administrativos genéricos).",
  "- Não estiver claro que as inscrições estão abertas ou previstas para abrir - na dúvida, exclua.",
  "",
  'Responda APENAS com um JSON: {"decision":"include"|"exclude","reason":"<motivo curto>"}'
].join("\n");

export type ContestClassification = {
  include: boolean;
  reason: string;
};

const EXCLUDED: ContestClassification = { include: false, reason: "classifier-unavailable" };

export async function classifyContestNotice(identifica: string, leadSection: string): Promise<ContestClassification> {
  if (!env.GROQ_API_KEY) {
    return EXCLUDED;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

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
        reasoning_effort: "low",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Identifica: ${identifica}\n\nTrecho inicial do texto:\n${leadSection}` }
        ],
        max_tokens: 300,
        temperature: 0
      })
    });

    if (!response.ok) {
      throw new Error(`Groq contest classification request failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return parseClassification(data.choices?.[0]?.message?.content);
  } catch (err) {
    logger.warn({ err }, "Contest classification failed, excluding the notice");
    return EXCLUDED;
  } finally {
    clearTimeout(timeout);
  }
}

export function parseClassification(content: string | undefined): ContestClassification {
  if (!content) {
    return EXCLUDED;
  }

  try {
    const parsed = JSON.parse(content) as { decision?: unknown; reason?: unknown };
    if (parsed.decision === "include") {
      return {
        include: true,
        reason: typeof parsed.reason === "string" && parsed.reason.length > 0 ? parsed.reason : "confirmed"
      };
    }

    return {
      include: false,
      reason: typeof parsed.reason === "string" && parsed.reason.length > 0 ? parsed.reason : "excluded"
    };
  } catch {
    logger.warn({ content }, "Could not parse the contest classification, excluding the notice");
    return EXCLUDED;
  }
}
