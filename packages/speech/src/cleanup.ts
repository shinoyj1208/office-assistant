// Text cleanup after transcription (Section 4.2): fillers, spacing, capitalisation, punctuation,
// and the optional custom vocabulary.

const FILLERS = /\b(?:um+|uh+|erm+|er|ah+|hmm+|mm+|uh-huh)\b[,.]?\s*/gi;
const NON_SPEECH = /\[(?:BLANK_AUDIO|MUSIC|NOISE|INAUDIBLE|SILENCE|Music|Applause|Laughter)[^\]]*\]|\((?:music|noise|silence|inaudible|laughs?|applause)[^)]*\)/gi;

export interface Replacement {
  from: string;
  to: string;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function cleanTranscript(raw: string, replacements: Replacement[] = []): string {
  let t = raw.replace(NON_SPEECH, ' ').replace(FILLERS, '');
  t = t.replace(/\s+/g, ' ').trim();
  // Repeated words from hesitation: "the the" -> "the"
  t = t.replace(/\b(\w+)(\s+\1\b)+/gi, '$1');
  for (const r of replacements) {
    if (!r.from.trim()) continue;
    t = t.replace(new RegExp(`\\b${escapeRe(r.from.trim())}\\b`, 'gi'), r.to);
  }
  t = t.replace(/\s+([,.!?;:])/g, '$1').replace(/([,.!?;:])(?=[A-Za-z])/g, '$1 ').replace(/^[,.;:\s]+/, '');
  if (!t) return '';
  t = t[0].toUpperCase() + t.slice(1);
  // Capitalise after sentence ends.
  t = t.replace(/([.!?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase());
  t = t.replace(/\bi\b/g, 'I');
  if (!/[.!?…"')\]]$/.test(t)) t += '.';
  return t;
}
