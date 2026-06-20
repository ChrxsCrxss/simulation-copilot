import type { Focus } from '../lib/llm';

// The four-lens scientific-method indicator shown in the harness top bar. It reflects which lens
// the tutor is currently coaching (`focus`) — NOT a locked pipeline. The lenses form a loop the
// student hopscotches through, so we highlight the active lens rather than marking earlier ones
// "done". Once a sound, evidence-backed conclusion is reached (`concluded`), the Conclude lens
// earns a gold star — the persistent signal that the rigor bar was cleared.

const LENSES: { key: Focus; label: string }[] = [
  { key: 'design', label: 'Design' },
  { key: 'execute', label: 'Execute' },
  { key: 'analyze', label: 'Analyze' },
  { key: 'conclude', label: 'Conclude' },
];

interface Props {
  focus: Focus;
  concluded: boolean;
}

export function PhaseIndicator({ focus, concluded }: Props) {
  return (
    <div className="lenses" aria-label="Scientific-method progress">
      {LENSES.map((lens, i) => {
        const active = lens.key === focus;
        const starred = lens.key === 'conclude' && concluded;
        return (
          <div className="lens-node" key={lens.key}>
            {i > 0 && <span className="lens-line" />}
            <div
              className={`lens${active ? ' lens-active' : ''}${starred ? ' lens-starred' : ''}`}
              title={lens.label}
            >
              <span className="lens-dot">{starred ? '★' : ''}</span>
              <span className="lens-label">{lens.label}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
