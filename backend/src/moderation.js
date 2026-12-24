import { config } from './config.js';
import { callLLM } from './ai.js';

// Fast deterministic abusive-content filter (works offline and catches obvious slurs/threats immediately)
const ABUSE_PATTERNS = [
  /\b(fuck|fucking|fucked|fucker|shit|bitch|asshole|bastard|dickhead|cunt|whore|slut)\b/i,
  /\b(idiot|moron|stupid|dumbass|loser|scumbag|retard)\b/i,
  /\b(kill\s+yourself|kys|i\s+will\s+kill|die\s+you|hate\s+you\s+all|go\s+to\s+hell)\b/i,
  /\b(chutiya|madarchod|bhenchod|bsdk|harami|kutta|mc|bc|gandu)\b/i,
  /\b(nigger|faggot|terrorist)\b/i,
];

function checkLocalBlocklist(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/[@$1!0]/g, (ch) => ({ '@': 'a', $: 's', '1': 'i', '!': 'i', '0': 'o' }[ch] || ch));

  for (const regex of ABUSE_PATTERNS) {
    if (regex.test(text) || regex.test(normalized)) {
      return { blocked: true, reason: 'Abusive or offensive language detected.' };
    }
  }
  return { blocked: false, reason: null };
}

export async function moderateMessage(text) {
  const clean = String(text || '').trim();
  if (!clean) {
    return { allowed: false, reason: 'Empty message.', status: 400 };
  }

  // Layer 1: instant local check
  const local = checkLocalBlocklist(clean);
  if (local.blocked) {
    return { allowed: false, reason: local.reason, provider: 'local-filter', status: 422 };
  }

  // Layer 2: optional LLM moderation when GEMINI_API_KEY or GROQ_API_KEY is configured
  if (config.geminiApiKey || config.groqApiKey) {
    try {
      const response = await callLLM({
        system:
          'You are a strict live cricket fan-chat moderator. Reply ONLY with valid JSON: {"safe": true} or {"safe": false, "reason": "short reason"}. Block profanity, insults, harassment, hate speech, threats, or spam scams. Allow normal cricket banter like "What a six!", "Come on India!", "Bowler got smashed".',
        user: `Moderate this fan chat message:\n"${clean}"`,
        temperature: 0,
        maxTokens: 60,
        timeoutMs: 3500,
      });

      if (response) {
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed && parsed.safe === false) {
            return {
              allowed: false,
              reason: parsed.reason || 'Message flagged as inappropriate by AI moderator.',
              provider: config.groqApiKey ? 'groq' : 'gemini',
              status: 422,
            };
          }
        }
      }
    } catch {
      // Fail open on LLM timeout ONLY after local blocklist already passed
    }
  }

  return { allowed: true, reason: null, provider: config.groqApiKey ? 'groq' : config.geminiApiKey ? 'gemini' : 'local-filter' };
}
