import React, { useEffect, useState } from 'react';
import { Trophy, Lock, CheckCircle2, AlertCircle, Target } from 'lucide-react';
import { api } from '../api.js';

const BUCKETS = [
  { id: '0-5', label: '0–5 Runs', desc: 'Tight over / wicket' },
  { id: '6-10', label: '6–10 Runs', desc: 'Steady scoring' },
  { id: '11+', label: '11+ Runs', desc: 'Big hitting over' },
];

export default function PredictionsTab({
  matchId,
  scorecard,
  user,
  onRequireAuth,
  leaderboard,
  onRefreshLeaderboard,
}) {
  const [selectedInnings, setSelectedInnings] = useState(scorecard?.currentInnings || 1);
  const [selectedOver, setSelectedOver] = useState(scorecard?.predictableOver || 2);
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (scorecard?.currentInnings) {
      setSelectedInnings(scorecard.currentInnings);
    }
    if (scorecard?.predictableOver) {
      setSelectedOver(scorecard.predictableOver);
    }
  }, [scorecard?.currentInnings, scorecard?.predictableOver]);

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    api
      .getMyPredictions(matchId)
      .then((d) => setMyPredictions(d.predictions || []))
      .catch(() => {});
  }, [matchId, user, scorecard?.lastSeq, leaderboard]);

  const oversCount = scorecard?.oversPerInnings || 5;
  const predictableOver = scorecard?.predictableOver;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setFeedback(null);
    setSubmitting(true);
    try {
      await api.submitPrediction(matchId, {
        innings: Number(selectedInnings),
        over: Number(selectedOver),
        bucket: selectedBucket,
      });
      setFeedback({
        type: 'success',
        text: `Locked in ${selectedBucket} runs for Innings ${selectedInnings}, Over ${selectedOver}!`,
      });
      const mine = await api.getMyPredictions(matchId);
      setMyPredictions(mine.predictions || []);
      onRefreshLeaderboard?.();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Predict Next Over Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-turf-400" />
            <h2 className="text-sm font-bold text-white">Predict Over Runs</h2>
          </div>
          <span className="text-[10px] font-semibold text-slate-400">
            Exact +10 · Next +3
          </span>
        </div>

        <p className="mt-1 text-xs text-slate-400">
          Pick before the over begins. Automatically locked on the first delivery.
        </p>

        {/* Over Picker */}
        <div className="mt-3 flex flex-wrap gap-2">
          {Array.from({ length: oversCount }, (_, idx) => {
            const overNum = idx + 1;
            const isLocked =
              !predictableOver ||
              selectedInnings < (scorecard?.currentInnings || 1) ||
              overNum < predictableOver;
            const alreadyPredicted = myPredictions.some(
              (p) => p.innings === selectedInnings && p.over === overNum
            );
            const active = selectedOver === overNum;
            return (
              <button
                key={overNum}
                type="button"
                onClick={() => setSelectedOver(overNum)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-turf-400 bg-turf-500/20 text-turf-300'
                    : isLocked
                    ? 'border-slate-800 bg-pitch-950 text-slate-500'
                    : 'border-slate-700 bg-pitch-800 text-slate-200 hover:border-slate-500'
                }`}
              >
                {isLocked && <Lock className="h-3 w-3" />}
                Ov {overNum}
                {alreadyPredicted && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
              </button>
            );
          })}
        </div>

        {/* Bucket Options */}
        <div className="mt-3 grid grid-cols-3 gap-2">
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedBucket(b.id)}
              className={`rounded-xl border p-2.5 text-center transition ${
                selectedBucket === b.id
                  ? 'border-turf-400 bg-turf-500/20 text-white'
                  : 'border-slate-700 bg-pitch-950 text-slate-300 hover:border-slate-500'
              }`}
            >
              <div className="text-sm font-extrabold">{b.id}</div>
              <div className="mt-0.5 text-[10px] text-slate-400">{b.desc}</div>
            </button>
          ))}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-3 flex items-start gap-2 rounded-xl border p-2.5 text-xs ${
              feedback.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="mt-3 w-full rounded-xl bg-turf-500 py-2.5 text-sm font-bold text-pitch-950 transition hover:bg-turf-400 disabled:opacity-60"
        >
          {user
            ? submitting
              ? 'Submitting...'
              : `Lock Prediction (${selectedBucket} in Ov ${selectedOver})`
            : 'Sign in to Predict'}
        </button>
      </form>

      {/* My Predictions */}
      {user && myPredictions.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
            My Predictions (Current Match)
          </h3>
          <div className="space-y-2">
            {myPredictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-pitch-950 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-white">
                    Inn {p.innings} · Over {p.over}
                  </span>
                  <span className="ml-2 rounded bg-pitch-800 px-1.5 py-0.5 text-[11px] font-bold text-turf-300">
                    {p.bucket}
                  </span>
                </div>
                <div className="text-right">
                  {p.status === 'scored' ? (
                    <span
                      className={`font-bold ${
                        p.points === 10
                          ? 'text-emerald-400'
                          : p.points === 3
                          ? 'text-amber-300'
                          : 'text-slate-400'
                      }`}
                    >
                      +{p.points} pts ({p.actualRuns}r)
                    </span>
                  ) : (
                    <span className="text-slate-400">Pending</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Leaderboard */}
      <div className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
          </div>
          <span className="text-[11px] text-slate-400">{leaderboard.length} fans</span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="rounded-xl bg-pitch-950 p-4 text-center text-xs text-slate-400">
            No predictions yet. Be the first to top the table!
          </p>
        ) : (
          <div className="space-y-1.5">
            {leaderboard.map((row) => {
              const isMe = user && user.id === row.userId;
              return (
                <div
                  key={row.userId}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                    isMe
                      ? 'border-turf-500/40 bg-turf-500/10'
                      : 'border-slate-800/80 bg-pitch-950/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold ${
                        row.rank === 1
                          ? 'bg-amber-400 text-pitch-950'
                          : row.rank === 2
                          ? 'bg-slate-300 text-pitch-950'
                          : row.rank === 3
                          ? 'bg-amber-700 text-white'
                          : 'bg-pitch-800 text-slate-300'
                      }`}
                    >
                      {row.rank}
                    </span>
                    <div>
                      <p className="font-semibold text-white">
                        {row.name} {isMe ? '(You)' : ''}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {row.exactHits} exact · {row.totalPredictions} picks
                      </p>
                    </div>
                  </div>
                  <div className="text-sm font-extrabold text-turf-400 tabular-nums">
                    {row.points} pts
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
