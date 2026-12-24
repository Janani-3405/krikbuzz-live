import React, { useState } from 'react';
import { Sparkles, Send, Mic, MicOff, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many fours and sixes?',
  'What is the weather?',
];

export default function AskTab({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([
    {
      role: 'assistant',
      text: 'Ask me anything about this live match! Every answer is grounded strictly in stored ball data — I never invent stats.',
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);

  async function askQuestion(rawQ) {
    const q = String(rawQ || '').trim();
    if (!q || loading) return;

    setHistory((prev) => [...prev, { role: 'user', text: q }]);
    setQuestion('');
    setLoading(true);

    try {
      const data = await api.askMatch(matchId, q);
      setHistory((prev) => [
        ...prev,
        { role: 'assistant', text: data.answer, provider: data.provider },
      ]);
    } catch (err) {
      setHistory((prev) => [
        ...prev,
        { role: 'assistant', text: `Error: ${err.message}`, isError: true },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Bonus feature: Voice "Ask the match" using browser SpeechRecognition API
  function handleVoiceAsk() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: 'Voice input is not supported in this browser. Try Chrome or Edge!',
          isError: true,
        },
      ]);
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      setListening(false);
      if (transcript) {
        askQuestion(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  return (
    <div className="flex h-[calc(100vh-280px)] min-h-[380px] flex-col rounded-2xl border border-slate-800 bg-pitch-900/90 overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-white">
          <Sparkles className="h-4 w-4 text-amber-400" />
          Ask the Match
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] text-turf-400">
          <ShieldCheck className="h-3 w-3" /> Grounded Only
        </span>
      </div>

      {/* Quick Prompts */}
      <div className="flex gap-1.5 overflow-x-auto border-b border-slate-800/70 px-3 py-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => askQuestion(s)}
            className="shrink-0 rounded-full border border-slate-700 bg-pitch-950 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-turf-400 hover:text-white"
          >
            {s}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3" aria-live="polite">
        {history.map((item, idx) => (
          <div
            key={idx}
            className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                item.role === 'user'
                  ? 'bg-turf-500 font-medium text-pitch-950'
                  : item.isError
                  ? 'border border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border border-slate-700/80 bg-pitch-950 text-slate-200'
              }`}
            >
              {item.text}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl border border-slate-800 bg-pitch-950 px-3 py-2 text-xs italic text-slate-400">
              Checking match data...
            </div>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          askQuestion(question);
        }}
        className="flex items-center gap-2 border-t border-slate-800 bg-pitch-950/70 p-2.5"
      >
        <button
          type="button"
          onClick={handleVoiceAsk}
          aria-label="Ask with voice"
          title="Voice Ask (Bonus)"
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
            listening
              ? 'border-rose-400 bg-rose-500/20 text-rose-300 animate-pulse'
              : 'border-slate-700 bg-pitch-900 text-slate-300 hover:border-turf-400 hover:text-white'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask: who is top scorer?"
          aria-label="Ask a question about the match"
          className="flex-1 rounded-xl border border-slate-700 bg-pitch-900 px-3 py-2 text-xs text-white placeholder-slate-500"
        />

        <button
          type="submit"
          disabled={loading}
          aria-label="Submit question"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-turf-500 text-pitch-950 transition hover:bg-turf-400 disabled:opacity-60"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
