# Simulation Copilot

A single-page app that hosts a Concord Consortium interactive (e.g. **Wildfire
Explorer**) in an iframe and pairs it with an AI **science-inquiry tutor**. As the
student works in the simulation, the harness captures the interactive's log
messages and feeds them to the tutor so it can "see" what the student is doing.

It talks **directly to OpenAI or Anthropic** from the browser and drives the tutor
from a hardcoded coaching framework — there is no backend, login, or course/problem
picker. It boots straight into the harness.

> **Provenance.** This project adapts the **STEPS prompting framework** from
> `steps-tutor-be` (a Stanford-affiliated STEM tutor). STEPS is built for
> closed-form problems with a single numeric answer; this harness reshapes it for
> **simulation-based learning**, where the goal is to get students reasoning through
> the scientific method — designing, executing, and reflecting on experiments. See
> [Design](#design-adapting-steps-for-a-simulation) below for what changed and why.

---

## Design: adapting STEPS for a simulation

STEPS models a **linear pipeline** — Plan → Solve (offline) → Answer-check → Reflect
— that only holds together because it assumes a single numeric answer with an
instructor solution key. Every phase boundary is a document handoff (submit a plan,
submit a solution), and the numeric answer-checking phase (units, orders of
magnitude, extreme values) is dimensional analysis for a number.

A simulation has **no number and no handoff**. The "answer" is a scientific
*explanation*, produced by manipulating the model — not by leaving to do math. So
this harness keeps STEPS' pedagogical spirit (Socratic, phase-aware, info-gated,
hint-escalating) but changes the **content** from problem-solving to empirical
inquiry, while keeping a **soft-linear** version of STEPS' ordered topology.

### The scientific-method path (soft-linear)

The tutor *leads* the student through four stages in order, shown in the top-bar
progress indicator, looping back to Design for each new experiment:

```
        ┌──────────────────────────────────────────────┐
        ▼                                                │
   DESIGN  ──>  EXECUTE  ──>  ANALYZE  ──>  CONCLUDE ─────┘  (new experiment)
 hypothesis,    run trials   read the      claim + evidence
 variables,     in the sim   graph/trends, + reasoning;
 controls,                   controlled?   reflect
 procedure
```

**"Soft-linear"** means the *tutor* drives the sequence — it finishes the current
stage's reasoning before advancing, and gently redirects a student who wanders ahead
back to the current stage — but the **simulation itself is never locked**. The
linearity lives in the conversation, not in disabled controls. This recovers most of
STEPS' metacognitive forcing function (forced order, active prompting cadence, stage
completion gating the advance) at little UX cost, and is reversible toward hard gating
later. We chose it after a stint with a fully fluid "hopscotch any stage" model, which
weakened the metacognitive engine too much.

The advance is one-directional: the harness owns a `currentStage` pointer that moves
forward only when the tutor signals the current stage is complete (`stageComplete`),
and wraps from Conclude back to Design for the next experiment. The current stage is
injected into the system prompt each turn so the model knows which stage to lead.

How STEPS phases map onto the path:

