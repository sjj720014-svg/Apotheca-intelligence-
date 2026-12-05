import { useEffect, useRef, useState } from 'react';
import {
  BrainCircuit,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Paperclip,
  RefreshCw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMessage, GeminiModelMode } from '../types/apotheca.ts';
import {
  isClientAbortError,
  isGatewayTransientStatus,
  parseSseChunks,
  readApiJson,
  safeParseJsonResponse,
} from '../utils/apiClient.ts';
import { reportClientError, safeExternalHref } from '../utils/safeUrl.ts';
import { MolecularALogo } from './MolecularALogo.tsx';

interface PharmacologyChatDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string | null;
  projectTitle?: string;
  authToken?: string | null;
  modelMode?: GeminiModelMode;
  variant?: 'drawer' | 'embedded';
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
}

const STARTER_PROMPTS = [
  'Summarize CYP450 metabolic pathways and major drug-drug interactions.',
  'Compare randomized clinical trial efficacy vs. observational safety signals.',
  'Explain key structure-activity relationships (SAR) and functional groups.',
];

export function PharmacologyChatDrawer({
  open,
  onClose,
  projectId,
  projectTitle,
  authToken,
  modelMode: propModelMode,
  variant = 'drawer',
  initialPrompt,
  onInitialPromptConsumed,
}: PharmacologyChatDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [modelMode, setModelMode] = useState<GeminiModelMode>(
    propModelMode ?? 'gemini-3.1-flash-lite'
  );
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [attachedFile, setAttachedFile] = useState<{ name: string; content: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isVisible = variant === 'embedded' || open;

  useEffect(() => {
    if (propModelMode) {
      setModelMode(propModelMode);
    }
  }, [propModelMode]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (initialPrompt && isVisible) {
      setInput(initialPrompt);
      onInitialPromptConsumed?.();
    }
  }, [initialPrompt, isVisible, onInitialPromptConsumed]);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    setError(null);
    fetch(`/api/chat?projectId=${encodeURIComponent(projectId || '')}`, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
    })
      .then((r) => readApiJson<{ messages?: ChatMessage[] }>(r, 'Unable to load chat history'))
      .then((d) => {
        if (!cancelled && Array.isArray(d.messages)) {
          setMessages(d.messages);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load chat history');
          reportClientError('PharmacologyChatDrawer.load', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isVisible, projectId, authToken]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, streamingText]);

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        setError('Attached file appears empty or binary. Please attach UTF-8 text, CSV, JSON, or Markdown notes.');
        return;
      }
      setAttachedFile({
        name: file.name,
        content: text.slice(0, 3500),
      });
      setError(null);
    };
    reader.onerror = () => {
      setError('Could not read the selected file.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
  };

  const submitMessage = async (rawText: string, clearComposer = true) => {
    const trimmed = rawText.trim();
    if ((!trimmed && !attachedFile) || loading) return;

    const composed = attachedFile
      ? `${trimmed || 'Analyze the attached scientific notes:'}\n\n[Attached File: ${attachedFile.name}]\n${attachedFile.content}`
      : trimmed;

    if (clearComposer) {
      setInput('');
      setAttachedFile(null);
    }
    setLoading(true);
    setStreamingText('');
    setLastFailedPrompt(null);
    setError(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    const runNonStreamingFallback = async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const fallbackRes = await fetch('/api/chat', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            projectId,
            message: composed.slice(0, 7900),
            modelMode,
          }),
        });
        if (isGatewayTransientStatus(fallbackRes.status) && attempt === 1) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        const fallbackJson = await readApiJson<{ messages?: ChatMessage[] }>(
          fallbackRes,
          'Chat request failed'
        );
        if (Array.isArray(fallbackJson.messages)) {
          setMessages(fallbackJson.messages);
        }
        return;
      }
    };

    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          projectId,
          message: composed.slice(0, 7900),
          modelMode,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('text/event-stream')) {
        // Explicit client/validation/quota errors should surface immediately;
        // proxy/gateway HTML or non-stream responses fall back cleanly to /api/chat.
        if (res.status === 400 || res.status === 401 || res.status === 402 || res.status === 404 || res.status === 429) {
          const json = await readApiJson<{ messages?: ChatMessage[] }>(res, 'Chat request failed');
          if (Array.isArray(json.messages)) {
            setMessages(json.messages);
          }
          return;
        }
        if (contentType.includes('application/json')) {
          const json = await safeParseJsonResponse<{ messages?: ChatMessage[]; error?: string }>(
            res,
            'Chat request failed'
          );
          if (!res.ok) throw new Error(json.error || 'Chat request failed');
          if (Array.isArray(json.messages)) {
            setMessages(json.messages);
            return;
          }
        }
        await runNonStreamingFallback();
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        await runNonStreamingFallback();
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let streamCompleted = false;

      const processChatEvents = (events: string[]) => {
        for (const payloadStr of events) {
          let evt: {
            type?: string;
            text?: string;
            messages?: ChatMessage[];
            error?: string;
          };
          try {
            evt = JSON.parse(payloadStr);
          } catch {
            continue;
          }
          if (evt.type === 'delta' && typeof evt.text === 'string') {
            accumulated += evt.text;
            setStreamingText(accumulated);
          } else if (evt.type === 'done' && Array.isArray(evt.messages)) {
            setMessages(evt.messages);
            setStreamingText('');
            streamCompleted = true;
          } else if (evt.type === 'error') {
            throw new Error(evt.error || 'Chat stream failed');
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          const flushed = parseSseChunks(buffer + decoder.decode(), true);
          processChatEvents(flushed.events);
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const parsedFrames = parseSseChunks(buffer, false);
        buffer = parsedFrames.rest;
        processChatEvents(parsedFrames.events);
      }

      if (!streamCompleted) {
        if (accumulated) {
          const refreshRes = await fetch(`/api/chat?projectId=${encodeURIComponent(projectId || '')}`, {
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          }).catch(() => null);
          if (refreshRes?.ok) {
            const data = await safeParseJsonResponse<{ messages?: ChatMessage[] }>(
              refreshRes,
              'Unable to refresh chat'
            ).catch(() => null);
            if (data && Array.isArray(data.messages)) {
              setMessages(data.messages);
              return;
            }
          }
        }
        await runNonStreamingFallback();
      }
    } catch (err) {
      if (isClientAbortError(err)) {
        if (!accumulated && clearComposer) {
          setInput((prev) => prev || trimmed);
        }
      } else {
        setLastFailedPrompt(composed);
        setError(err instanceof Error ? err.message : 'Failed to send message');
        reportClientError('PharmacologyChatDrawer.send', err);
      }
    } finally {
      abortRef.current = null;
      setStreamingText('');
      setLoading(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitMessage(input);
  };

  const handleClear = async () => {
    try {
      const res = await fetch(`/api/chat?projectId=${encodeURIComponent(projectId || '')}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) throw new Error('Failed to clear conversation');
      setMessages([]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear conversation');
      reportClientError('PharmacologyChatDrawer.clear', err);
    }
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      setError('Clipboard access unavailable in this browser context.');
    }
  };

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const lines = [
      `# Apotheca Intelligence — Pharmacology Research Transcript`,
      projectTitle ? `Project Context: ${projectTitle}` : `Context: Global Scientific Intelligence`,
      `Exported: ${new Date().toISOString()}`,
      '',
      ...messages.map((m) => {
        const who = m.role === 'user' ? 'Researcher' : `Apotheca Intelligence (${m.modelUsed || 'Model'})`;
        const sources =
          m.groundingSources && m.groundingSources.length > 0
            ? '\n\nSources:\n' + m.groundingSources.map((s) => `- ${s.title}: ${s.url}`).join('\n')
            : '';
        return `## ${who}\n${m.text}${sources}\n`;
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apotheca_assistant_${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isVisible) return null;

  const containerClass =
    variant === 'embedded'
      ? 'flex h-[calc(100dvh-236px)] min-h-[340px] flex-col overflow-hidden rounded-2xl border border-[#DCE3ED] bg-white lg:h-[calc(100dvh-170px)] lg:min-h-[520px] dark:border-[#233552] dark:bg-[#15233A] animate-apotheca-enter'
      : 'fixed inset-y-0 right-0 z-50 flex h-[100dvh] w-full max-w-lg flex-col border-l border-[#DCE3ED] bg-white shadow-2xl dark:border-[#233552] dark:bg-[#15233A]';

  return (
    <aside aria-label="AI Research Assistant" className={containerClass}>
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 border-b border-[#DCE3ED] px-4 py-3.5 dark:border-[#233552]">
        <div className="flex min-w-0 items-center gap-3">
          <MolecularALogo size={32} variant="app-icon" presentation="dark" />
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 truncate font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
              <BrainCircuit className="h-4 w-4 shrink-0 text-[#247BFA]" />
              <span className="truncate">Apotheca Intelligence Assistant</span>
            </h2>
            <p className="truncate text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
              {projectTitle ? `Context: ${projectTitle}` : 'Global Scientific Intelligence'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={messages.length === 0}
            title="Export conversation to Markdown"
            aria-label="Export conversation"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl p-1.5 text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#101B2D] disabled:opacity-40 dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-white"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={messages.length === 0}
            title="Clear conversation"
            aria-label="Clear conversation"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl p-1.5 text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-rose-600 disabled:opacity-40 dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          {variant === 'drawer' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close assistant"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl p-1.5 text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Reasoning Engine Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] bg-[#F5F7FA] px-4 py-2 text-xs dark:border-[#233552] dark:bg-[#101B2D]">
        <span className="font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
          Reasoning Engine · {messages.length} turns
        </span>
        <select
          value={modelMode}
          onChange={(e) => setModelMode(e.target.value as GeminiModelMode)}
          className="rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 text-xs font-medium text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
        >
          <option value="gemini-3.1-flash-lite">Fast Extraction (Recommended Default)</option>
          <option value="gemini-4-hydrogen">Standard · Search Grounded (Auto-Fallback)</option>
          <option value="gemini-4-neon">Complex Interactive (Auto-Fallback)</option>
          <option value="gemini-4-carbon">High Thinking Mode (Auto-Fallback)</option>
        </select>
      </div>

      {/* Conversation Stream */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
        {messages.length === 0 && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs leading-relaxed text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]">
              Ask clinical pharmacology, medicinal chemistry, drug-drug interaction, or trial design questions. Responses preserve project context, attach verified web sources when grounded, and support text/CSV/Markdown note uploads.
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#6C7D96]">Suggested Prompts</div>
              <div className="grid grid-cols-1 gap-2">
                {STARTER_PROMPTS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => submitMessage(sp)}
                    className="rounded-xl border border-[#DCE3ED] bg-white px-3.5 py-2.5 text-left text-xs font-medium text-[#101B2D] transition-colors hover:border-[#247BFA] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA] dark:hover:border-[#247BFA]"
                  >
                    {sp}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {messages.map((m) => {
          const sourcesOpen = Boolean(expandedSources[m.id]);
          const validSources = (m.groundingSources ?? []).filter((g) => safeExternalHref(g.url));
          return (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[#247BFA] text-white'
                    : 'border border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
                }`}
              >
                <div className="whitespace-pre-line">{m.text}</div>

                {validSources.length > 0 && (
                  <div className="mt-3 border-t border-[#DCE3ED] pt-2 dark:border-[#233552]">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSources((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                      }
                      className="inline-flex items-center gap-1.5 font-semibold text-[#247BFA] hover:underline"
                    >
                      <span>Citations & Grounded Sources ({validSources.length})</span>
                      {sourcesOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {sourcesOpen && (
                      <div className="mt-2 space-y-1.5">
                        {validSources.map((g, i) => (
                          <a
                            key={i}
                            href={safeExternalHref(g.url)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-2 rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-[11px] text-[#247BFA] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A]"
                          >
                            <span className="truncate">{g.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-1 flex items-center gap-2 px-1 font-mono text-[10px] text-[#6C7D96]">
                <span>
                  {m.role === 'user'
                    ? 'Researcher'
                    : `${m.modelUsed || 'Apotheca Intelligence'}${m.usedFallback ? ' · fallback model' : ''}`}
                </span>
                {m.role === 'model' && (
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(m.id, m.text)}
                    aria-label="Copy response"
                    className="inline-flex items-center gap-1 text-[#4B5B73] hover:text-[#247BFA] dark:text-[#AAB5C4]"
                  >
                    {copiedId === m.id ? (
                      <>
                        <Check className="h-3 w-3 text-[#20B78A]" />
                        <span className="text-[#20B78A]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {loading && (
          <div className="max-w-[90%] space-y-2 rounded-2xl border border-[#247BFA]/30 bg-[#F5F7FA] p-4 dark:border-[#247BFA]/40 dark:bg-[#101B2D]">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#247BFA]">
              <span>
                {streamingText
                  ? 'Streaming scientific synthesis...'
                  : 'Synthesizing scientific response...'}
              </span>
              <button
                type="button"
                onClick={handleStopStreaming}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>Stop</span>
              </button>
            </div>
            {streamingText ? (
              <div className="whitespace-pre-line text-xs leading-relaxed text-[#101B2D] dark:text-[#F5F7FA]">
                {streamingText}
              </div>
            ) : (
              <>
                <div className="h-2.5 w-3/4 animate-pulse rounded-full bg-[#DCE3ED] dark:bg-[#233552]" />
                <div className="h-2.5 w-1/2 animate-pulse rounded-full bg-[#DCE3ED] dark:bg-[#233552]" />
              </>
            )}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          <span className="flex-1">{error}</span>
          {lastFailedPrompt && (
            <button
              type="button"
              onClick={() => void submitMessage(lastFailedPrompt, false)}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-800"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {attachedFile && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#247BFA]/40 bg-[#247BFA]/10 px-3 py-1.5 text-xs text-[#101B2D] dark:text-[#F5F7FA]">
          <span className="truncate font-mono text-[11px]">
            Attached: {attachedFile.name} ({attachedFile.content.length} chars)
          </span>
          <button
            type="button"
            onClick={() => setAttachedFile(null)}
            aria-label="Remove attachment"
            className="rounded p-0.5 text-[#4B5B73] hover:text-rose-600 dark:text-[#AAB5C4]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <form
        onSubmit={handleSend}
        className="flex items-center gap-2 border-t border-[#DCE3ED] p-3 pb-safe dark:border-[#233552]"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.md,.csv,.json"
          onChange={handleFileAttach}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Attach research notes (.txt, .md, .csv, .json)"
          aria-label="Attach research notes"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] transition-colors hover:border-[#247BFA] hover:text-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]"
        >
          <Paperclip className="h-4 w-4" />
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about mechanisms, trials, SAR, or safety..."
          className="h-10 flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA] dark:focus:bg-[#15233A]"
        />

        {loading ? (
          <button
            type="button"
            onClick={handleStopStreaming}
            aria-label="Stop generation"
            title="Stop generation"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white transition-colors hover:bg-rose-700"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() && !attachedFile}
            aria-label="Send message"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#247BFA] text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        )}
      </form>
    </aside>
  );
}
