import React, { useState } from 'react';
import { Sparkles, Trophy, ChevronDown, ChevronUp } from 'lucide-react';

function badgeClass(ball) {
  if (ball.isWicket) return 'bg-rose-600 text-white';
  if (ball.runsOffBat === 6) return 'bg-amber-400 text-pitch-950 font-extrabold';
  if (ball.runsOffBat === 4) return 'bg-turf-500 text-pitch-950 font-extrabold';
  if (ball.extraType === 'WD' || ball.extraType === 'NB') return 'bg-sky-500/30 text-sky-200';
  if (ball.totalRuns === 0) return 'bg-pitch-800 text-slate-400';
  return 'bg-pitch-700 text-white';
}

export default function BallFeed({ balls, scorecard, summaries }) {
  const [showFullCard, setShowFullCard] = useState(false);

  const activeInn = scorecard?.innings?.[scorecard?.currentInnings];

  return (
    <div className="space-y-4">
      {/* Good-to-have G2: AI Innings Summary Card */}
      {summaries?.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-pitch-900 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Trophy className="h-4 w-4" />
            Innings Summary · 3 AI Highlights
          </div>
          {summaries.map((s) => (
            <div key={s.innings} className="mb-2 last:mb-0">
              <p className="text-sm font-semibold text-white">{s.summary}</p>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-300">
                {s.highlights.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-amber-400">•</span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {/* Collapsible Mini Scorecard */}
      {activeInn && (activeInn.batters?.length > 0 || activeInn.bowlers?.length > 0) && (
        <div className="rounded-2xl border border-slate-800 bg-pitch-900/90 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowFullCard((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-300 hover:bg-pitch-800/50"
          >
            <span>{activeInn.team} Scorecard ({activeInn.runs}/{activeInn.wickets})</span>
            {showFullCard ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showFullCard && (
            <div className="border-t border-slate-800 px-4 pb-3 pt-2 text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1">Batter</th>
                      <th className="py-1 text-right">R</th>
                      <th className="py-1 text-right">B</th>
                      <th className="py-1 text-right">4s</th>
                      <th className="py-1 text-right">6s</th>
                      <th className="py-1 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {activeInn.batters.map((b) => (
                      <tr key={b.name}>
                        <td className="py-1.5 pr-2">
                          <span className="font-medium text-white">{b.name}</span>
                          <span className="block text-[10px] text-slate-500">{b.dismissal}</span>
                        </td>
                        <td className="py-1.5 text-right font-bold text-white tabular-nums">{b.runs}</td>
                        <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.balls}</td>
                        <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.fours}</td>
                        <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.sixes}</td>
                        <td className="py-1.5 text-right text-slate-300 tabular-nums">{b.strikeRate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {activeInn.bowlers?.length > 0 && (
                <div className="mt-3 overflow-x-auto border-t border-slate-800 pt-2">
                  <table className="w-full text-left">
                    <thead className="text-[10px] uppercase text-slate-500">
                      <tr>
                        <th className="py-1">Bowler</th>
                        <th className="py-1 text-right">O</th>
                        <th className="py-1 text-right">R</th>
                        <th className="py-1 text-right">W</th>
                        <th className="py-1 text-right">Econ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {activeInn.bowlers.map((bw) => (
                        <tr key={bw.name}>
                          <td className="py-1.5 font-medium text-white">{bw.name}</td>
                          <td className="py-1.5 text-right text-slate-400 tabular-nums">{bw.overs}</td>
                          <td className="py-1.5 text-right text-slate-400 tabular-nums">{bw.runs}</td>
                          <td className="py-1.5 text-right font-bold text-rose-300 tabular-nums">{bw.wickets}</td>
                          <td className="py-1.5 text-right text-slate-300 tabular-nums">{bw.economy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ball-by-Ball Feed */}
      <div>
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Ball-by-Ball Commentary
          </h2>
          <span className="inline-flex items-center gap-1 text-[10px] text-turf-400">
            <Sparkles className="h-3 w-3" /> Non-blocking AI
          </span>
        </div>

        {balls.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-pitch-900/70 p-6 text-center text-sm text-slate-400">
            Waiting for the next delivery...
          </div>
        ) : (
          <div className="space-y-2">
            {balls.slice(0, 40).map((ball) => (
              <article
                key={ball.seq}
                className={`animate-ball-pop rounded-2xl border p-3 transition ${
                  ball.isWicket
                    ? 'border-rose-500/45 bg-rose-950/30'
                    : ball.runsOffBat === 6
                    ? 'border-amber-500/35 bg-amber-950/20'
                    : 'border-slate-800/80 bg-pitch-900/85'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="flex flex-col items-center gap-1">
                    <span
                      className={`flex h-8 min-w-[32px] items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${badgeClass(
                        ball
                      )}`}
                    >
                      {ball.chip}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                      {ball.overLabel}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-white">
                        {ball.bowler} to {ball.batsman}
                      </span>
                      <span className="shrink-0 text-[10px] text-slate-500 tabular-nums">
                        #{ball.seq} · I{ball.innings}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {ball.commentary ? (
                        ball.commentary
                      ) : (
                        <span className="italic text-slate-500">Generating AI commentary...</span>
                      )}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