| STEPS phase | This harness | Note |
|---|---|---|
| Planning (6 sub-phases) | **Design** | Ported nearly intact, reframed as experimental design. "Required information" sharpens into *variables* (independent / dependent / controlled). |
| Solution (offline, AI silent) | **Execute** | Inverted: the sim *is* the workspace, so the tutor stays present and watches via forwarded logs. |
| Answer-checking (numeric) | **Analyze** | Same intent ("help you validate your own work, never confirm correctness"), different content: evidence, controlled comparison, trend vs. point, signal vs. noise. |
| Reflection (vs. solution key) | **Conclude** | Structurally ported, but there is no instructor solution key (see [SME responsibility](#the-sme-responsibility-sound-conclusions)). |

### Core principle — *rigor is mandatory to win, but never mandatory to play*

The harness **never blocks the student.** The simulation is theirs to explore at
any moment; the tutor will not refuse help, hide the interface, or disable controls
until a student "finishes planning." Soft-linear means the tutor *leads the
conversation* in order — not that the sim is gated. When a student jumps ahead (mashes
Start while the tutor is still on Design), the tutor steers them back to the current
stage's question rather than just following along.

Rigor is gated at the **reward**, not the controls. The tutor only recognizes (and
celebrates) a *sound, evidence-backed conclusion* — a claim supported by a controlled
comparison the student actually ran and justified by the data they observed. So a
student who mashes Start and declares "grass burns faster!" does not earn the star;
the tutor responds, "interesting — what did you hold constant, and what in the graph
tells you that?" **Rigor is mandatory to win, but never mandatory to play.**

Redirection is **steering, not a wall**: gentle nudges keep the student on the current
stage, escalating in firmness if they keep skipping, but never a lockout.

### Two kinds of questions: helpful manual vs. Socratic coach

The tutor discriminates between operating the interface and doing science:

- **UI / operational** ("How do I change the vegetation?") → answered **plainly**,
  like a friendly manual. Getting unstuck on the controls is not the thinking we are
  protecting, so there is no Socratic withholding and no hint escalation.
- **Scientific / design** ("How do I test whether wind speed matters?") → **coached
  Socratically**. The tutor never hands over the experimental design or the
  explanation; it guides the student to it.

Hint escalation (3 attempts, escalating hints) applies **only to scientific
questions**. After three honest attempts the tutor points to the *next question to
investigate in the sim* ("try two runs that differ only in wind speed") — it reveals
the next thing to **try**, never the finding itself.

### Structured output, stage tracking, and the celebration

Every turn is returned via provider **tool/function calling** (Anthropic `tool_use`
/ OpenAI function calling), so the model emits machine-readable state alongside its
reply: `{ reply, turnKind, stage, stageComplete, conclusionReached }`.

- `stage` reports which stage the turn addresses (normally the current one); the
  top-bar timeline highlights the current stage and checks off completed ones.
- `stageComplete` is the **advance signal**: when true (and not a UI turn), the
  harness moves `currentStage` forward one stage (wrapping Conclude → Design). The
  harness owns the pointer, so it only ever moves forward — the model can't yank the
  student backward.
- `turnKind` (`ui` / `scientific` / `observation`) implements the question split, and
  guards the advance: a UI/operational turn never completes a stage.
- `conclusionReached` is a **one-way latch**. When it first flips true, the Conclude
  stage earns a persistent gold star and a celebratory banner appears. The chat stays
  open — the student is encouraged to keep experimenting.

### The SME responsibility: "sound conclusions"

STEPS reflection compares against an instructor solution key; this harness has none,
so the model judges whether a conclusion is "sound." **Authoring the per-interactive
definition of a sound, evidence-backed conclusion is the responsibility of an
education subject-matter expert (SME).** What ships here — the model's general
judgment plus a starting `experimentScaffold` per interactive — is a *placeholder*,
not an authoritative rubric. It is the primary lever for hardening against "false
gold stars" (celebrating weak reasoning).

### Honest trade-offs

- **Forcing function, partially recovered.** STEPS' *hard* gates physically prevent
  progress until a phase is done. Soft-linear recovers the ordered sequence and
  stage-completion gating *in the conversation* (the tutor leads and won't advance
  early), but since the sim is never locked, a determined student can still click
  ahead while the tutor redirects. It is stronger than fluid hopscotch, softer than
  hard gating — and reversible toward the latter.
- **No ground truth.** Without a solution key, "sound" is model judgment — hence the
  SME responsibility above.
- **Stage signal depends on the model.** The advance fires on the model's
  `stageComplete` judgment; the forward-only, UI-neutral pointer keeps it stable, but
  the bar for "this stage is done" is the model's call. The north star is keeping
  students engaged in experimental design and data interpretation.

---

## How it works

```
App.tsx ──> resolveInteractive(?interactive=, default "wildfire-explorer")
        └─> Harness
              ├─ PhaseIndicator (top bar: Design/Execute/Analyze/Conclude)
              ├─ IframeRuntime (the interactive)  ──log events──┐
              ├─ useLlmChat  ──messages[]──> llm.ts ──> Anthropic / OpenAI
              │     (forward-only stage + conclusion latch)      │
              └─ Chat (sidebar) + conclusion celebration         │
                                                                 v
                                            forwarded as "observed activity" turns
```

- **`src/framework.ts`** — `COACH_SYSTEM_PROMPT`: the scientific-method coaching
  framework (the STEPS adaptation). Provider- and interactive-agnostic.
- **`src/lib/llm.ts`** — provider adapter. `runChat({ system, messages })` switches
  on `VITE_LLM_PROVIDER` and returns a **structured** `{ reply, turnKind, stage,
  stageComplete, conclusionReached }` via tool/function calling (browser-direct,
  `dangerouslyAllowBrowser`).
- **`src/lib/useLlmChat.ts`** — keeps the conversation in memory, calls the provider
  each turn through a serial send queue, forwards interactive logs as
  observed-activity turns, injects the current stage into the system prompt, and
  advances the forward-only `currentStage` (and one-way `concluded` latch) from each
  structured turn.
- **`src/components/PhaseIndicator.tsx`** — the four-stage top-bar progress timeline
  (completed stages checked, current highlighted); gold star on Conclude when
  `concluded`.
- **`src/components/Harness.tsx`** — 75/25 layout; fires the conclusion celebration
  on the rising edge of `concluded`.
- **`src/interactives/wildfire-explorer.ts`** — the interactive's UI grounding
  (`metaPrompt`), its `experimentScaffold` (variables / fair-test guidance / pitfalls
  / starting "sound conclusion" definition), and the log-message allowlist.

The system prompt sent to the model is: the coaching framework + the interactive's UI
grounding + its experiment scaffold.

## Setup

Requires Node 18+.

```bash
npm install
cp .env.example .env   # then fill in your key
npm run dev
```

Open the dev server URL. The harness defaults to `wildfire-explorer`; host a
different registered interactive with `?interactive=<key>`.

## Configuration (`.env`)

| Variable | Purpose | Default |
|---|---|---|
| `VITE_LLM_PROVIDER` | `anthropic` or `openai` | `anthropic` |
| `VITE_ANTHROPIC_API_KEY` | Anthropic API key | — |
| `VITE_ANTHROPIC_MODEL` | Anthropic model id | `claude-opus-4-5` |
| `VITE_OPENAI_API_KEY` | OpenAI API key | — |
| `VITE_OPENAI_MODEL` | OpenAI model id | `gpt-5.5` |

To switch providers, set `VITE_LLM_PROVIDER` and provide the matching key. Both
providers must support tool/function calling (the harness forces a tool call to get
structured turns).

## Security

This is a **browser-direct** integration: the selected provider's API key is bundled
into the client at build time. That is fine for local/internal demos, but **do not
deploy this publicly with a real key** — anyone could read it from the shipped
bundle. `.env` is gitignored so keys are never committed; rotate any key that has
been shared. For production, put the provider call behind a small backend proxy that
holds the key server-side.

## Adding an interactive

Register it in `src/interactives/registry.ts` with a runnable `url` and a context
object:

- `name`, `description` — shown in the UI / sent to the model.
- `metaPrompt` — the UI grounding: what the interactive is and what the student can
  do in it.
- `experimentScaffold` *(optional but recommended)* — the experimental-design
  grounding: investigable questions, the variables a student can change / measure /
  control, what a fair test looks like, common design pitfalls, and a starting
  definition of a sound conclusion. **The authoritative "sound conclusion" rubric is
  an education SME's job** — what you write here is a starting scaffold.
- `logMessages` — the allowlist of log actions to forward (with optional `summarize`
  / `debounceMs`).

Then load it with `?interactive=<key>`.
