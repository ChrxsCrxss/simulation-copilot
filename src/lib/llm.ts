import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

// Direct browser-side LLM adapter. Replaces the STEPS perform/message backend: instead of
// POSTing turns to a backend, the harness keeps the conversation locally and calls OpenAI or
// Anthropic directly from the client. Provider is switchable via VITE_LLM_PROVIDER (default
// "anthropic").
//
// Every turn is returned as a STRUCTURED tutor turn (via provider tool/function calling), not
// just free text. This mirrors steps-tutor-be's function-calling pattern: the model returns its
// natural-language reply alongside machine-readable state the harness uses to drive the
// scientific-method UI (which lens it is coaching, and whether a sound conclusion was reached).
//
// NOTE: this runs in the browser with the API key bundled into the client (dangerouslyAllow-
// Browser). That exposes the key, so this is intended for a local/internal demo only — not a
// production deployment.

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export type LlmProvider = 'anthropic' | 'openai';

// The four stages of the soft-linear scientific-method path the tutor leads, in order, looping
// back to design for each new experiment.
export type Stage = 'design' | 'execute' | 'analyze' | 'conclude';

// Classification of the student's most recent turn, so the harness can treat UI/operational
// questions differently from scientific reasoning (and ignore automated activity observations).
export type TurnKind = 'ui' | 'scientific' | 'observation';

// The structured result of one tutor turn.
export interface TutorTurn {
  /** Natural-language message shown to the student (plain text); empty string = stay silent. */
  reply: string;
  /** Classification of the student's latest turn (drives UI-vs-coach behavior + stage gating). */
  turnKind: TurnKind;
  /** Which stage of the path this turn addresses (normally the current stage). */
  stage: Stage;
  /** True when the current stage's metacognitive work is done — advances the path. */
  stageComplete: boolean;
  /** True ONLY for a sound, evidence-backed conclusion (claim + evidence + controlled data). */
  conclusionReached: boolean;
}

// import.meta.env is typed loosely here so arbitrary VITE_ vars resolve without vite/client.
const env = import.meta.env as Record<string, string | undefined>;

export const LLM_PROVIDER: LlmProvider =
  (env.VITE_LLM_PROVIDER?.toLowerCase() as LlmProvider) || 'anthropic';

const ANTHROPIC_MODEL = env.VITE_ANTHROPIC_MODEL || 'claude-opus-4-5';
const OPENAI_MODEL = env.VITE_OPENAI_MODEL || 'gpt-5.5';

const MAX_TOKENS = 8192;

// Human-readable label for the active provider/model (shown in the harness header).
export const LLM_LABEL =
  LLM_PROVIDER === 'openai' ? `OpenAI · ${OPENAI_MODEL}` : `Anthropic · ${ANTHROPIC_MODEL}`;

// --- Structured-output tool definition -------------------------------------------------------
// One JSON-Schema shape, reused for Anthropic (`input_schema`) and OpenAI (`function.parameters`).
const TOOL_NAME = 'tutor_turn';
const TOOL_DESCRIPTION =
  'Return your tutoring response for this turn together with the machine-readable state the ' +
  'interface needs. You MUST call this tool exactly once per turn.';

const TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: {
      type: 'string',
      description:
        "Your message to the student. Plain text only — no markdown, LaTeX, or code blocks. " +
        'Keep it short and ask ONE focused question at a time when coaching. Set this to an ' +
        'EMPTY string ("") to stay silent — which is the default for routine observation turns ' +
        'you do not need to comment on.',
    },
    turnKind: {
      type: 'string',
      enum: ['ui', 'scientific', 'observation'],
      description:
        "Classify the student's MOST RECENT turn. 'ui' = a question about operating the " +
        'simulation interface (which control to use, where a button is, how to change a ' +
        "setting) — answer these plainly. 'scientific' = anything about experimental design, " +
        'hypotheses, variables, data, results, or reasoning — coach these Socratically. ' +
        "'observation' = an automated report of observed simulation activity (it is prefixed " +
        "'Observed simulation activity'). If unsure between 'ui' and 'scientific', choose " +
        "'scientific'.",
    },
    stage: {
      type: 'string',
      enum: ['design', 'execute', 'analyze', 'conclude'],
      description:
        'Which stage of the scientific-method path this turn addresses — normally the CURRENT ' +
        'stage you are leading. design = research question, hypothesis, variables (what to ' +
        'change / measure / hold constant), and procedure. execute = running trials in the ' +
        'simulation. analyze = reading the graph and data, identifying trends, checking the ' +
        'comparison was controlled. conclude = a claim supported by evidence and reasoning.',
    },
    stageComplete: {
      type: 'boolean',
      description:
        "Set true ONLY when the student has finished the CURRENT stage's metacognitive work and " +
        'is ready to advance to the next stage. Base this on the student\'s reasoning — never ' +
        'on a UI/operational question or a routine observation. This is what moves the path ' +
        'forward one stage.',
    },
    conclusionReached: {
      type: 'boolean',
      description:
        'Set true ONLY when the student has stated a claim that is backed by evidence they ' +
        'actually gathered AND that came from a sound, controlled comparison / correct data ' +
        'interpretation — i.e. a genuinely sound, evidence-backed conclusion. Set false for an ' +
        'unsupported assertion, a guess, or a claim from an uncontrolled comparison.',
    },
  },
  required: ['reply', 'turnKind', 'focus', 'conclusionReached'],
  additionalProperties: false,
};

