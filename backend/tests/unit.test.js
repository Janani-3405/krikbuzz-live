import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOvers, calcRunRate, computeInningsStats } from '../src/cricket.js';
import { getBucketForRuns, scorePrediction } from '../src/predictions.js';
import { createRateLimiter } from '../src/rateLimiter.js';
import { moderateMessage } from '../src/moderation.js';
import { askMatchAI } from '../src/ai.js';

describe('Cricket scorecard engine', () => {
  it('formats overs using legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(7), '1.1');
    assert.equal(formatOvers(30), '5.0');
  });

  it('calculates run rate correctly', () => {
    assert.equal(calcRunRate(0, 0), 0);
    assert.equal(calcRunRate(12, 6), 12);
    assert.equal(calcRunRate(10, 4), 15);
  });

  it('ignores wides/no-balls in legal ball count while counting runs', () => {
    const balls = [
      { seq: 1, over_num: 1, batting_team: 'India', bowling_team: 'Australia', batsman: 'Rohit Sharma', non_striker: 'Virat Kohli', bowler: 'Mitchell Starc', runs_off_bat: 4, extras: 0, extra_type: null, total_runs: 4, is_legal: 1, is_wicket: 0 },
      { seq: 2, over_num: 1, batting_team: 'India', bowling_team: 'Australia', batsman: 'Rohit Sharma', non_striker: 'Virat Kohli', bowler: 'Mitchell Starc', runs_off_bat: 0, extras: 1, extra_type: 'WD', total_runs: 1, is_legal: 0, is_wicket: 0 },
      { seq: 3, over_num: 1, batting_team: 'India', bowling_team: 'Australia', batsman: 'Rohit Sharma', non_striker: 'Virat Kohli', bowler: 'Mitchell Starc', runs_off_bat: 6, extras: 1, extra_type: 'NB', total_runs: 7, is_legal: 0, is_wicket: 0 },
      { seq: 4, over_num: 1, batting_team: 'India', bowling_team: 'Australia', batsman: 'Rohit Sharma', non_striker: 'Virat Kohli', bowler: 'Mitchell Starc', runs_off_bat: 0, extras: 0, extra_type: null, total_runs: 0, is_legal: 1, is_wicket: 1, dismissal_type: 'bowled', dismissed_player: 'Rohit Sharma' },
    ];

    const stats = computeInningsStats(balls, 'India', 5);
    assert.equal(stats.runs, 12);
    assert.equal(stats.wickets, 1);
    assert.equal(stats.legalBalls, 2);
    assert.equal(stats.overs, '0.2');
    assert.equal(stats.extras, 2);
    assert.equal(stats.runRate, 36);
    assert.equal(stats.batters[0].runs, 10);
    // Wide does not count as ball faced (legal 2 + 1 NB = 3 balls faced)
    assert.equal(stats.batters[0].balls, 3);
    assert.equal(stats.bowlers[0].wickets, 1);
  });
});

describe('Prediction scoring', () => {
  it('maps runs to correct buckets', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');
    assert.equal(getBucketForRuns(24), '11+');
  });

  it('awards 10 for exact, 3 for adjacent, 0 for opposite', () => {
    assert.equal(scorePrediction('0-5', 4).points, 10);
    assert.equal(scorePrediction('0-5', 8).points, 3);
    assert.equal(scorePrediction('0-5', 14).points, 0);
    assert.equal(scorePrediction('6-10', 9).points, 10);
    assert.equal(scorePrediction('6-10', 3).points, 3);
    assert.equal(scorePrediction('6-10', 12).points, 3);
    assert.equal(scorePrediction('11+', 15).points, 10);
    assert.equal(scorePrediction('11+', 7).points, 3);
    assert.equal(scorePrediction('11+', 2).points, 0);
  });
});

describe('Chat rate limiter & moderation', () => {
  it('allows 5 messages per 10s window and blocks the 6th', () => {
    const limiter = createRateLimiter({ maxRequests: 5, windowMs: 10_000 });
    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.check('user:1').allowed, true);
    }
    const sixth = limiter.check('user:1');
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterSec >= 1);
    // Different user is unaffected
    assert.equal(limiter.check('user:2').allowed, true);
  });

  it('blocks abusive chat messages with status 422 and allows cricket banter', async () => {
    const bad = await moderateMessage('you are such an idiot loser');
    assert.equal(bad.allowed, false);
    assert.equal(bad.status, 422);

    const good = await moderateMessage('What a massive six by Kohli!');
    assert.equal(good.allowed, true);
  });
});

describe('Grounded AI Q&A', () => {
  it('refuses unanswerable questions instead of inventing stats', async () => {
    const fakeScorecard = {
      title: 'IND vs AUS',
      currentInnings: 1,
      battingTeam: 'India',
      runs: 14,
      wickets: 0,
      overs: '1.0',
      runRate: 14,
      innings: {
        1: { team: 'India', runs: 14, wickets: 0, overs: '1.0', fours: 2, sixes: 1, extras: 0, batters: [{ name: 'Rohit Sharma', runs: 14, balls: 6, fours: 2, sixes: 1, strikeRate: 233.3, dismissal: 'not out' }], bowlers: [{ name: 'Mitchell Starc', overs: '1.0', runs: 14, wickets: 0, economy: 14 }] },
        2: { team: 'Australia', runs: 0, wickets: 0, overs: '0.0', fours: 0, sixes: 0, extras: 0, batters: [], bowlers: [] },
      },
    };
    const res = await askMatchAI('What is the weather tomorrow in Mumbai?', fakeScorecard, [{ seq: 1 }]);
    assert.match(res.answer, /not available|isn't available/i);

    const top = await askMatchAI('Who is the top scorer?', fakeScorecard, [{ seq: 1 }]);
    assert.match(top.answer, /Rohit Sharma/);
    assert.match(top.answer, /14/);
  });
});
