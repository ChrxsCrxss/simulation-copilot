import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessLog } from './types';
import type { InteractiveContext } from '../interactives/registry';
import { runChat, type ChatMessage, type ChatRole, type Stage, type TutorTurn } from './llm';
import { COACH_SYSTEM_PROMPT } from '../framework';

// The soft-linear path. `currentStage` advances forward only (on stageComplete) and loops back
// to design after conclude for a new experiment — the tutor leads the sequence, the sim stays
// unlocked.
const STAGES: Stage[] = ['design', 'execute', 'analyze', 'conclude'];

// Short, student-facing-ish label per stage (used to inject the current stage into the prompt).
const STAGE_DIRECTIVE: Record<Stage, string> = {
  design: 'DESIGN — help them form a research question, a prediction, and a fair test (variables to change, measure, and hold constant).',
  execute: 'EXECUTE — they should run the trials their design calls for; make sure a prediction exists, then let them gather data.',
  analyze: 'ANALYZE — help them read the graph/data: trends (not single points), whether the comparison was controlled, signal vs. noise.',
  conclude: 'CONCLUDE — help them state a claim backed by their evidence and reasoning, and reflect on it.',
};

// Local conversation hook. Replaces usePerformChat: instead of POSTing every turn to the
// STEPS perform/message backend, it keeps the conversation in memory and calls OpenAI/
// Anthropic directly (src/lib/llm.ts). The system prompt is the scientific-method coaching
// framework + the active interactive's UI grounding (observed-activity handling is part of the
// framework prompt itself).

// Setting (tweakable): when true, the tutor's reply to a forwarded log turn renders as a
// normal full bubble; when false it collapses to a one-line "Student action response" row
// with an expand toggle. The log turn itself always stays collapsed as "Student action…".
const SHOW_LOG_MESSAGE_RESPONSE = true;

// TEMPORARY debug setting: when true, forward EVERY log to the tutor as raw JSON, bypassing
// the per-interactive allowlist — except any action containing "mouse" (move/down spam is
// always dropped). Set false to restore allowlist-only forwarding.
const FORWARD_ALL_LOGS = true;

// Repeat-suppression window for NON-allowlisted (navigation/noise) actions: the first occurrence
// of such an action is forwarded, then identical repeats are dropped until this cooldown elapses
// — so re-opening the Setup panel pings the tutor at most once, not every time. Meaningful
// sim-lifecycle events (the per-interactive allowlist, e.g. SimulationStarted) are EXEMPT, so a
// genuine re-run of the experiment always registers.
const REPEAT_SUPPRESS_MS = 60_000;

// Hidden first user turn that elicits the tutor's opening greeting (the interactive's UI
// grounding asks for an encouraging opener). Not shown to the student.
const KICKOFF = `The student has just opened the simulation alongside this chat and has not
said anything yet. Write a SHORT opening — at most two sentences: a quick friendly greeting and
ONE open question inviting them to start exploring. Do NOT list the controls or give step-by-step
instructions.`;

export type TurnKind = 'normal' | 'log' | 'log-reply';

export interface ChatTurn {
  id: string;
  kind: TurnKind;
  sender: 'Student' | 'Tutor';
  /** Display text (full forwarded text for log turns; revealed when expanded). */
  text: string;
  pending?: boolean;
}

// A committed conversation entry. `display: false` entries (e.g. the kickoff) are sent to the
// model for context but never rendered.
interface CommittedTurn {
  id: string;
  role: ChatRole;
  kind: TurnKind;
  text: string;
  display: boolean;
}

interface Params {
  context: InteractiveContext;
}

export interface LlmChat {
  ready: boolean;
  error: string | null;
  turns: ChatTurn[];
  /** Current stage of the soft-linear path (drives the phase indicator); advances forward only. */
  stage: Stage;
  /** One-way latch: true once the student has reached a sound, evidence-backed conclusion. */
  concluded: boolean;
  sendStudentMessage: (text: string) => Promise<void>;
  forwardLog: (log: HarnessLog) => void;
}

let idCounter = 0;
const nextId = () => `t-${Date.now()}-${idCounter++}`;

