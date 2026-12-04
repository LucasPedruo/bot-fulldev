// Shared visual language for broadcast-style WhatsApp messages (job postings, concurso notices,
// etc.) so every announcement reads the same way: a bold headline, short labeled facts, one divider
// before the call to action, never more than a couple of emoji.
export const SECTION_DIVIDER = "┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈";

export function bold(text: string): string {
  return `*${text}*`;
}

export function italic(text: string): string {
  return `_${text}_`;
}