// Defensive defaults if a provider returns a malformed/empty tool payload.
function coerceTurn(raw: unknown, fallbackReply: string): TutorTurn {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const stage = obj.stage as Stage;
  const turnKind = obj.turnKind as TurnKind;
  return {
    // Preserve an intentional empty reply (the tutor staying silent on a routine observation).
    // Only fall back to the raw text when the tool payload omitted `reply` entirely.
    reply: typeof obj.reply === 'string' ? obj.reply : fallbackReply,
    turnKind: ['ui', 'scientific', 'observation'].includes(turnKind) ? turnKind : 'scientific',
    stage: ['design', 'execute', 'analyze', 'conclude'].includes(stage) ? stage : 'design',
    stageComplete: obj.stageComplete === true,
    conclusionReached: obj.conclusionReached === true,
  };
}

let anthropic: Anthropic | null = null;
let openai: OpenAI | null = null;

function getAnthropic(): Anthropic {
  if (!anthropic) {
    const apiKey = env.VITE_ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error('Missing VITE_ANTHROPIC_API_KEY in the environment (.env).');
    }
    anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  }
  return anthropic;
}

function getOpenAI(): OpenAI {
  if (!openai) {
    const apiKey = env.VITE_OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('Missing VITE_OPENAI_API_KEY in the environment (.env).');
    }
    openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
  }
  return openai;
}

export interface RunChatParams {
  /** System prompt (scientific-method coaching framework + interactive UI grounding). */
  system: string;
  /** Ordered conversation turns (no system role — that's passed separately). */
  messages: ChatMessage[];
}

// Send the conversation to the active provider and return the structured tutor turn.
export async function runChat({ system, messages }: RunChatParams): Promise<TutorTurn> {
  if (LLM_PROVIDER === 'openai') {
    return runOpenAI(system, messages);
  }
  return runAnthropic(system, messages);
}

async function runAnthropic(system: string, messages: ChatMessage[]): Promise<TutorTurn> {
  const client = getAnthropic();
  const resp = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: MAX_TOKENS,
    system,
    tools: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, input_schema: TOOL_SCHEMA }],
    tool_choice: { type: 'tool', name: TOOL_NAME },
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  });
  const toolUse = resp.content.find((b) => b.type === 'tool_use');
  const textFallback = resp.content
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
  return coerceTurn(toolUse?.type === 'tool_use' ? toolUse.input : undefined, textFallback);
}

async function runOpenAI(system: string, messages: ChatMessage[]): Promise<TutorTurn> {
  const client = getOpenAI();
  const resp = await client.chat.completions.create({
    model: OPENAI_MODEL,
    max_completion_tokens: MAX_TOKENS,
    messages: [
      { role: 'system', content: system },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    tools: [
      {
        type: 'function',
        function: { name: TOOL_NAME, description: TOOL_DESCRIPTION, parameters: TOOL_SCHEMA },
      },
    ],
    tool_choice: { type: 'function', function: { name: TOOL_NAME } },
  });
  const message = resp.choices[0]?.message;
  const call = message?.tool_calls?.[0];
  let parsed: unknown;
  if (call && 'function' in call) {
    try {
      parsed = JSON.parse(call.function.arguments);
    } catch {
      parsed = undefined;
    }
  }
  return coerceTurn(parsed, message?.content?.trim() ?? '');
}
