import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert, MessageSquare } from 'lucide-react';
import { api } from '../api.js';

export default function ChatTab({ matchId, messages, user, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setError('');
    setSending(true);
    try {
      await api.sendChat(matchId, trimmed);
      setText('');
    } catch (err) {
      setError(
        err.status === 422
          ? `Blocked by AI moderation (422): ${err.message}`
          : err.status === 429
          ? `Slow down (429): ${err.message}`
          : err.message
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-280px)] min-h-[380px] flex-col rounded-2xl border border-slate-800 bg-pitch-900/90 overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-white">
          <MessageSquare className="h-4 w-4 text-turf-400" />
          Live Fan Chat
        </div>
        <span className="text-[10px] text-slate-400">AI Moderated · 5 msgs / 10s</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-500">
            No messages yet. Cheer for your team!
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user && user.id === m.userId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs ${
                    isMine
                      ? 'bg-turf-500 text-pitch-950 font-medium'
                      : 'border border-slate-800 bg-pitch-950 text-slate-200'
                  }`}
                >
                  <span
                    className={`mb-0.5 block text-[10px] font-bold ${
                      isMine ? 'text-pitch-900' : 'text-turf-400'
                    }`}
                  >
                    {m.userName}
                  </span>
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={handleSend}
        className="flex items-center gap-2 border-t border-slate-800 bg-pitch-950/70 p-2.5"
      >
        <input
          type="text"
          value={text}
          maxLength={280}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Say something about the match...' : 'Sign in to chat with fans'}
          aria-label="Chat message"
          className="flex-1 rounded-xl border border-slate-700 bg-pitch-900 px-3 py-2 text-xs text-white placeholder-slate-500"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send chat message"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-turf-500 text-pitch-950 transition hover:bg-turf-400 disabled:opacity-60"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
