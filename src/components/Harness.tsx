import { useEffect, useRef, useState } from 'react';
import type { ResolvedInteractive } from '../lib/url';
import { useLlmChat } from '../lib/useLlmChat';
import { LLM_LABEL } from '../lib/llm';
import { IframeRuntime } from './IframeRuntime';
import { Chat } from './Sidebar/Chat';
import { PhaseIndicator } from './PhaseIndicator';

interface Props {
  interactive: ResolvedInteractive;
}

// Main screen: iframe left (75%), tutor sidebar right (25%). The tutor runs on a direct
// OpenAI/Anthropic conversation (useLlmChat) driven by the scientific-method coaching framework,
// with the interactive's log messages forwarded into that conversation. The top bar shows the
// four-lens phase indicator; the sidebar celebrates a sound, evidence-backed conclusion.
export function Harness({ interactive }: Props) {
  const chat = useLlmChat({ context: interactive.context });
  // Latest interactiveState, kept for an optional snapshot; unused for now.
  const interactiveStateRef = useRef<unknown>(null);

  // Fire the celebration on the rising edge of `concluded`; it stays dismissible while the
  // gold star on the indicator remains the persistent signal. Rigor is gated here, at the
  // reward — never at the simulation controls.
  const [celebrate, setCelebrate] = useState(false);
  const prevConcluded = useRef(false);
  useEffect(() => {
    if (chat.concluded && !prevConcluded.current) setCelebrate(true);
    prevConcluded.current = chat.concluded;
  }, [chat.concluded]);

  return (
    <div className="harness">
      <header className="bar">
        <strong className="chat-title">{interactive.context.name}</strong>
        <PhaseIndicator stage={chat.stage} concluded={chat.concluded} />
        <span className="tag">{LLM_LABEL}</span>
      </header>

      <div className="harness-main">
        <div className="harness-left">
          <IframeRuntime
            interactiveKey={interactive.key}
            url={interactive.url}
            onLog={(logData) =>
              chat.forwardLog({
                interactiveKey: interactive.key,
                action: logData.action,
                value: logData.value,
                data: logData.data,
                receivedAt: new Date().toISOString(),
              })
            }
            onInteractiveState={(state) => {
              interactiveStateRef.current = state;
            }}
          />
        </div>

        <aside className="sidebar">
          {celebrate && (
            <div className="conclusion-banner" role="status">
              <span className="cb-star">★</span>
              <div className="cb-text">
                <strong>Sound conclusion reached!</strong>
                <span>
                  Your claim is backed by evidence from a fair test. Keep experimenting if you
                  like — try a new variable.
                </span>
              </div>
              <button
                className="cb-dismiss"
                onClick={() => setCelebrate(false)}
                aria-label="Dismiss"
              >
                ×
              </button>
            </div>
          )}
          <Chat chat={chat} />
        </aside>
      </div>
    </div>
  );
}
