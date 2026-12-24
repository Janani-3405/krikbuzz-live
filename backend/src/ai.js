import { config } from './config.js';
import { buildInningsHighlights } from './cricket.js';

export function getActiveAIProvider() {
  if (config.groqApiKey) return `groq (${config.groqModel})`;
  if (config.geminiApiKey) return `gemini (${config.geminiModel})`;
  return 'grounded-local-engine (add GEMINI_API_KEY or GROQ_API_KEY in .env for LLM)';
}

export async function callLLM({ system, user, temperature = 0.1, maxTokens = 160, timeoutMs = 6000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.groqApiKey) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.groqApiKey}`,
        },
        body: JSON.stringify({
          model: config.groqModel,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.choices?.[0]?.message?.content?.trim() || null;
    }

    if (config.geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.geminiModel
      )}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
          },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Grounded 1-line commentary built STRICTLY from the ball payload (never invents facts)
function fallbackCommentary(ball) {
  const { bowler, batsman, runsOffBat, extraType, extras, totalRuns, isWicket, dismissalType, overLabel } = ball;
  if (isWicket) {
    const how = dismissalType || 'out';
    return `${overLabel} — WICKET! ${bowler} removes ${batsman} (${how})!`;
  }
  if (extraType === 'WD') {
    return `${overLabel} — Wide from ${bowler}, ${extras} extra run${extras > 1 ? 's' : ''} added.`;
  }
  if (extraType === 'NB') {
    return `${overLabel} — No ball by ${bowler}! ${totalRuns} run${totalRuns !== 1 ? 's' : ''} off the delivery.`;
  }
  if (extraType === 'LB' || extraType === 'B') {
    const label = extraType === 'LB' ? 'leg bye' : 'bye';
    return `${overLabel} — ${extras} ${label}${extras > 1 ? 's' : ''} taken off ${bowler}.`;
  }
  if (runsOffBat === 6) {
    return `${overLabel} — SIX! ${batsman} sends ${bowler} flying over the rope!`;
  }
  if (runsOffBat === 4) {
    return `${overLabel} — FOUR! ${batsman} finds the boundary off ${bowler}!`;
  }
  if (runsOffBat === 0) {
    return `${overLabel} — Dot ball. ${bowler} keeps ${batsman} quiet.`;
  }
  return `${overLabel} — ${batsman} takes ${runsOffBat} run${runsOffBat > 1 ? 's' : ''} off ${bowler}.`;
}

export async function generateBallCommentary(ball) {
  if (config.geminiApiKey || config.groqApiKey) {
    const facts = JSON.stringify({
      over: ball.overLabel,
      bowler: ball.bowler,
      batsman: ball.batsman,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      dismissalType: ball.dismissalType,
    });

    const text = await callLLM({
      system:
        'You are a crisp cricket commentator. Write EXACTLY ONE lively commentary sentence using ONLY the provided ball JSON facts. Never invent venue details, career records, match score, or shot descriptions beyond what is implied by the run count/wicket/extraType.',
      user: `Ball JSON: ${facts}`,
      temperature: 0.3,
      maxTokens: 55,
      timeoutMs: 4500,
    });

    if (text) {
      return text.replace(/^["']|["']$/g, '').split('\n')[0].trim();
    }
  }
  return fallbackCommentary(ball);
}

export async function generateInningsSummary(inningsStats, inningsNum) {
  const local = buildInningsHighlights(inningsStats, inningsNum);

  if (config.geminiApiKey || config.groqApiKey) {
    const facts = JSON.stringify({
      innings: inningsNum,
      team: inningsStats.team,
      runs: inningsStats.runs,
      wickets: inningsStats.wickets,
      overs: inningsStats.overs,
      runRate: inningsStats.runRate,
      fours: inningsStats.fours,
      sixes: inningsStats.sixes,
      extras: inningsStats.extras,
      batters: inningsStats.batters,
      bowlers: inningsStats.bowlers,
      oversBreakdown: inningsStats.overBreakdown,
    });

    const text = await callLLM({
      system:
        'Return ONLY valid JSON: {"summary":"one sentence","highlights":["point 1","point 2","point 3"]}. Use ONLY the numbers present in the input JSON. Never invent stats.',
      user: `Innings data: ${facts}`,
      temperature: 0,
      maxTokens: 200,
      timeoutMs: 5000,
    });

    if (text) {
      try {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (parsed.summary && Array.isArray(parsed.highlights) && parsed.highlights.length > 0) {
            return {
              summary: String(parsed.summary),
              highlights: parsed.highlights.slice(0, 3).map(String),
            };
          }
        }
      } catch {
        // Fallback below
      }
    }
  }

  return local;
}

// Strict refusal + deterministic grounded Q&A engine (also serves as fallback when no LLM key is set)
const REFUSAL_MESSAGE =
  "I can only answer questions supported by the current match data, and that information isn't available here.";

function answerFromFactsLocally(question, scorecard, recentBalls) {
  const q = String(question || '').toLowerCase().trim();

  // Explicit out-of-scope checks
  const outOfScope =
    /\b(weather|temperature|rain|salary|age|wife|married|net\s*worth|born|height|career|ipl|world\s*cup\s*2011|who\s+will\s+win|predict\s+winner|stock|bitcoin|movie|president|prime\s+minister|tomorrow|next\s+match|ticket\s+price)\b/i;
  if (outOfScope.test(q)) {
    return REFUSAL_MESSAGE;
  }

  const allBatters = [
    ...scorecard.innings[1].batters.map((b) => ({ ...b, team: scorecard.innings[1].team })),
    ...scorecard.innings[2].batters.map((b) => ({ ...b, team: scorecard.innings[2].team })),
  ];
  const allBowlers = [
    ...scorecard.innings[1].bowlers.map((b) => ({ ...b, team: scorecard.innings[1].team })),
    ...scorecard.innings[2].bowlers.map((b) => ({ ...b, team: scorecard.innings[2].team })),
  ];

  if (recentBalls.length === 0) {
    return 'No balls have been bowled yet in the current match cycle, so there are no live stats available yet.';
  }

  // Player-specific lookup
  for (const b of allBatters) {
    const first = b.name.toLowerCase().split(' ')[0];
    const last = b.name.toLowerCase().split(' ').slice(-1)[0];
    if (q.includes(b.name.toLowerCase()) || (last.length > 3 && q.includes(last)) || (first.length > 4 && q.includes(first))) {
      const bowl = allBowlers.find((bw) => bw.name === b.name);
      if (q.includes('wicket') || q.includes('bowl') || q.includes('econ')) {
        if (bowl) {
          return `${bowl.name} (${bowl.team}) has bowled ${bowl.overs} overs, taken ${bowl.wickets} wicket${bowl.wickets !== 1 ? 's' : ''}, and conceded ${bowl.runs} runs (economy ${bowl.economy}).`;
        }
        return `${b.name} has not bowled in this match yet.`;
      }
      return `${b.name} (${b.team}) has scored ${b.runs} run${b.runs !== 1 ? 's' : ''} off ${b.balls} ball${b.balls !== 1 ? 's' : ''} (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}, ${b.dismissal}).`;
    }
  }

  for (const bw of allBowlers) {
    const last = bw.name.toLowerCase().split(' ').slice(-1)[0];
    if (q.includes(bw.name.toLowerCase()) || (last.length > 3 && q.includes(last))) {
      return `${bw.name} (${bw.team}) has bowled ${bw.overs} overs, taken ${bw.wickets} wicket${bw.wickets !== 1 ? 's' : ''}, and conceded ${bw.runs} runs (economy ${bw.economy}).`;
    }
  }

  // Top scorer / highest runs / leading batter
  if (/(top\s*scorer|highest\s*score|most\s*runs|leading\s*run|best\s*bat)/.test(q)) {
    const top = allBatters.slice().sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    if (!top) return REFUSAL_MESSAGE;
    return `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`;
  }

  // Top bowler / most wickets
  if (/(most\s*wickets|top\s*bowler|best\s*bowler|leading\s*wicket|wicket\s*taker)/.test(q)) {
    const top = allBowlers.slice().sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
    if (!top || top.wickets === 0) {
      return 'No wickets have fallen yet in the current match cycle.';
    }
    return `${top.name} (${top.team}) is the top wicket-taker with ${top.wickets} wicket${top.wickets !== 1 ? 's' : ''} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy}).`;
  }

  // Sixes / fours
  if (/(six|6s|four|4s|boundar)/.test(q)) {
    const totalFours = scorecard.innings[1].fours + scorecard.innings[2].fours;
    const totalSixes = scorecard.innings[1].sixes + scorecard.innings[2].sixes;
    return `In this match so far: ${totalFours} fours and ${totalSixes} sixes have been hit (${scorecard.innings[1].team}: ${scorecard.innings[1].fours}x4, ${scorecard.innings[1].sixes}x6; ${scorecard.innings[2].team}: ${scorecard.innings[2].fours}x4, ${scorecard.innings[2].sixes}x6).`;
  }

  // Run rate / required rate / target
  if (/(run\s*rate|crr|rrr|required|target|need)/.test(q)) {
    if (scorecard.currentInnings === 2 && scorecard.target) {
      return `${scorecard.battingTeam} is at ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs} ov, CRR ${scorecard.runRate}). Target is ${scorecard.target}; they need ${scorecard.runsNeeded} runs in ${scorecard.ballsRemaining} balls${scorecard.requiredRunRate ? ` (RRR ${scorecard.requiredRunRate})` : ''}.`;
    }
    return `${scorecard.battingTeam}'s current run rate is ${scorecard.runRate} at ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs.`;
  }

  // Wickets count
  if (/wicket/.test(q)) {
    const activeInn = scorecard.innings[scorecard.currentInnings];
    return `${activeInn.team} has lost ${activeInn.wickets} wicket${activeInn.wickets !== 1 ? 's' : ''} in ${activeInn.overs} overs (score: ${activeInn.runs}/${activeInn.wickets}).`;
  }

  // Score / overs / extras / match status / last ball
  if (/(score|overs?|extras?|status|last\s*ball|recent|summary|winning|ahead)/.test(q)) {
    const last = recentBalls[recentBalls.length - 1];
    const base = `${scorecard.battingTeam} is ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs (RR ${scorecard.runRate}).`;
    const targetBit = scorecard.target ? ` Target: ${scorecard.target} (${scorecard.runsNeeded} needed off ${scorecard.ballsRemaining} balls).` : '';
    const lastBit = last ? ` Last ball (${last.overLabel}): ${last.bowler} to ${last.batsman}, ${last.totalRuns} run${last.totalRuns !== 1 ? 's' : ''}${last.isWicket ? ' (WICKET)' : ''}.` : '';
    return base + targetBit + lastBit;
  }

  // Extras
  if (/extra|wide|no\s*ball/.test(q)) {
    const active = scorecard.innings[scorecard.currentInnings];
    return `${active.team} has received ${active.extras} extras in this innings so far.`;
  }

  // Unknown question -> safely refuse instead of hallucinating
  return REFUSAL_MESSAGE;
}

