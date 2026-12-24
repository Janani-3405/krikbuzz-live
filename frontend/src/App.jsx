import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Target,
  MessageSquare,
  Sparkles,
  LogIn,
  LogOut,
  User as UserIcon,
} from 'lucide-react';
import {
  api,
  clearAuth,
  getCachedScorecard,
  getStoredUser,
  saveAuth,
} from './api.js';
import { useMatchSocket } from './useMatchSocket.js';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import PredictionsTab from './components/PredictionsTab.jsx';
import ChatTab from './components/ChatTab.jsx';
import AskTab from './components/AskTab.jsx';
import AuthModal from './components/AuthModal.jsx';

const MATCH_ID = 'demo';

const TABS = [
  { id: 'live', label: 'Live', icon: Activity },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('live');
  const [user, setUser] = useState(() => getStoredUser());
  const [showAuth, setShowAuth] = useState(false);

  const [scorecard, setScorecard] = useState(() => getCachedScorecard(MATCH_ID));
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Load initial REST data (chat history, leaderboard, innings summaries)
  const refreshLeaderboard = useCallback(() => {
    api
      .getLeaderboard(MATCH_ID)
      .then((d) => setLeaderboard(d.leaderboard || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    api
      .getMatch(MATCH_ID)
      .then((d) => {
        if (d.match) setScorecard(d.match);
        if (d.summaries) setSummaries(d.summaries);
      })
      .catch(() => {});
    api
      .getChat(MATCH_ID)
      .then((d) => setChatMessages(d.messages || []))
      .catch(() => {});
    refreshLeaderboard();
  }, [refreshLeaderboard]);

  const handleBall = useCallback(
    (ball) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        const next = [ball, ...prev].sort((a, b) => b.seq - a.seq);
        return next.slice(0, 80);
      });

      if (ball.isWicket && !ball.replayed) {
        showToast(`WICKET! ${ball.batsman} out (${ball.dismissalType || 'out'})`);
        if (wicketAlerts && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('Krikbuzz Live — WICKET!', {
              body: `${ball.batsman} dismissed by ${ball.bowler} (${ball.overLabel})`,
              icon: '/icon.svg',
            });
          } catch {
            // ignore
          }
        }
      }
    },
    [wicketAlerts, showToast]
  );

  const handleCommentary = useCallback((seq, commentary) => {
    setBalls((prev) =>
      prev.map((b) => (b.seq === seq ? { ...b, commentary } : b))
    );
  }, []);

  const handleChat = useCallback((message) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      return [...prev, message].slice(-80);
    });
  }, []);

  const handleLeaderboardEvent = useCallback(
    (evt) => {
      if (evt.leaderboard) {
        setLeaderboard(evt.leaderboard);
      }
      if (evt.scoredCount > 0) {
        showToast(`Over ${evt.over} scored! Actual: ${evt.actualRuns} runs (${evt.actualBucket})`);
      }
    },
    [showToast]
  );

  const handleInningsSummary = useCallback((evt) => {
    setSummaries((prev) => {
      const filtered = prev.filter((s) => s.innings !== evt.innings);
      return [...filtered, { innings: evt.innings, summary: evt.summary, highlights: evt.highlights }];
    });
  }, []);

  const handleMatchCycle = useCallback(
    (evt) => {
      setSummaries([]);
      showToast(evt.message || 'New live match cycle started!');
    },
    [showToast]
  );

  const { status: wsStatus, lastSeq, replayedCount } = useMatchSocket({
    matchId: MATCH_ID,
    onBall: handleBall,
    onCommentary: handleCommentary,
    onScorecard: setScorecard,
    onChat: handleChat,
    onLeaderboard: handleLeaderboardEvent,
    onInningsSummary: handleInningsSummary,
    onMatchCycle: handleMatchCycle,
  });

  useEffect(() => {
    if (replayedCount > 0 && lastSeq > replayedCount) {
      showToast(`Caught up ${replayedCount} missed ball${replayedCount > 1 ? 's' : ''}!`);
    }
  }, [replayedCount, lastSeq, showToast]);

  async function handleToggleWicketAlerts() {
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    if (!('Notification' in window)) {
      showToast('Browser notifications are not supported here.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setWicketAlerts(true);
      showToast('Wicket push notifications enabled!');
    } else {
      showToast('Notification permission denied.');
    }
  }

  async function handleSimulateBall() {
    try {
      await api.simulateBall(MATCH_ID, { count: 1 });
    } catch (err) {
      showToast(err.message);
    }
  }

  function handleAuthSuccess(token, loggedUser) {
    saveAuth(token, loggedUser);
    setUser(loggedUser);
    showToast(`Welcome, ${loggedUser.name}!`);
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    showToast('Signed out.');
  }

  return (
    <div className="min-h-screen pb-20">
      {/* Top Brand Header */}
      <header className="border-b border-slate-800/70 bg-pitch-950/95 px-4 py-2.5">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <div className="flex items-center gap-2">
            <img src="/icon.svg" alt="" className="h-7 w-7 rounded-lg" />
            <div>
              <h1 className="text-sm font-extrabold tracking-tight text-white">
                Krikbuzz <span className="text-turf-400">Live</span>
              </h1>
              <p className="text-[10px] text-slate-400">
                {scorecard?.title || 'India vs Australia — Live Thriller'}
              </p>
            </div>
          </div>

          {user ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-pitch-900 px-2.5 py-1 text-[11px]">
                <UserIcon className="h-3 w-3 text-turf-400" />
                <span className="max-w-[90px] truncate font-semibold text-white">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="rounded bg-amber-400/20 px-1 text-[9px] font-bold text-amber-300">
                    ADMIN
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:bg-pitch-800 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowAuth(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-turf-500 px-3 py-1.5 text-xs font-bold text-pitch-950 transition hover:bg-turf-400"
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Sticky Live Scoreboard */}
      <Scoreboard
        scorecard={scorecard}
        wsStatus={wsStatus}
        lastSeq={lastSeq}
        wicketAlerts={wicketAlerts}
        onToggleWicketAlerts={handleToggleWicketAlerts}
        isAdmin={user?.role === 'admin'}
        onSimulateBall={handleSimulateBall}
      />

      {/* Live Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed left-1/2 top-20 z-40 -translate-x-1/2 rounded-full border border-turf-500/40 bg-pitch-900/95 px-4 py-1.5 text-xs font-semibold text-turf-300 shadow-xl backdrop-blur"
        >
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-4 pt-4">
        {activeTab === 'live' && (
          <BallFeed balls={balls} scorecard={scorecard} summaries={summaries} />
        )}
        {activeTab === 'predict' && (
          <PredictionsTab
            matchId={MATCH_ID}
            scorecard={scorecard}
            user={user}
            onRequireAuth={() => setShowAuth(true)}
            leaderboard={leaderboard}
            onRefreshLeaderboard={refreshLeaderboard}
          />
        )}
        {activeTab === 'chat' && (
          <ChatTab
            matchId={MATCH_ID}
            messages={chatMessages}
            user={user}
            onRequireAuth={() => setShowAuth(true)}
          />
        )}
        {activeTab === 'ask' && <AskTab matchId={MATCH_ID} />}
      </main>

      {/* Mobile-First Bottom Tab Navigation */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800/80 bg-pitch-950/95 backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 px-2 py-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-semibold transition ${
                  active
                    ? 'bg-turf-500/15 text-turf-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {showAuth && (
        <AuthModal onClose={() => setShowAuth(false)} onAuthSuccess={handleAuthSuccess} />
      )}
    </div>
  );
}
