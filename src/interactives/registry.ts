import type { HarnessLog } from '../lib/types';
import { wildfireExplorerContext } from './wildfire-explorer';

/** Turn a matched log into a short natural-language line for the tutor. */
export interface LogMessageSpec {
  /** Matches against the interactive's log `action` (SPEC §6.2). */
  action: string;
  /**
   * Turn a matched log into a short line for the tutor. Optional — if omitted, the
   * raw log JSON is forwarded as-is.
   */
  summarize?: (log: HarnessLog) => string;
  /** Optional throttle/dedupe hint (only forward the latest per N ms). */
  debounceMs?: number;
}

export interface InteractiveContext {
  /** Human-readable name shown in the harness UI and sent to the LLM. */
  name: string;
  /** One-paragraph description of the interactive for the LLM. */
  description: string;
  /**
   * Meta-prompt — free-form string describing what the interactive is and what the student can
   * do in it (its UI grounding). Appended to the coaching framework system prompt.
   */
  metaPrompt: string;
  /**
   * Experimental-design scaffolding for THIS interactive: the subject-matter grounding the
   * scientific-method coach needs — the kinds of questions it supports, which variables the
   * student can change / measure / control, common design pitfalls, and what a sound conclusion
   * looks like. Appended to the framework prompt after the UI grounding. Optional: interactives
   * without it still run on the generic framework.
   *
   * NOTE: the per-interactive definition of a "sound, evidence-backed conclusion" is properly
   * the responsibility of an education subject-matter expert (see README). What ships here is a
   * reasonable starting scaffold, not an authoritative rubric.
   */
  experimentScaffold?: string;
  /** Which log messages to forward, and how to describe each (SPEC §8.2). */
  logMessages: LogMessageSpec[];
}

export const INTERACTIVES: Record<
  string,
  { url: string; context: InteractiveContext }
> = {
  'wildfire-explorer': {
    url: 'https://wildfire.concord.org/branch/master/index.html?preset=plainsTwoZone&terrainEditable=true',
    context: wildfireExplorerContext,
  },
};

export type InteractiveKey = keyof typeof INTERACTIVES;
