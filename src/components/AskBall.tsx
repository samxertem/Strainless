import type { ReactNode } from 'react';
import { MessageCircleQuestionMark, X } from 'lucide-react';
import { t } from '../lib/i18n';
import { SlothFace, slothHidden } from './Sloth';

interface Props {
  open: boolean;
  onToggle: () => void;
  /** The conversation, shown in a small window above the button. */
  children: ReactNode;
}

/** Ask from any page. Faded until the pointer is near, so it doesn't pull attention away from the page. */
export function AskBall({ open, onToggle, children }: Props) {
  return (
    <div className="max-md:hidden">
      {open && (
        <section aria-label={t('Ask')} className="absolute right-5 bottom-20 z-30 h-[560px] max-h-[calc(100%-6.5rem)] w-[380px] max-w-[calc(100%-2.5rem)] overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl">
          {children}
        </section>
      )}
      <button type="button" onClick={onToggle} title={open ? t('Close') : t('Ask')} aria-label={open ? t('Close') : t('Ask')} aria-expanded={open}
        className={`absolute right-5 bottom-5 z-30 grid size-12 place-items-center rounded-full border border-line bg-surface text-accent outline-none transition duration-200 ${
          open ? 'shadow-md' : 'ask-ball'}`}>
        {open ? <X size={18} /> : slothHidden() ? <MessageCircleQuestionMark size={20} /> : <SlothFace size={36} />}
      </button>
    </div>
  );
}
