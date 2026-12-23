import type { ReactNode } from 'react';
import { CalendarDays, LayoutDashboard, Menu, MessageCircleQuestionMark, Sunrise } from 'lucide-react';
import { t } from '../lib/i18n';
import type { View } from './Sidebar';

interface Props {
  view: View;
  onNavigate: (view: View) => void;
  /** Opens the sidebar, which has everything else. */
  onMenu: () => void;
}

/** Tab bar at the bottom of narrow windows, where the sidebar is hidden. */
export function MobileNav({ view, onNavigate, onMenu }: Props) {
  return (
    <nav className="grid shrink-0 grid-cols-5 border-t border-line bg-sidebar md:hidden">
      <Tab icon={<Sunrise size={20} />} label={t('Today')} active={view.kind === 'focus'} onClick={() => onNavigate({ kind: 'focus' })} />
      <Tab icon={<LayoutDashboard size={20} />} label={t('Dashboard')} active={view.kind === 'dashboard'} onClick={() => onNavigate({ kind: 'dashboard' })} />
      <Tab icon={<CalendarDays size={20} />} label={t('Calendar')} active={view.kind === 'calendar'} onClick={() => onNavigate({ kind: 'calendar' })} />
      <Tab icon={<MessageCircleQuestionMark size={20} />} label={t('Ask')} active={view.kind === 'ask'} onClick={() => onNavigate({ kind: 'ask' })} />
      <Tab icon={<Menu size={20} />} label={t('More')} active={!['focus', 'dashboard', 'calendar', 'ask'].includes(view.kind)} onClick={onMenu} />
    </nav>
  );
}

function Tab({ icon, label, active, onClick }: { icon: ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? 'page' : undefined}
      className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${active ? 'font-medium text-accent' : 'text-muted'}`}>
      {icon}
      {label}
    </button>
  );
}
