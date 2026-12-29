import { env } from "../config/env.js";

export type SendCode = (to: string, code: string) => Promise<void>;

export type SendLicense = (to: string, license: string) => Promise<void>;

async function sendWithResend(to: string, subject: string, text: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.JETBRAINS_EMAIL_FROM) {
    throw new Error("E-mail sending is not configured");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.JETBRAINS_EMAIL_FROM, to: [to], subject, text }),
    signal: AbortSignal.timeout(10_000)
  });

  if (!response.ok) {
    throw new Error(`E-mail provider answered HTTP ${response.status}`);
  }
}

// Only codes go in the messages: nothing typed by the visitor, so the form cannot be used to
// deliver someone else's text.
export const sendCodeWithResend: SendCode = (to, code) =>
  sendWithResend(
    to,
    `${code} é o seu código FullDev`,
    `Seu código para resgatar a licença JetBrains: ${code}\n\nVale por 10 minutos. Se você não pediu, ignore este e-mail.`
  );

export const sendLicenseWithResend: SendLicense = (to, license) =>
  sendWithResend(
    to,
    "Sua licença JetBrains",
    `Guarde este e-mail: o código da sua licença JetBrains é\n\n${license}\n\nAtive em https://www.jetbrains.com/store/redeem/ antes de 25/12/2027.`
  );
