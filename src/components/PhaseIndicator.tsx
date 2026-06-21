import type { Stage } from '../lib/llm';

// The four-stage scientific-method progress timeline shown in the harness top bar. It reflects
// the soft-linear path the tutor leads (`stage`): the current stage is highlighted, stages the
// student has already completed are checked, and stages still ahead are dimmed. Once a sound,
// evidence-backed conclusion is reached (`concluded`), the Conclude stage earns a gold star — the
// persistent signal that the rigor bar was cleared.

const STAGES: { key: Stage; label: string }[] = [
  { key: 'design', label: 'Design' },
  { key: 'execute', label: 'Execute' },
  { key: 'analyze', label: 'Analyze' },
  { key: 'conclude', label: 'Conclude' },
];

interface Props {
  stage: Stage;
  concluded: boolean;
}

export function PhaseIndicator({ stage, concluded }: Props) {
  const currentIndex = STAGES.findIndex((s) => s.key === stage);
  return (
    <div className="lenses" aria-label="Scientific-method progress">
      {STAGES.map((s, i) => {
        const active = i === currentIndex;
        const done = i < currentIndex;
        const starred = s.key === 'conclude' && concluded;
        const cls = `lens${active ? ' lens-active' : ''}${done ? ' lens-done' : ''}${starred ? ' lens-starred' : ''}`;
        return (
          <div className="lens-node" key={s.key}>
            {i > 0 && <span className={`lens-line${i <= currentIndex ? ' lens-line-done' : ''}`} />}
            <div className={cls} title={s.label}>
              <span className="lens-dot">{starred ? '★' : done ? '✓' : ''}</span>
              <span className="lens-label">{s.label}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