export async function askMatchAI(question, scorecard, recentBalls) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    return { answer: 'Please ask a question about the current match.', grounded: true };
  }

  if (config.geminiApiKey || config.groqApiKey) {
    const groundedContext = {
      matchTitle: scorecard.title,
      venue: scorecard.venue,
      status: scorecard.status,
      currentInnings: scorecard.currentInnings,
      battingTeam: scorecard.battingTeam,
      bowlingTeam: scorecard.bowlingTeam,
      score: `${scorecard.runs}/${scorecard.wickets}`,
      overs: scorecard.overs,
      runRate: scorecard.runRate,
      target: scorecard.target,
      runsNeeded: scorecard.runsNeeded,
      ballsRemaining: scorecard.ballsRemaining,
      requiredRunRate: scorecard.requiredRunRate,
      topScorer: scorecard.topScorer,
      topBowler: scorecard.topBowler,
      innings1: {
        team: scorecard.innings[1].team,
        runs: scorecard.innings[1].runs,
        wickets: scorecard.innings[1].wickets,
        overs: scorecard.innings[1].overs,
        runRate: scorecard.innings[1].runRate,
        fours: scorecard.innings[1].fours,
        sixes: scorecard.innings[1].sixes,
        extras: scorecard.innings[1].extras,
        batters: scorecard.innings[1].batters,
        bowlers: scorecard.innings[1].bowlers,
      },
      innings2: {
        team: scorecard.innings[2].team,
        runs: scorecard.innings[2].runs,
        wickets: scorecard.innings[2].wickets,
        overs: scorecard.innings[2].overs,
        runRate: scorecard.innings[2].runRate,
        fours: scorecard.innings[2].fours,
        sixes: scorecard.innings[2].sixes,
        extras: scorecard.innings[2].extras,
        batters: scorecard.innings[2].batters,
        bowlers: scorecard.innings[2].bowlers,
      },
      last5Balls: recentBalls.slice(-5).map((b) => ({
        seq: b.seq,
        over: b.overLabel,
        batsman: b.batsman,
        bowler: b.bowler,
        totalRuns: b.totalRuns,
        isWicket: b.isWicket,
        extraType: b.extraType,
      })),
    };

    const answer = await callLLM({
      system: `You are Krikbuzz Live's grounded match analyst.
STRICT RULES:
1. Answer ONLY using the exact JSON match data provided below.
2. NEVER invent, estimate, or guess any number, player bio, weather, career stat, future winner, or outside fact.
3. If the answer cannot be directly found in the provided JSON data, reply EXACTLY with: "${REFUSAL_MESSAGE}"
4. Keep answers concise (1-2 sentences).`,
      user: `MATCH DATA:\n${JSON.stringify(groundedContext)}\n\nQUESTION: ${cleanQuestion}`,
      temperature: 0,
      maxTokens: 140,
      timeoutMs: 6000,
    });

    if (answer) {
      return { answer, grounded: true, provider: config.groqApiKey ? 'groq' : 'gemini' };
    }
  }

  return {
    answer: answerFromFactsLocally(cleanQuestion, scorecard, recentBalls),
    grounded: true,
    provider: 'grounded-local-engine',
  };
}
