import type { ReactNode } from 'react';
import { Sloth, type SlothPose } from './Sloth';

/** A quiet place with nothing in it yet: the sloth, one sentence, maybe a button. */
export function EmptyState({ pose, text, children }: { pose: SlothPose; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <Sloth pose={pose} size={130} />
      <p className="mt-3 max-w-sm text-sm text-muted">{text}</p>
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
