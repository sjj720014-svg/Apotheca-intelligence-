import { Type } from '@google/genai';
import type {
  ConnectAiAssistAction,
  ConnectAiAssistResult,
  ConnectMessage,
  ConnectNotification,
  GeminiModelMode,
} from '../src/types/apotheca.ts';
import { getAiClient } from './geminiService.ts';

function pickAssistModel(mode?: GeminiModelMode): string {
  if (mode === 'gemini-3.1-flash-lite') return 'gemini-3.1-flash-lite-preview';
  return 'gemini-4-hydrogen';
}

export async function runConnectAiAssist(params: {
  action: ConnectAiAssistAction;
  conversationTitle?: string;
  messages?: ConnectMessage[];
  notifications?: ConnectNotification[];
  promptText?: string;
  attachmentSummaryText?: string;
  modelMode?: GeminiModelMode;
}): Promise<ConnectAiAssistResult> {
  const { action } = params;
  const messages = (params.messages ?? []).filter((m) => !m.deletedAt);
  const notifications = (params.notifications ?? []).filter((n) => !n.isDismissed);

  const transcript = messages
    .slice(-60)
    .map((m) => {
      const attNotes =
        m.attachments.length > 0
          ? ` [Attachments: ${m.attachments.map((a) => `${a.kind}:${a.title}`).join(', ')}]`
          : '';
      return `[id=${m.id}] ${m.senderName} (${new Date(m.createdAt).toLocaleString()}): ${m.body}${attNotes}`;
    })
    .join('\n');

  const notifSummaryInput = notifications
    .slice(0, 60)
    .map(
      (n) =>
        `[${n.category}/${n.severity}${n.isRead ? '/read' : '/unread'}] ${n.title} — ${n.body} (source: ${n.sourceLabel})`
    )
    .join('\n');

  let instruction = '';
  if (action === 'summarize_conversation') {
    instruction = `Summarize the conversation "${params.conversationTitle || 'Research Discussion'}" accurately based ONLY on the messages provided below. Highlight key conclusions, unresolved questions, and attached scientific artifacts.`;
  } else if (action === 'summarize_attachment') {
    instruction = `Summarize the attached scientific document/project/message context provided below. Distinguish established evidence from open questions.`;
  } else if (action === 'explain_terminology') {
    instruction = `Identify and clearly explain the pharmacological, biomedical, or clinical terminology appearing in the text or conversation below so a multidisciplinary research team shares an accurate understanding.`;
  } else if (action === 'extract_tasks') {
    instruction = `Extract concrete action items, follow-up literature checks, or verification tasks mentioned in the conversation below. Only include tasks supported by actual message content.`;
  } else if (action === 'organize_references') {
    instruction = `Identify and organize all scientific citations, PMIDs, DOIs, clinical trials (NCT IDs), medications, and shared Apotheca projects/reports mentioned in the conversation below.`;
  } else if (action === 'search_messages') {
    instruction = `Find the messages most relevant to the user's query: "${params.promptText || ''}". List their exact IDs in matchedMessageIds and briefly explain why each matches.`;
  } else if (action === 'draft_message') {
    instruction = `Draft a clear, professional scientific research message based on the user's request ("${params.promptText || ''}") and recent conversation context. IMPORTANT: This draft will ONLY be placed into the user's editable composer for explicit review — never invent citations or unverified claims.`;
  } else if (action === 'organize_notifications') {
    instruction = `Group and summarize the user's notifications below by urgency and topic. CRITICAL SAFETY RULE: Mandatory security alerts (category=security_alerts) and critical clinical/FDA alerts MUST ALWAYS be highlighted at the top and NEVER minimized or hidden.`;
  }

  const ai = getAiClient(40000);
  const model = pickAssistModel(params.modelMode);

  const response = await ai.models.generateContent({
    model,
    contents: `${instruction}

${params.promptText ? `USER REQUEST / FOCUS:\n${params.promptText}\n` : ''}
${params.attachmentSummaryText ? `ATTACHMENT CONTEXT:\n${params.attachmentSummaryText}\n` : ''}
${transcript ? `CONVERSATION TRANSCRIPT:\n${transcript}\n` : ''}
${notifSummaryInput ? `NOTIFICATIONS:\n${notifSummaryInput}\n` : ''}

Respond strictly in JSON matching the requested schema. Never fabricate users, PMIDs, DOIs, or study results not present in the provided input.`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          summary: { type: Type.STRING },
          bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
          extractedTasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                task: { type: Type.STRING },
                owner: { type: Type.STRING },
                priority: { type: Type.STRING },
              },
              required: ['task', 'priority'],
            },
          },
          organizedReferences: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                citation: { type: Type.STRING },
                context: { type: Type.STRING },
                url: { type: Type.STRING },
              },
              required: ['citation', 'context'],
            },
          },
          matchedMessageIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          draftText: { type: Type.STRING },
        },
        required: ['title', 'summary', 'bullets'],
      },
    },
  });

  const rawText = response.text || '{}';
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = {
      title: 'Apotheca Connect AI Assist',
      summary: rawText.slice(0, 1000),
      bullets: [],
    };
  }

  return {
    action,
    title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'AI Communication Summary',
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    bullets: Array.isArray(parsed.bullets)
      ? parsed.bullets.map((b) => String(b)).slice(0, 12)
      : [],
    extractedTasks: Array.isArray(parsed.extractedTasks)
      ? (parsed.extractedTasks as Array<{ task: string; owner?: string; priority: string }>).map(
          (t) => ({
            task: String(t.task || ''),
            owner: t.owner ? String(t.owner) : undefined,
            priority:
              t.priority === 'High' || t.priority === 'Low' ? t.priority : 'Medium',
          })
        )
      : undefined,
    organizedReferences: Array.isArray(parsed.organizedReferences)
      ? (parsed.organizedReferences as Array<{ citation: string; context: string; url?: string }>)
      : undefined,
    matchedMessageIds: Array.isArray(parsed.matchedMessageIds)
      ? parsed.matchedMessageIds.map((id) => String(id))
      : undefined,
    draftText: typeof parsed.draftText === 'string' ? parsed.draftText : undefined,
    requiresUserReview: action === 'draft_message',
    disclaimer:
      action === 'draft_message'
        ? 'AI Draft — Review carefully before sending. Apotheca Connect never auto-sends messages without your explicit action.'
        : 'Generated strictly from your verified Apotheca Connect conversation and notification records.',
  };
}
