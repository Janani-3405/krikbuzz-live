import React from 'react';
import { Radio, WifiOff, RefreshCw, Bell, BellOff, Zap } from 'lucide-react';

function chipStyle(chip, isWicket) {
  if (isWicket || chip === 'W') return 'bg-rose-600 text-white border-rose-400/50';
  if (chip === '6') return 'bg-amber-400 text-pitch-950 border-amber-200/70 font-extrabold';
  if (chip === '4') return 'bg-turf-500 text-pitch-950 border-turf-400/70 font-extrabold';
  if (chip.includes('wd') || chip.includes('nb')) return 'bg-sky-500/25 text-sky-200 border-sky-400/40';
  if (chip === '0') return 'bg-pitch-800 text-slate-400 border-slate-700';
  return 'bg-pitch-700 text-white border-slate-600';
}

export default function Scoreboard({
  scorecard,
  wsStatus,
  lastSeq,
  wicketAlerts,
  onToggleWicketAlerts,
  isAdmin,
  onSimulateBall,
}) {
  if (!scorecard) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-5 animate-pulse">
        <div className="h-4 w-32 rounded bg-slate-800" />
        <div className="mt-3 h-9 w-48 rounded bg-slate-800" />
        <div className="mt-3 h-3 w-64 rounded bg-slate-800" />
      </div>
    );
  }

  const activeInn = scorecard.innings?.[scorecard.currentInnings] || {};
  const inn1 = scorecard.innings?.[1];
  const currentOverBalls = activeInn.currentOverBalls || [];

  const statusConfig = {
    live: { label: 'LIVE', color: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40', icon: Radio },
    reconnecting: { label: 'SYNCING', color: 'text-amber-300 bg-amber-500/15 border-amber-500/40', icon: RefreshCw },
    connecting: { label: 'CONNECTING', color: 'text-sky-300 bg-sky-500/15 border-sky-500/40', icon: RefreshCw },
    offline: { label: 'OFFLINE CACHE', color: 'text-rose-300 bg-rose-500/15 border-rose-500/40', icon: WifiOff },
  };
  const badge = statusConfig[wsStatus] || statusConfig.connecting;
  const BadgeIcon = badge.icon;

  return (
    <section
      aria-label="Live Match Scoreboard"
      aria-live="polite"
      className="sticky top-0 z-30 border-b border-slate-800/80 bg-pitch-950/90 backdrop-blur-md"
    >
      <div className="mx-auto max-w-lg px-4 py-3">
        {/* Top Row: Match title + Live status + actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${badge.color}`}
            >
              <BadgeIcon className={`h-3 w-3 ${wsStatus === 'reconnecting' || wsStatus === 'connecting' ? 'animate-spin' : ''}`} />
              {badge.label}
            </span>
            <span className="truncate text-xs text-slate-400">
              {scorecard.format} · seq #{lastSeq || scorecard.lastSeq}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {isAdmin && (
              <button
                type="button"
                onClick={onSimulateBall}
                aria-label="Simulate next ball (admin)"
                title="Admin: simulate ball immediately"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <Zap className="h-3 w-3" />
                Ball
              </button>
            )}
            <button
              type="button"
              onClick={onToggleWicketAlerts}
              aria-label={wicketAlerts ? 'Disable wicket push notifications' : 'Enable wicket push notifications'}
              title={wicketAlerts ? 'Wicket alerts ON' : 'Enable wicket alerts'}
              className={`rounded-lg border p-1.5 transition ${
                wicketAlerts
                  ? 'border-turf-500/50 bg-turf-500/15 text-turf-400'
                  : 'border-slate-700 bg-pitch-900 text-slate-400 hover:text-white'
              }`}
            >
              {wicketAlerts ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Main Score Row */}
        <div className="mt-2 flex items-end justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-turf-400">
                {scorecard.battingTeam}
              </span>
              {scorecard.currentInnings === 2 && inn1 && (
                <span className="text-[11px] text-slate-400">
                  vs {inn1.team} {inn1.runs}/{inn1.wickets}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold tracking-tight text-white tabular-nums">
                {scorecard.runs}/{scorecard.wickets}
              </span>
              <span className="text-sm font-semibold text-slate-300 tabular-nums">
                ({scorecard.overs}/{scorecard.oversPerInnings} ov)
              </span>
            </div>
          </div>

          <div className="text-right">
            <div className="text-xs text-slate-400">
              CRR <span className="font-bold text-white tabular-nums">{scorecard.runRate.toFixed(2)}</span>
            </div>
            {scorecard.target && scorecard.currentInnings === 2 && (
              <div className="mt-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
                Need {scorecard.runsNeeded} off {scorecard.ballsRemaining}b
                {scorecard.requiredRunRate ? ` (RRR ${scorecard.requiredRunRate})` : ''}
              </div>
            )}
            {scorecard.resultText && (
              <div className="mt-0.5 text-[11px] font-bold text-emerald-300">
                {scorecard.resultText}
              </div>
            )}
          </div>
        </div>

        {/* Current Batters / Bowler + This Over Chips */}
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-300">
          <div className="truncate">
            {scorecard.currentStriker && (
              <span>
                <span className="font-semibold text-white">{scorecard.currentStriker}*</span>
                {scorecard.currentBowler ? ` · ${scorecard.currentBowler}` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1" aria-label="Current over deliveries">
            {currentOverBalls.slice(-7).map((b) => (
              <span
                key={b.seq}
                className={`flex h-6 min-w-[24px] items-center justify-center rounded-full border px-1 text-[10px] font-bold tabular-nums ${chipStyle(
                  b.chip,
                  b.isWicket
                )}`}
              >
                {b.chip}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
