import {
  Activity, ArrowLeft, ArrowUpRight, AudioLines, Check, ChevronDown, ChevronRight,
  CircleAlert, CircleHelp, CircleUserRound, Clock3, Database, Eye, EyeOff, FileText,
  FolderOpen, Globe, Info, Landmark, LayoutDashboard, ListChecks, LoaderCircle, LogOut, PanelLeftClose,
  PanelLeftOpen, Plus, RefreshCw, Search, ShieldCheck, Upload, UsersRound, Workflow, X,
} from 'lucide-react';
import styles from './admin-icon.module.css';

const icons = {
  activity: Activity, back: ArrowLeft, arrow: ArrowUpRight, audio: AudioLines,
  check: Check, chevron: ChevronRight, dropdown: ChevronDown, alert: CircleAlert,
  help: CircleHelp, account: CircleUserRound, clock: Clock3, storage: Database,
  eye: Eye, 'eye-off': EyeOff, document: FileText, folder: FolderOpen, globe: Globe,
  heritage: Landmark, dashboard: LayoutDashboard, review: ListChecks, logout: LogOut,
  collapse: PanelLeftClose, expand: PanelLeftOpen, plus: Plus, refresh: RefreshCw,
  search: Search, roles: ShieldCheck, upload: Upload, members: UsersRound, ingestion: Workflow,
  info: Info, loading: LoaderCircle, close: X,
};

export type AdminIconName = keyof typeof icons;

/** Decorative icons inherit their control's color. Name icon-only controls on the button. */
export function AdminIcon({ name, size = 20, className = '' }: {
  name: AdminIconName; size?: number; className?: string;
}) {
  const Icon = icons[name];
  return <Icon size={size} className={`${styles.icon} ${className}`} aria-hidden="true" focusable="false" />;
}
