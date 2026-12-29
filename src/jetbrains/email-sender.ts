import { env } from "../config/env.js";

export type SendCode = (to: string, code: string) => Promise<void>;

// Only the code goes in the message: nothing typed by the visitor, so the form cannot be used to
// deliver someone else's text.
export const sendCodeWithResend: SendCode = async (to, code) => {
  if (!env.RESEND_API_KEY || !env.JETBRAINS_EMAIL_FROM) {
    throw new Error("E-mail sending is not configured");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.JETBRAINS_EMAIL_FROM,
      to: [to],
      subject: `${code} é o seu código FullDev`,
      text: `Seu código para resgatar a licença JetBrains: ${code}\n\nVale por 10 minutos. Se você não pediu, ignore este e-mail.`
    }),
    signal: AbortSignal.timeout(10_000)
  });

  if (!response.ok) {
    throw new Error(`E-mail provider answered HTTP ${response.status}`);
  }
};
