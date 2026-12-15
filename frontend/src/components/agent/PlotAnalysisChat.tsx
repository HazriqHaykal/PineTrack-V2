import { FormEvent, useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowRight } from 'lucide-react'
import AnalysisAnswerCard, { AgentHeader, AgentMark } from './AnalysisAnswerCard'
import { apiClient, apiErrorMessage } from '../../services/api'
import { PlotAnalysisAnswer } from '../../types'
import { lang, tr } from '../../i18n'

const MAX_QUESTION = 300

type Message =
  | { id: number; kind: 'question'; text: string }
  | { id: number; kind: 'answer'; answer: PlotAnalysisAnswer }
  | { id: number; kind: 'error'; text: string }

// Starter questions. Each was checked against the server, with Gemini on and off, in English and Malay.
// Five are word for word on the server's suggestion list (plot_analysis_service.SUGGESTIONS);
// "Compare Plot 1 and Plot 3" is answered by the comparison rules.
const CARDS = [
  { category: tr("Waste"), question: tr("Which plot has the most waste?") },
  { category: tr("Reasons"), question: tr("What are the recorded waste reasons?") },
  { category: tr("Compare"), question: tr("Compare Plot 1 and Plot 3") },
  { category: tr("Trend"), question: tr("Is waste getting worse?") },
  { category: tr("Grades"), question: tr("Which plot has the most AA fruit?") },
  { category: tr("Harvest"), question: tr("How much did each plot harvest?") },
]

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Plot analysis chat. The conversation lives in memory only: "New chat" (or leaving the
 * page) clears it, and nothing is saved on the server.
 */
export default function PlotAnalysisChat({ resetKey }: { resetKey: number }) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const nextId = useRef(1)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Answers that arrive after "New chat" belong to the old conversation and are dropped
  const conversation = useRef(resetKey)

  useEffect(() => {
    // Focus the box after "New chat" only, not on page load (it would open a tablet's keyboard)
    const isReset = conversation.current !== resetKey
    conversation.current = resetKey
    setMessages([])
    setDraft('')
    setBusy(false)
    if (isReset) inputRef.current?.focus()
  }, [resetKey])

  // Keep the newest message (or the "Thinking…" card) in view
  useEffect(() => {
    if (messages.length || busy) endRef.current?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'end' })
  }, [messages, busy])

  const send = async (raw: string) => {
    const question = raw.trim().slice(0, MAX_QUESTION)
    if (!question || busy) return
    const forConversation = conversation.current
    setMessages((m) => [...m, { id: nextId.current++, kind: 'question', text: question }])
    setDraft('')
    setBusy(true)
    try {
      const answer = await apiClient.askPlotAnalysis(question, lang)
      if (conversation.current === forConversation) {
        setMessages((m) => [...m, { id: nextId.current++, kind: 'answer', answer }])
      }
    } catch (err) {
      if (conversation.current === forConversation) {
        setMessages((m) => [...m, {
          id: nextId.current++, kind: 'error',
          text: apiErrorMessage(err, tr("The agent could not answer. Check your connection and try again.")),
        }])
      }
    } finally {
      if (conversation.current === forConversation) setBusy(false)
    }
  }

  const onSubmit = (e: FormEvent) => { e.preventDefault(); send(draft) }

  const empty = messages.length === 0 && !busy
  const asked = messages.filter((m): m is Extract<Message, { kind: 'question' }> => m.kind === 'question').map((m) => m.text)
  const chips = CARDS.map((c) => c.question).filter((q) => !asked.some((a) => same(a, q))).slice(0, 3)

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col" aria-live="polite">
        {empty ? (
          // Centred in the free space between the header and the composer
          <section className="flex flex-1 flex-col items-center justify-center py-8 text-center" aria-labelledby="agent-start">
            <AgentMark size={44} />
            <h2 id="agent-start" className="mt-4 text-xl font-bold text-gray-900 sm:text-2xl">{tr("What would you like to know?")}</h2>
            <p className="mt-1.5 max-w-[52ch] text-sm text-gray-600">
              {tr("Ask about your plots in your own words. Answers use only your recorded batches.")}
            </p>
            <div className="mt-6 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
              {CARDS.map((c) => (
                <button key={c.question} type="button" onClick={() => send(c.question)}
                  className="rounded-xl border border-[#dce5df] bg-white px-4 py-3 text-left transition-colors hover:border-green-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 motion-reduce:transition-none">
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-green-800">{c.category}</span>
                  <span className="mt-1 block text-sm font-medium text-gray-900">{c.question}</span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <div className="space-y-4 pb-4 pt-2">
            {messages.map((m) => {
              if (m.kind === 'question') {
                return (
                  <div key={m.id} className="flex justify-end">
                    <p className="max-w-[80%] break-words rounded-2xl rounded-br-md bg-[#166534] px-4 py-2.5 text-sm font-medium text-white">
                      {m.text}
                    </p>
                  </div>
                )
              }
              if (m.kind === 'error') {
                return (
                  <div key={m.id} role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <AlertCircle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden /> {m.text}
                  </div>
                )
              }
              return <AnalysisAnswerCard key={m.id} answer={m.answer} onAsk={send} busy={busy} />
            })}
            {busy && (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5" role="status">
                <AgentHeader />
                <p className="flex items-center gap-2 text-sm text-gray-600">
                  <span className="flex gap-1" aria-hidden>
                    {[0, 150, 300].map((d) => (
                      <span key={d} className="h-1.5 w-1.5 rounded-full bg-green-700 motion-safe:animate-bounce" style={{ animationDelay: `${d}ms` }} />
                    ))}
                  </span>
                  {tr("Thinking…")}
                </p>
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Follow-up chips and the composer, pinned to the bottom of the column */}
      <div className="sticky bottom-0 -mx-1 bg-white/80 px-1 pb-2 pt-2 backdrop-blur-sm">
        {!empty && chips.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-2">
            {chips.map((q) => (
              <button key={q} type="button" onClick={() => send(q)} disabled={busy}
                className="inline-flex min-h-[34px] items-center rounded-full border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:border-green-700/50 hover:text-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 disabled:opacity-60">
                {q}
              </button>
            ))}
          </div>
        )}
        <form onSubmit={onSubmit}
          className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-white p-2 pl-4 shadow-sm focus-within:border-green-700/60 focus-within:ring-2 focus-within:ring-green-700/20">
          <label htmlFor="agent-question" className="sr-only">{tr("Your question")}</label>
          <input id="agent-question" ref={inputRef} type="text" value={draft} maxLength={MAX_QUESTION}
            onChange={(e) => setDraft(e.target.value)} disabled={busy} autoComplete="off"
            placeholder={tr("Ask about a plot, for example: which plot has the most waste?")}
            className="h-10 min-w-0 flex-1 bg-transparent text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none disabled:text-gray-500" />
          <button type="submit" disabled={busy || !draft.trim()} aria-label={tr("Send")}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#166534] text-white hover:bg-[#14532d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-[#166534]">
            <ArrowRight size={18} strokeWidth={2.2} />
          </button>
        </form>
        <p className="mt-2 text-center text-xs text-gray-500">{tr("Answers use only your recorded batches.")}</p>
      </div>
    </div>
  )
}
