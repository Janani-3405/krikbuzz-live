// Pure cricket scorecard & statistics engine.
// Guarantees legal-ball-only over counting, exact run rates, and grounded stats.

export const TEAMS = {
  India: {
    name: 'India',
    short: 'IND',
    batters: [
      'Rohit Sharma',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Hardik Pandya',
      'Rishabh Pant',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Mohammed Siraj',
      'Arshdeep Singh',
      'Kuldeep Yadav',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Kuldeep Yadav',
      'Axar Patel',
      'Mohammed Siraj',
    ],
  },
  Australia: {
    name: 'Australia',
    short: 'AUS',
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Josh Inglis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Pat Cummins',
      'Josh Hazlewood',
      'Adam Zampa',
      'Glenn Maxwell',
      'Marcus Stoinis',
    ],
  },
};

export function formatOvers(legalBalls) {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrent = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrent}`;
}

export function calcRunRate(runs, legalBalls) {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function formatBallLabel(overNum, ballInOver, isLegal, extraType) {
  // overNum is 1-indexed (Over 1 -> 0.1..0.6)
  const overPrefix = Math.max(0, overNum - 1);
  if (!isLegal) {
    const suffix = extraType === 'WD' ? 'wd' : extraType === 'NB' ? 'nb' : 'ex';
    return `${overPrefix}.${ballInOver}${suffix}`;
  }
  return `${overPrefix}.${ballInOver}`;
}

export function formatBallChip(ball) {
  if (ball.is_wicket) return 'W';
  if (ball.extra_type === 'WD') return ball.extras > 1 ? `${ball.extras}wd` : 'wd';
  if (ball.extra_type === 'NB') return ball.total_runs > 1 ? `${ball.total_runs}nb` : 'nb';
  if (ball.extra_type === 'LB') return `${ball.extras}lb`;
  if (ball.extra_type === 'B') return `${ball.extras}b`;
  if (ball.runs_off_bat === 4) return '4';
  if (ball.runs_off_bat === 6) return '6';
  return String(ball.total_runs);
}

export function serializeBall(row) {
  if (!row) return null;
  const isLegal = Boolean(row.is_legal);
  const isWicket = Boolean(row.is_wicket);
  return {
    id: row.id,
    matchId: row.match_id,
    seq: row.seq,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    overLabel: formatBallLabel(row.over_num, row.ball_in_over, isLegal, row.extra_type),
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    batsman: row.batsman,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type || null,
    totalRuns: row.total_runs,
    isLegal,
    isWicket,
    dismissalType: row.dismissal_type || null,
    dismissedPlayer: row.dismissed_player || null,
    commentary: row.commentary || null,
    chip: formatBallChip(row),
    createdAt: row.created_at,
  };
}

export function computeInningsStats(balls, teamName = '', oversPerInnings = 5) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;

  const battersMap = new Map();
  const bowlersMap = new Map();
  const overRunsMap = new Map();
  const fallOfWickets = [];

  const ensureBatter = (name) => {
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out',
      });
    }
    return battersMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
      });
    }
    return bowlersMap.get(name);
  };

  for (const ball of balls) {
    const isLegal = Boolean(ball.is_legal);
    const isWicket = Boolean(ball.is_wicket);

    runs += ball.total_runs;
    extras += ball.extras;
    if (isLegal) legalBalls += 1;
    if (ball.runs_off_bat === 4) fours += 1;
    if (ball.runs_off_bat === 6) sixes += 1;

    const overKey = ball.over_num;
    overRunsMap.set(overKey, (overRunsMap.get(overKey) || 0) + ball.total_runs);

    const bat = ensureBatter(ball.batsman);
    ensureBatter(ball.non_striker);
    bat.runs += ball.runs_off_bat;
    // Wides do NOT count as a ball faced by the batter; legal balls and no-balls do
    if (ball.extra_type !== 'WD') {
      bat.balls += 1;
    }
    if (ball.runs_off_bat === 4) bat.fours += 1;
    if (ball.runs_off_bat === 6) bat.sixes += 1;
    bat.strikeRate = bat.balls > 0 ? Number(((bat.runs * 100) / bat.balls).toFixed(1)) : 0;

    const bowl = ensureBowler(ball.bowler);
    // Byes and leg-byes are NOT charged to the bowler
    if (ball.extra_type !== 'B' && ball.extra_type !== 'LB') {
      bowl.runs += ball.total_runs;
    }
    if (isLegal) bowl.legalBalls += 1;
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = calcRunRate(bowl.runs, bowl.legalBalls);

    if (isWicket) {
      wickets += 1;
      const outName = ball.dismissed_player || ball.batsman;
      const outBatter = ensureBatter(outName);
      outBatter.out = true;
      outBatter.dismissal = `${ball.dismissal_type || 'out'} b ${ball.bowler}`;
      if (ball.dismissal_type !== 'run out') {
        bowl.wickets += 1;
      }
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        player: outName,
      });
    }
  }

  const battingTeam = teamName || balls[0]?.batting_team || '';
  const bowlingTeam = balls[0]?.bowling_team || '';
  const lastBall = balls[balls.length - 1] || null;
  const completedOvers = Math.floor(legalBalls / 6);
  const currentOverNum = completedOvers + 1;
  const maxLegalBalls = oversPerInnings * 6;
  const isComplete = legalBalls >= maxLegalBalls || wickets >= 10;

  return {
    team: battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    completedOvers,
    currentOver: Math.min(currentOverNum, oversPerInnings),
    isComplete,
    currentOverBalls: lastBall
      ? balls
          .filter((b) => b.over_num === lastBall.over_num)
          .map((b) => ({
            seq: b.seq,
            chip: formatBallChip(b),
            isWicket: Boolean(b.is_wicket),
            runsOffBat: b.runs_off_bat,
            totalRuns: b.total_runs,
          }))
      : [],
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values()),
    overBreakdown: Array.from(overRunsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([over, overRuns]) => ({ over, runs: overRuns })),
    fallOfWickets,
  };
}

export function buildMatchScorecard(match, cycleBalls) {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1 = computeInningsStats(inn1Balls, match.team_a, match.overs_per_innings);
  const inn2 = computeInningsStats(inn2Balls, match.team_b, match.overs_per_innings);

  const activeInningsNum = match.current_innings === 2 ? 2 : 1;
  const active = activeInningsNum === 2 ? inn2 : inn1;
  const target = inn1.runs > 0 && (match.target || inn1.isComplete) ? inn1.runs + 1 : match.target || null;

  const ballsRemaining = Math.max(0, match.overs_per_innings * 6 - inn2.legalBalls);
  const runsNeeded = target ? Math.max(0, target - inn2.runs) : null;
  const requiredRunRate =
    activeInningsNum === 2 && target && runsNeeded > 0 && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  const lastBall = cycleBalls[cycleBalls.length - 1] || null;
  const allBatters = [...inn1.batters, ...inn2.batters];
  const allBowlers = [...inn1.bowlers, ...inn2.bowlers];

  const topScorer = allBatters
    .slice()
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;

  const topBowler = allBowlers
    .slice()
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0] || null;

  // Next open prediction over: any over that has NOT yet had a ball bowled
  const nextOverNum = active.isComplete ? null : active.completedOvers + 1;
  const overInProgress = active.legalBalls % 6 > 0 || (lastBall && lastBall.innings === activeInningsNum && lastBall.over_num === nextOverNum);
  const predictableOver = overInProgress ? nextOverNum + 1 : nextOverNum;

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    status: match.status,
    cycle: match.current_cycle,
    oversPerInnings: match.overs_per_innings,
    currentInnings: activeInningsNum,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    tossText: match.toss_text,
    resultText: match.result_text,
    // Convenience top-level live metrics for current innings
    runs: active.runs,
    wickets: active.wickets,
    overs: active.overs,
    legalBalls: active.legalBalls,
    runRate: active.runRate,
    battingTeam: active.team,
    bowlingTeam: active.bowlingTeam || (activeInningsNum === 1 ? match.team_b : match.team_a),
    lastSeq: lastBall ? lastBall.seq : 0,
    currentStriker: lastBall ? lastBall.batsman : null,
    currentNonStriker: lastBall ? lastBall.non_striker : null,
    currentBowler: lastBall ? lastBall.bowler : null,
    predictableOver: predictableOver && predictableOver <= match.overs_per_innings ? predictableOver : null,
    innings: {
      1: inn1,
      2: inn2,
    },
    topScorer,
    topBowler,
  };
}

export function buildInningsHighlights(inningsStats, inningsNum) {
  const highlights = [];
  const topBat = inningsStats.batters
    .slice()
    .sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)[0];
  const topBowl = inningsStats.bowlers
    .slice()
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
  const bestOver = inningsStats.overBreakdown
    .slice()
    .sort((a, b) => b.runs - a.runs)[0];

  highlights.push(
    `${inningsStats.team} posted ${inningsStats.runs}/${inningsStats.wickets} in ${inningsStats.overs} overs (RR ${inningsStats.runRate}, ${inningsStats.fours} fours, ${inningsStats.sixes} sixes).`
  );
  if (topBat) {
    highlights.push(
      `Top batter: ${topBat.name} scored ${topBat.runs} off ${topBat.balls} balls (SR ${topBat.strikeRate}).`
    );
  }
  if (topBowl && topBowl.wickets > 0) {
    highlights.push(
      `Best bowler: ${topBowl.name} took ${topBowl.wickets} wicket${topBowl.wickets > 1 ? 's' : ''} for ${topBowl.runs} runs (${topBowl.overs} ov, Econ ${topBowl.economy}).`
    );
  } else if (bestOver) {
    highlights.push(
      `Biggest over: Over ${bestOver.over} produced ${bestOver.runs} runs.`
    );
  } else {
    highlights.push(`Total extras conceded: ${inningsStats.extras}.`);
  }

  const summary = `Innings ${inningsNum} complete: ${inningsStats.team} finished on ${inningsStats.runs}/${inningsStats.wickets} (${inningsStats.overs} ov).`;
  return { summary, highlights: highlights.slice(0, 3) };
}