export function useLlmChat({ context }: Params): LlmChat {
  const [committed, setCommitted] = useState<CommittedTurn[]>([]);
  const committedRef = useRef<CommittedTurn[]>([]);
  const [pending, setPending] = useState<{ id: string; text: string }[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Soft-linear path state, derived from each structured tutor turn.
  const [stage, setStage] = useState<Stage>('design');
  const stageRef = useRef<Stage>('design');
  const [concluded, setConcluded] = useState(false);
  const concludedRef = useRef(false);

  // Resolve once even under StrictMode's double-mount.
  const startedRef = useRef(false);
  const mountedRef = useRef(true);

  // Advance the soft-linear path when the tutor reports the current stage's work is done. The
  // pointer moves FORWARD ONLY; from conclude it loops back to design for a new experiment. A
  // UI/operational turn never advances the path. The conclusion latch is one-way.
  function applyTurnState(turn: TutorTurn) {
    if (turn.stageComplete && turn.turnKind !== 'ui') {
      const i = STAGES.indexOf(stageRef.current);
      const next = STAGES[(i + 1) % STAGES.length]; // wraps conclude -> design (new experiment)
      stageRef.current = next;
      if (mountedRef.current) setStage(next);
    }
    if (turn.conclusionReached && !concludedRef.current) {
      concludedRef.current = true;
      if (mountedRef.current) setConcluded(true);
    }
  }

  const systemBase = useMemo(() => {
    const parts = [COACH_SYSTEM_PROMPT, context.metaPrompt];
    if (context.experimentScaffold) parts.push(context.experimentScaffold);
    return parts.join('\n\n');
  }, [context]);

  // The system prompt for a turn = the static framework + the injected CURRENT STAGE, so the
  // tutor leads the right stage (soft-linear) without us locking anything.
  function systemForTurn(): string {
    const s = stageRef.current;
    return `${systemBase}\n\n## CURRENT STAGE\nYou are currently leading the ${s.toUpperCase()} stage: ${STAGE_DIRECTIVE[s]}\nStay on this stage; advance (stageComplete) only when its work is genuinely done.`;
  }

  function commit(next: CommittedTurn[]) {
    committedRef.current = next;
    if (mountedRef.current) setCommitted(next);
  }

  // The conversation as the provider sees it (system prompt is passed separately), optionally
  // with one more turn appended. Consecutive same-role turns are coalesced into one message:
  // silent observations are stored as user turns with no assistant reply between them, so without
  // coalescing we'd send consecutive user messages (which Anthropic rejects). Merging preserves
  // all the activity context while keeping roles strictly alternating.
  function apiMessages(extra?: ChatMessage): ChatMessage[] {
    const flat: ChatMessage[] = committedRef.current.map((t) => ({
      role: t.role,
      content: t.text,
    }));
    if (extra) flat.push(extra);
    const out: ChatMessage[] = [];
    for (const m of flat) {
      const last = out[out.length - 1];
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else out.push({ ...m });
    }
    return out;
  }

  // --- Serial send queue: one provider request in flight at a time -----------------
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  function enqueue(task: () => Promise<void>): Promise<void> {
    const run = queueRef.current.then(task, task);
    queueRef.current = run.catch(() => undefined); // keep the chain alive past failures
    return run;
  }

  // --- Log forwarding buffer -------------------------------------------------------
  const bufferRef = useRef<string[]>([]);
  const flushScheduledRef = useRef(false);
  const lastSentRef = useRef<Record<string, number>>({});

  useEffect(() => {
    mountedRef.current = true;
    if (!startedRef.current) {
      startedRef.current = true;
      void init();
    }
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function init() {
    try {
      await enqueue(async () => {
        const turn = await runChat({
          system: systemForTurn(),
          messages: [{ role: 'user', content: KICKOFF }],
        });
        applyTurnState(turn);
        commit([
          ...committedRef.current,
          { id: nextId(), role: 'user', kind: 'normal', text: KICKOFF, display: false },
          { id: nextId(), role: 'assistant', kind: 'normal', text: turn.reply, display: true },
        ]);
      });
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      if (mountedRef.current) setReady(true);
    }
  }

  async function sendStudentMessage(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    const pendingId = nextId();
    setError(null);
    if (mountedRef.current) setPending((p) => [...p, { id: pendingId, text: trimmed }]);
    try {
      await enqueue(async () => {
        const messages = apiMessages({ role: 'user', content: trimmed });
        const turn = await runChat({ system: systemForTurn(), messages });
        applyTurnState(turn);
        commit([
          ...committedRef.current,
          { id: nextId(), role: 'user', kind: 'normal', text: trimmed, display: true },
          { id: nextId(), role: 'assistant', kind: 'normal', text: turn.reply, display: true },
        ]);
      });
      if (mountedRef.current) setPending((p) => p.filter((x) => x.id !== pendingId));
    } catch (e) {
      if (mountedRef.current) {
        setPending((p) => p.filter((x) => x.id !== pendingId));
        setError((e as Error).message);
      }
      throw e;
    }
  }

  // --- Forward an interactive log to the tutor -------------------------------------
  function flushBuffer() {
    flushScheduledRef.current = false;
    const lines = bufferRef.current;
    bufferRef.current = [];
    if (lines.length === 0) return;
    const framing =
      'Observed simulation activity (not a student message — acknowledge/track silently, ' +
      'do not treat as plan input):';
    const text = `${framing}\n${lines.map((l) => `- ${l}`).join('\n')}`;
    void enqueue(async () => {
      const messages = apiMessages({ role: 'user', content: text });
      const turn = await runChat({ system: systemForTurn(), messages });
      applyTurnState(turn);
      const spoke = turn.reply.trim().length > 0;
      // The forwarded observation ALWAYS shows as a collapsed "Student action…" row, so it's
      // visible that events are being sent to the tutor. The tutor's REPLY, however, only renders
      // when it actually spoke — a silent observation adds the log row but no empty tutor bubble,
      // keeping the no-nag behavior while restoring event visibility.
      const next: CommittedTurn[] = [
        { id: nextId(), role: 'user', kind: 'log', text, display: true },
      ];
      if (spoke) {
        next.push({
          id: nextId(),
          role: 'assistant',
          kind: SHOW_LOG_MESSAGE_RESPONSE ? 'normal' : 'log-reply',
          text: turn.reply,
          display: true,
        });
      }
      commit([...committedRef.current, ...next]);
    }).catch((e) =>
      console.warn('[simulation-copilot] log forward failed:', (e as Error).message),
    );
  }

  function forwardLog(log: HarnessLog) {
    const action = log.action ?? '';
    const spec = context.logMessages.find((s) => s.action === action);

    let line: string;
    if (FORWARD_ALL_LOGS) {
      // Debug mode: forward everything as raw JSON, except mouse-move/-button spam.
      if (action.toLowerCase().includes('mouse')) return;
      line = JSON.stringify(log);
    } else {
      if (!spec) return; // not allowlisted → drop (keeps the tutor's context clean)
      line = spec.summarize ? spec.summarize(log) : JSON.stringify(log);
    }

    // Throttle: allowlisted (meaningful) actions honor their own debounce but otherwise forward
    // every time — re-running the sim is a real new trial. NON-allowlisted (navigation/noise)
    // actions forward once, then repeats are suppressed for REPEAT_SUPPRESS_MS so opening the
    // Setup panel doesn't nag the tutor on every click.
    const now = Date.now();
    const last = lastSentRef.current[action] ?? 0;
    if (spec) {
      if (spec.debounceMs && last && now - last < spec.debounceMs) return;
    } else if (last && now - last < REPEAT_SUPPRESS_MS) {
      return;
    }
    lastSentRef.current[action] = now;

    bufferRef.current.push(line);
    // Coalesce logs that arrive in the same tick into one turn, then send.
    if (!flushScheduledRef.current) {
      flushScheduledRef.current = true;
      setTimeout(flushBuffer, 0);
    }
  }

  const turns = useMemo<ChatTurn[]>(() => {
    const base: ChatTurn[] = committed
      .filter((t) => t.display)
      .map((t) => ({
        id: t.id,
        kind: t.kind,
        sender: t.role === 'user' ? 'Student' : 'Tutor',
        text: t.text,
      }));
    const pendingTurns: ChatTurn[] = pending.map((p) => ({
      id: p.id,
      kind: 'normal',
      sender: 'Student',
      text: p.text,
      pending: true,
    }));
    return [...base, ...pendingTurns];
  }, [committed, pending]);

  return { ready, error, turns, stage, concluded, sendStudentMessage, forwardLog };
}
