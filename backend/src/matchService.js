import {
  TEAMS,
  buildMatchScorecard,
  computeInningsStats,
  serializeBall,
} from './cricket.js';
import { getLeaderboard, scoreCompletedOver } from './predictions.js';
import { generateBallCommentary, generateInningsSummary } from './ai.js';

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

const DISMISSALS = ['caught', 'bowled', 'lbw', 'caught behind'];

function pickDeliveryOutcome(override = null) {
  if (override) {
    const isWicket = Boolean(override.isWicket);
    const extraType = override.extraType || null;
    const isLegal = extraType !== 'WD' && extraType !== 'NB';
    const runsOffBat = Number(override.runs ?? override.runsOffBat ?? 0);
    const extras = Number(
      override.extras ?? (extraType === 'WD' || extraType === 'NB' ? 1 : 0)
    );
    return {
      runsOffBat,
      extras,
      extraType,
      totalRuns: runsOffBat + extras,
      isLegal,
      isWicket,
      dismissalType: isWicket ? override.dismissalType || 'caught' : null,
    };
  }

  const r = Math.random();
  // Weighted realistic T20/T5 scoring probabilities
  if (r < 0.055) {
    return {
      runsOffBat: 0,
      extras: 1,
      extraType: 'WD',
      totalRuns: 1,
      isLegal: false,
      isWicket: false,
      dismissalType: null,
    };
  }
  if (r < 0.08) {
    const hit = Math.random() < 0.4 ? 1 : Math.random() < 0.7 ? 0 : 4;
    return {
      runsOffBat: hit,
      extras: 1,
      extraType: 'NB',
      totalRuns: hit + 1,
      isLegal: false,
      isWicket: false,
      dismissalType: null,
    };
  }
  if (r < 0.145) {
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
      dismissalType: pickRandom(DISMISSALS),
    };
  }
  if (r < 0.36) {
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      isLegal: true,
      isWicket: false,
      dismissalType: null,
    };
  }
  if (r < 0.63) {
    return {
      runsOffBat: 1,
      extras: 0,
      extraType: null,
      totalRuns: 1,
      isLegal: true,
      isWicket: false,
      dismissalType: null,
    };
  }
  if (r < 0.78) {
    return {
      runsOffBat: 2,
      extras: 0,
      extraType: null,
      totalRuns: 2,
      isLegal: true,
      isWicket: false,
      dismissalType: null,
    };
  }
  if (r < 0.91) {
    return {
      runsOffBat: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      isLegal: true,
      isWicket: false,
      dismissalType: null,
    };
  }
  return {
    runsOffBat: 6,
    extras: 0,
    extraType: null,
    totalRuns: 6,
    isLegal: true,
    isWicket: false,
    dismissalType: null,
  };
}

