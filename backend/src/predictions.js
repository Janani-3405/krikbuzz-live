// Predictions: bucket validation, lock enforcement, exact/adjacent scoring, leaderboard.

export const VALID_BUCKETS = ['0-5', '6-10', '11+'];

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const actIdx = VALID_BUCKETS.indexOf(actualBucket);

  if (predIdx === -1 || actIdx === -1) {
    return { actualBucket, points: 0 };
  }

  const diff = Math.abs(predIdx - actIdx);
  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function isOverLocked(db, matchId, cycle, innings, overNum) {
  const match = db
    .prepare('SELECT current_innings, status FROM matches WHERE id = ?')
    .get(matchId);
  if (!match) return { locked: true, reason: 'Match not found.' };
  if (innings < match.current_innings) {
    return { locked: true, reason: 'That innings has already ended.' };
  }

  // Locked as soon as even one ball (legal or illegal) in that over has been bowled
  const started = db
    .prepare(
      'SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? LIMIT 1'
    )
    .get(matchId, cycle, innings, overNum);

  if (started) {
    return {
      locked: true,
      reason: `Over ${overNum} (Innings ${innings}) has already started; predictions are locked.`,
    };
  }

  return { locked: false, reason: null };
}

export function scoreCompletedOver(db, matchId, cycle, innings, overNum) {
  const overTotals = db
    .prepare(
      `SELECT COALESCE(SUM(total_runs), 0) AS runs
       FROM balls
       WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ?`
    )
    .get(matchId, cycle, innings, overNum);

  const actualRuns = overTotals ? Number(overTotals.runs) : 0;

  const pending = db
    .prepare(
      `SELECT id, bucket FROM predictions
       WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND status = 'pending'`
    )
    .all(matchId, cycle, innings, overNum);

  if (pending.length === 0) {
    return { scoredCount: 0, actualRuns, actualBucket: getBucketForRuns(actualRuns) };
  }

  const updateStmt = db.prepare(
    `UPDATE predictions
     SET actual_runs = ?, actual_bucket = ?, points = ?, status = 'scored'
     WHERE id = ?`
  );

  let actualBucket = getBucketForRuns(actualRuns);
  for (const row of pending) {
    const result = scorePrediction(row.bucket, actualRuns);
    actualBucket = result.actualBucket;
    updateStmt.run(actualRuns, actualBucket, result.points, row.id);
  }

  return { scoredCount: pending.length, actualRuns, actualBucket };
}

export function getLeaderboard(db, matchId) {
  const rows = db
    .prepare(
      `SELECT
         u.id AS user_id,
         u.name AS name,
         COALESCE(SUM(p.points), 0) AS points,
         SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
         SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close_hits,
         COUNT(p.id) AS total_predictions,
         SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS scored_predictions
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ?
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact_hits DESC, close_hits DESC, u.name ASC`
    )
    .all(matchId);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points || 0),
    exactHits: Number(row.exact_hits || 0),
    closeHits: Number(row.close_hits || 0),
    totalPredictions: Number(row.total_predictions || 0),
    scoredPredictions: Number(row.scored_predictions || 0),
  }));
}

export function getUserPredictions(db, matchId, userId, cycle) {
  const rows = db
    .prepare(
      `SELECT id, cycle, innings, over_num, bucket, actual_runs, actual_bucket, points, status, created_at
       FROM predictions
       WHERE match_id = ? AND user_id = ? AND cycle = ?
       ORDER BY innings DESC, over_num DESC`
    )
    .all(matchId, userId, cycle);

  return rows.map((r) => ({
    id: r.id,
    cycle: r.cycle,
    innings: r.innings,
    over: r.over_num,
    bucket: r.bucket,
    actualRuns: r.actual_runs,
    actualBucket: r.actual_bucket,
    points: r.points,
    status: r.status,
    createdAt: r.created_at,
  }));
}