export function createMatchService({ db, getWsHub }) {
  function getMatchRow(matchId) {
    return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  }

  function getCycleBalls(matchId, cycle) {
    return db
      .prepare(
        'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC'
      )
      .all(matchId, cycle);
  }

  function getScorecard(matchId) {
    const match = getMatchRow(matchId);
    if (!match) return null;
    const cycleBalls = getCycleBalls(matchId, match.current_cycle);
    return buildMatchScorecard(match, cycleBalls);
  }

  function getBallsSince(matchId, since = 0) {
    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, since);
    return rows.map(serializeBall);
  }

  function getInningsSummaries(matchId, cycle) {
    const rows = db
      .prepare(
        'SELECT innings, summary, highlights_json, created_at FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC'
      )
      .all(matchId, cycle);

    return rows.map((r) => ({
      innings: r.innings,
      summary: r.summary,
      highlights: JSON.parse(r.highlights_json),
      createdAt: r.created_at,
    }));
  }

  function getNextLineupState(match, inningsBalls, inningsNum) {
    const battingTeamName = inningsNum === 1 ? match.team_a : match.team_b;
    const bowlingTeamName = inningsNum === 1 ? match.team_b : match.team_a;
    const batSquad = TEAMS[battingTeamName]?.batters || TEAMS.India.batters;
    const bowlSquad = TEAMS[bowlingTeamName]?.bowlers || TEAMS.Australia.bowlers;

    let striker = batSquad[0];
    let nonStriker = batSquad[1];
    let nextBatterIdx = 2;

    const legalBallsSoFar = inningsBalls.filter((b) => Boolean(b.is_legal)).length;

    if (inningsBalls.length > 0) {
      const last = inningsBalls[inningsBalls.length - 1];
      striker = last.batsman;
      nonStriker = last.non_striker;

      const dismissedSet = new Set(
        inningsBalls
          .filter((b) => Boolean(b.is_wicket))
          .map((b) => b.dismissed_player || b.batsman)
      );
      nextBatterIdx = Math.min(batSquad.length - 1, dismissedSet.size + 2);

      // If previous ball was a wicket, bring in next batter
      if (last.is_wicket) {
        const nextBat =
          batSquad.find(
            (p) => !dismissedSet.has(p) && p !== striker && p !== nonStriker
          ) || batSquad[Math.min(nextBatterIdx, batSquad.length - 1)];
        striker = nextBat;
      }

      // Rotate strike on odd runs off bat
      if (last.runs_off_bat % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }

      // Rotate strike at end of legal over (when 6th legal ball just finished)
      if (last.is_legal && last.ball_in_over === 6) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    const overIndex = Math.floor(legalBallsSoFar / 6);
    const overNum = overIndex + 1;
    const ballInOver = (legalBallsSoFar % 6) + 1;
    const bowler = bowlSquad[overIndex % bowlSquad.length];

    return {
      battingTeamName,
      bowlingTeamName,
      striker,
      nonStriker,
      bowler,
      overNum,
      ballInOver,
      legalBallsSoFar,
    };
  }

  function recordBall(matchId, override = null) {
    const match = getMatchRow(matchId);
    if (!match) {
      throw new Error(`Match not found: ${matchId}`);
    }

    let cycle = match.current_cycle;
    let innings = match.current_innings;
    let cycleBalls = getCycleBalls(matchId, cycle);

    // If previous match cycle completed, start a fresh loop cleanly while keeping `seq` strictly increasing!
    if (match.status === 'completed') {
      cycle += 1;
      innings = 1;
      db.prepare(
        `UPDATE matches
         SET current_cycle = ?, current_innings = 1, target = NULL, result_text = NULL, status = 'live'
         WHERE id = ?`
      ).run(cycle, matchId);
      cycleBalls = [];

      const wsHub = getWsHub?.();
      wsHub?.broadcast(matchId, {
        type: 'match_cycle',
        matchId,
        cycle,
        message: `New match cycle #${cycle} is starting live!`,
      });
    }

    const inningsBalls = cycleBalls.filter((b) => b.innings === innings);
    const lineup = getNextLineupState(match, inningsBalls, innings);
    const outcome = pickDeliveryOutcome(override);

    const maxSeqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
      .get(matchId);
    const nextSeq = Number(maxSeqRow?.max_seq || 0) + 1;

    const ballInOver = outcome.isLegal
      ? lineup.ballInOver
      : Math.max(0, lineup.ballInOver - 1);

    const insertResult = db
      .prepare(
        `INSERT INTO balls (
           match_id, seq, cycle, innings, over_num, ball_in_over,
           batting_team, bowling_team, batsman, non_striker, bowler,
           runs_off_bat, extras, extra_type, total_runs,
           is_legal, is_wicket, dismissal_type, dismissed_player, commentary
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        matchId,
        nextSeq,
        cycle,
        innings,
        lineup.overNum,
        ballInOver,
        lineup.battingTeamName,
        lineup.bowlingTeamName,
        lineup.striker,
        lineup.nonStriker,
        lineup.bowler,
        outcome.runsOffBat,
        outcome.extras,
        outcome.extraType,
        outcome.totalRuns,
        outcome.isLegal ? 1 : 0,
        outcome.isWicket ? 1 : 0,
        outcome.dismissalType,
        outcome.isWicket ? lineup.striker : null
      );

    const rawBall = db
      .prepare('SELECT * FROM balls WHERE id = ?')
      .get(insertResult.lastInsertRowid);
    const serialized = serializeBall(rawBall);

    // Check over completion & innings/match transitions
    const overCompleted = outcome.isLegal && ballInOver === 6;
    const newLegalCount = lineup.legalBallsSoFar + (outcome.isLegal ? 1 : 0);
    const updatedInnBalls = [...inningsBalls, rawBall];
    const innStats = computeInningsStats(
      updatedInnBalls,
      lineup.battingTeamName,
      match.overs_per_innings
    );

    const maxLegalBalls = match.overs_per_innings * 6;
    const inningsEnded =
      newLegalCount >= maxLegalBalls ||
      innStats.wickets >= 10 ||
      (innings === 2 && match.target && innStats.runs >= match.target);

    let scoredEvent = null;
    if (overCompleted || inningsEnded) {
      const scoreInfo = scoreCompletedOver(db, matchId, cycle, innings, lineup.overNum);
      if (scoreInfo.scoredCount > 0) {
        scoredEvent = {
          innings,
          over: lineup.overNum,
          actualRuns: scoreInfo.actualRuns,
          actualBucket: scoreInfo.actualBucket,
          scoredCount: scoreInfo.scoredCount,
          leaderboard: getLeaderboard(db, matchId),
        };
      }
    }

    let endedInningsSnapshot = null;
    if (inningsEnded) {
      endedInningsSnapshot = { innings, stats: innStats };

      if (innings === 1) {
        const target = innStats.runs + 1;
        db.prepare(
          'UPDATE matches SET current_innings = 2, target = ? WHERE id = ?'
        ).run(target, matchId);
      } else {
        let resultText = 'Match tied!';
        if (match.target && innStats.runs >= match.target) {
          const wktsLeft = 10 - innStats.wickets;
          resultText = `${match.team_b} won by ${wktsLeft} wicket${wktsLeft !== 1 ? 's' : ''}!`;
        } else if (match.target && innStats.runs < match.target - 1) {
          const runMargin = match.target - 1 - innStats.runs;
          resultText = `${match.team_a} won by ${runMargin} run${runMargin !== 1 ? 's' : ''}!`;
        }
        db.prepare(
          "UPDATE matches SET status = 'completed', result_text = ? WHERE id = ?"
        ).run(resultText, matchId);
      }
    }

    const scorecard = getScorecard(matchId);
    const wsHub = getWsHub?.();

    // IMMEDIATE non-blocking fan-out (<10ms!)
    wsHub?.broadcast(matchId, {
      type: 'ball',
      ...serialized,
      scorecard,
    });

    if (scoredEvent) {
      wsHub?.broadcast(matchId, {
        type: 'leaderboard',
        matchId,
        ...scoredEvent,
      });
    }

    // NON-BLOCKING async AI commentary (M6a: never delays live ball feed!)
    queueMicrotask(async () => {
      try {
        const commentary = await generateBallCommentary(serialized);
        if (!commentary) return;
        db.prepare('UPDATE balls SET commentary = ? WHERE id = ?').run(
          commentary,
          rawBall.id
        );
        wsHub?.broadcast(matchId, {
          type: 'commentary',
          matchId,
          seq: serialized.seq,
          commentary,
        });
      } catch {
        // Never crash live loop if AI commentary fails
      }
    });

    // Good-to-have G2: async AI Innings Summary with 3 highlights
    if (endedInningsSnapshot) {
      queueMicrotask(async () => {
        try {
          const { summary, highlights } = await generateInningsSummary(
            endedInningsSnapshot.stats,
            endedInningsSnapshot.innings
          );
          db.prepare(
            `INSERT OR REPLACE INTO innings_summaries (match_id, cycle, innings, summary, highlights_json)
             VALUES (?, ?, ?, ?, ?)`
          ).run(
            matchId,
            cycle,
            endedInningsSnapshot.innings,
            summary,
            JSON.stringify(highlights)
          );
          wsHub?.broadcast(matchId, {
            type: 'innings_summary',
            matchId,
            cycle,
            innings: endedInningsSnapshot.innings,
            summary,
            highlights,
          });
        } catch {
          // ignore
        }
      });
    }

    return { ball: serialized, scorecard, scoredEvent };
  }

  return {
    getMatchRow,
    getCycleBalls,
    getScorecard,
    getBallsSince,
    getInningsSummaries,
    recordBall,
  };
}
