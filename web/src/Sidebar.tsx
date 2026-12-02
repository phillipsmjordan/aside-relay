import { parseProjects } from './responses';
import { APP_NAME } from './brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { motion, useReducedMotion } from 'motion/react';
import { Virtuoso } from 'react-virtuoso';
import { ArrowDownUp, CalendarClock, Check, ChevronDown, ChevronRight, Ellipsis, EyeOff, Grid2X2, List, Pin, Plus, Search, Settings2, X } from 'lucide-react';
import type { ChatSession, SessionSettings, UseChat } from './types';
import type { SessionMenuTarget } from './SessionMenu';
import { tokens } from './tokens.stylex';
import { DEFAULT_RECENT_CHAT_LIMIT, ICON_STROKE, SESSION_CHANGE_EVENT, BrowserIcon, IconButton, styles as ui } from './ui';
import { Button } from './Button';
import { projectSections } from './sidebarSections';
import { routinesBySession } from './routines';
import { PopoverMenu } from './PopoverMenu';
import { NO_PROJECT_ID, STATUS_FILTERS, filterLabel, nativeQueryKey, nativeSessionsUrl, pinnedVisible, toggleValue } from './sidebarFilters';
import { useAutoRefresh } from './useAutoRefresh';

const NATIVE_PAGE_SIZE = 50;
const SHOW_PINNED_KEY = 'aside-relay:show-pinned';
const NATIVE_REFRESH_INTERVAL_MS = 5_000;
type Project = { id: string; name: string };
type SidebarSession = ChatSession & { archived?: boolean; projectId?: string; statusLabel?: string; suspensionKind?: string };
type SidebarRow = { kind: 'heading'; group: string } | { kind: 'session'; session: SidebarSession } | { kind: 'more' };

export function Sidebar({ chat, isDrawer, onClose, onNew, onNewIncognito, onOpen, onSettings, onBrowser, onMenu }: {
  chat: UseChat; isDrawer?: boolean; onClose?: () => void; onNew: (projectId?: string) => void; onNewIncognito?: () => void; onOpen: (id: string) => void; onSettings: () => void; onBrowser: () => void; onMenu: (target: SessionMenuTarget) => void;
}) {
  const shouldReduceMotion = useReducedMotion();
  const [isShowingAll, setShowingAll] = useState(false);
  const [recentLimit, setRecentLimit] = useState(DEFAULT_RECENT_CHAT_LIMIT);
  useEffect(() => {
    if (!chat.isReady || chat.authError) return;
    const controller = new AbortController();
    let generation = 0;
    async function refreshPreference() {
      const currentGeneration = ++generation;
      try {
        const response = await chat.request('/api/native/workspace/preferences', { signal: controller.signal });
        const value: unknown = await response.json();
        const preference = typeof value === 'object' && value !== null ? Reflect.get(value, 'sidebarRecentChatLimit') : undefined;
        const limit = typeof preference === 'string' ? Number(preference) : preference;
        if (currentGeneration === generation && typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= 50) setRecentLimit(limit);
      } catch { /* Preserve the last known preference while disconnected. */ }
    }
    void refreshPreference();
    window.addEventListener('aside:preferences-changed', refreshPreference);
    return () => { controller.abort(); window.removeEventListener('aside:preferences-changed', refreshPreference); };
  }, [chat.request, chat.isReady, chat.authError]);
  const [view, setView] = useState<'active' | 'archived'>('active');
  const [layout, setLayout] = useState<'list' | 'card'>('list');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [showPinned, setShowPinned] = useState(() => { try { return localStorage.getItem(SHOW_PINNED_KEY) !== '0'; } catch { return true; } });
  const [routineCounts, setRoutineCounts] = useState<Map<string, { total: number; active: number }>>(new Map());
  // Which filter checklist is open, and the button it hangs from.
  const [filterMenu, setFilterMenu] = useState<{ kind: 'project' | 'status'; anchor: HTMLElement }>();
  const [nativeSessions, setNativeSessions] = useState<SidebarSession[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoadingNative, setLoadingNative] = useState(false);
  const [isLoadingMoreNative, setLoadingMoreNative] = useState(false);
  const [nativeError, setNativeError] = useState(false);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const chatSessionsRef = useRef(chat.sessions);
  const nativeSessionsRef = useRef(nativeSessions);
  const pendingSettingsRef = useRef(new Map<string, SessionSettings>());
  const nativeQueryRef = useRef('');
  const activeQueryRef = useRef('');
  const loadMoreControllerRef = useRef<AbortController | undefined>(undefined);
  chatSessionsRef.current = chat.sessions;
  nativeSessionsRef.current = nativeSessions;
  const activeQuery = nativeQueryKey({ view, sort, projectIds, statuses, query: chat.searchQuery });
  activeQueryRef.current = activeQuery;
  const isExpanded = isShowingAll || !!chat.searchQuery.trim();
  const pinnedSessions = chat.sessions.filter(session => !session.archived && session.isPinned);
  const recentSessions = chat.sessions.filter(session => !session.archived && !session.isPinned);
  const chatSessionsRevision = chat.sessions.map(session => `${session.id}:${session.status}:${Number(session.unread)}:${session.mtime}`).join('|');
  const loadNative = useCallback(async (signal: AbortSignal) => {
    if (!isExpanded) return;
    setLoadingNative(true); setNativeError(false);
    try {
      const queryKey = activeQuery;
      const targetCount = nativeQueryRef.current === queryKey ? Math.max(NATIVE_PAGE_SIZE, nativeSessionsRef.current.length) : NATIVE_PAGE_SIZE;
      nativeQueryRef.current = queryKey;
      let cursor = 0; let next: number | null = 0; const items: SidebarSession[] = [];
      while (next != null && items.length < targetCount) {
        const limit = Math.min(200, targetCount - items.length);
        const response = await chat.request(nativeSessionsUrl({ view, sort, projectIds, statuses, query: chat.searchQuery, cursor, limit }), { cache: 'no-store', signal });
        const result = readNativePage(await response.json(), view === 'archived');
        items.push(...result.items); next = result.nextCursor; cursor = result.nextCursor ?? cursor;
      }
      if (!signal.aborted) { setNativeSessions(items.map(item => ({ ...item, ...pendingSettingsRef.current.get(item.id) }))); setNextCursor(next); }
    } catch {
      if (signal.aborted) return;
      const canUseFallback = view === 'active' && !projectIds.length && !statuses.length && !chat.searchQuery.trim();
      setNativeError(!canUseFallback);
      setNativeSessions(canUseFallback ? chatSessionsRef.current : []);
      setNextCursor(null);
    } finally { if (!signal.aborted) setLoadingNative(false); }
  }, [activeQuery, chat.request, chat.searchQuery, chatSessionsRevision, isExpanded, projectIds, refreshRevision, sort, statuses, view]);
  useAutoRefresh(loadNative, NATIVE_REFRESH_INTERVAL_MS, isExpanded);
  useEffect(() => {
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = undefined;
    setLoadingMoreNative(false);
  }, [activeQuery]);
  useEffect(() => () => loadMoreControllerRef.current?.abort(), []);
  useEffect(() => {
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent) {
        const detail: unknown = event.detail;
        if (typeof detail === 'object' && detail !== null && 'id' in detail && typeof detail.id === 'string' && 'settings' in detail && typeof detail.settings === 'object' && detail.settings !== null) {
          const value = detail.settings;
          const settings: SessionSettings = {
            ...('title' in value && typeof value.title === 'string' ? { title: value.title } : {}),
            ...('isPinned' in value && typeof value.isPinned === 'boolean' ? { isPinned: value.isPinned } : {}),
            ...('unread' in value && typeof value.unread === 'boolean' ? { unread: value.unread } : {}),
            ...('archived' in value && typeof value.archived === 'boolean' ? { archived: value.archived } : {}),
          };
          if ('isPending' in detail && detail.isPending === true) pendingSettingsRef.current.set(detail.id, { ...pendingSettingsRef.current.get(detail.id), ...settings });
          else pendingSettingsRef.current.delete(detail.id);
          setNativeSessions(current => current.map(session => session.id === detail.id ? { ...session, ...settings } : session));
        }
      }
      setRefreshRevision(current => current + 1);
    };
    window.addEventListener(SESSION_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(SESSION_CHANGE_EVENT, refresh);
  }, []);
  useEffect(() => {
    if (!chat.isReady || chat.authError) return;
    const controller = new AbortController();
    void chat.request('/api/native/workspace/routines', { cache: 'no-store', signal: controller.signal })
      .then(response => response.json())
      .then(value => { if (!controller.signal.aborted) setRoutineCounts(routinesBySession(value)); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [chat.request, chat.isReady, chat.authError, refreshRevision]);
  useEffect(() => {
    const controller = new AbortController();
    void chat.request('/api/native/projects', { cache: 'no-store', signal: controller.signal }).then(response => response.json()).then(value => { if (!controller.signal.aborted) setProjects(parseProjects(value).filter(project => !project.archivedAt)); }).catch(() => undefined);
    return () => controller.abort();
  }, [chat.request]);
  const visibleSessions: SidebarSession[] = isExpanded
    ? nativeSessions.filter(session => !!session.archived === (view === 'archived') && pinnedVisible(session, showPinned))
    : [...pinnedSessions.filter(session => pinnedVisible(session, showPinned)), ...recentSessions.filter(session => pinnedVisible(session, showPinned)).slice(0, recentLimit)];
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const hasLongPressed = useRef(false);
  useEffect(() => cancelPress, []);
  function cancelPress() { if (press.current) clearTimeout(press.current.timer); press.current = undefined; }
  async function loadMoreNative() {
    if (nextCursor == null || isLoadingMoreNative) return;
    const queryKey = activeQuery;
    const controller = new AbortController();
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = controller;
    setLoadingMoreNative(true);
    try {
      const response = await chat.request(nativeSessionsUrl({ view, sort, projectIds, statuses, query: chat.searchQuery, cursor: nextCursor, limit: NATIVE_PAGE_SIZE }), { cache: 'no-store', signal: controller.signal });
      const result = readNativePage(await response.json(), view === 'archived');
      if (controller.signal.aborted || activeQueryRef.current !== queryKey) return;
      setNativeSessions(current => [...current, ...result.items.filter(item => !current.some(existing => existing.id === item.id)).map(item => ({ ...item, ...pendingSettingsRef.current.get(item.id) }))]);
      setNextCursor(result.nextCursor);
    } catch { if (!controller.signal.aborted && activeQueryRef.current === queryKey) setNativeError(true); }
    finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = undefined;
        setLoadingMoreNative(false);
      }
    }
  }
  function targetFor(element: EventTarget) {
    if (!(element instanceof Element)) return;
    const anchor = element.closest<HTMLElement>('button[data-session-id]');
    const session = visibleSessions.find(session => session.id === anchor?.dataset.sessionId);
    return anchor && session ? { id: session.id, title: session.title, anchor, archived: session.archived, projectId: session.projectId, unread: session.unread, status: session.status } : undefined;
  }
  const rows: SidebarRow[] = projectSections(visibleSessions, projects, sort, view === 'active').flatMap(section => [
    { kind: 'heading' as const, group: section.title },
    ...section.sessions.map(session => ({ kind: 'session' as const, session })),
  ]);
  if (isExpanded && (nextCursor != null || isLoadingMoreNative)) rows.push({ kind: 'more' });
  const projectNames = new Map<string, string>([[NO_PROJECT_ID, 'No project'], ...projects.map(project => [project.id, project.name] as [string, string])]);
  const statusNames = new Map(STATUS_FILTERS.map(status => [status.id, status.label]));
  return <aside {...stylex.props(styles.sidebar)} aria-label="Conversations" onPointerDown={event => {
    cancelPress(); hasLongPressed.current = false;
    if (event.button !== 0 || !event.isPrimary) return;
    const target = targetFor(event.target); if (!target) return;
    const { clientX: x, clientY: y } = event;
    press.current = { x, y, timer: setTimeout(() => { hasLongPressed.current = true; window.getSelection()?.removeAllRanges(); onMenu({ ...target, point: { x, y } }); cancelPress(); }, 500) };
  }} onPointerMove={event => { if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 8) cancelPress(); }} onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerLeave={cancelPress} onClickCapture={event => { if (hasLongPressed.current) { event.preventDefault(); event.stopPropagation(); hasLongPressed.current = false; } }} onContextMenu={event => {
    const target = targetFor(event.target); if (!target) return;
    event.preventDefault(); cancelPress(); hasLongPressed.current = true; onMenu({ ...target, point: { x: event.clientX, y: event.clientY } });
  }} onKeyDown={event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const target = targetFor(event.target); if (!target) return;
    event.preventDefault(); onMenu(target);
  }}>
    <div {...stylex.props(styles.top)}><span {...stylex.props(styles.brand)}><img src="/icons/mark.svg" width={24} height={24} alt="" aria-hidden="true" />{APP_NAME}</span>{isDrawer && <IconButton label="Close conversations" onClick={onClose}><X size={22} strokeWidth={ICON_STROKE} /></IconButton>}</div>
    <div {...stylex.props(styles.newChatRow)}><button {...stylex.props(styles.newChat)} onClick={() => onNew(projectIds.length === 1 && projectIds[0] !== NO_PROJECT_ID ? projectIds[0] : undefined)}><Plus size={20} strokeWidth={ICON_STROKE} />New chat</button>{onNewIncognito && <IconButton label="New incognito chat" onClick={onNewIncognito}><EyeOff size={19} strokeWidth={ICON_STROKE} /></IconButton>}</div>
    <div {...stylex.props(styles.search)}><Search size={17} strokeWidth={ICON_STROKE} /><input aria-label="Search conversations" placeholder="Search" value={chat.searchQuery} onChange={event => chat.setSearchQuery(event.target.value)} {...stylex.props(styles.searchInput)} />{chat.searchQuery && <button {...stylex.props(styles.clear)} aria-label="Clear search" onClick={() => chat.setSearchQuery('')}><X size={16} /></button>}</div>
    {isShowingAll && <div {...stylex.props(styles.controls)}>
      <div {...stylex.props(styles.segment)}><button type="button" aria-pressed={view === 'active'} {...stylex.props(styles.control, view === 'active' && styles.activeControl)} onClick={() => setView('active')}>Chats</button><button type="button" aria-pressed={view === 'archived'} {...stylex.props(styles.control, view === 'archived' && styles.activeControl)} onClick={() => setView('archived')}><span>Archive</span></button></div>
      <IconButton label={sort === 'newest' ? 'Newest first' : 'Oldest first'} onClick={() => setSort(current => current === 'newest' ? 'oldest' : 'newest')}><ArrowDownUp size={17} strokeWidth={ICON_STROKE} /></IconButton>
      <IconButton label={layout === 'list' ? 'Card view' : 'List view'} onClick={() => setLayout(current => current === 'list' ? 'card' : 'list')}>{layout === 'list' ? <Grid2X2 size={17} strokeWidth={ICON_STROKE} /> : <List size={17} strokeWidth={ICON_STROKE} />}</IconButton>
      <div {...stylex.props(styles.filterBreak)} />
      <button type="button" aria-label="Filter by project" aria-haspopup="menu" aria-expanded={filterMenu?.kind === 'project'} {...stylex.props(styles.projectFilter, styles.filterButton, projectIds.length > 0 && styles.filterActive)} onClick={event => setFilterMenu({ kind: 'project', anchor: event.currentTarget })}><span {...stylex.props(styles.filterLabel)}>{filterLabel(projectIds, projectNames, 'All projects', 'projects')}</span><ChevronDown size={14} strokeWidth={ICON_STROKE} aria-hidden="true" /></button>
      <button type="button" aria-label="Filter by status" aria-haspopup="menu" aria-expanded={filterMenu?.kind === 'status'} {...stylex.props(styles.projectFilter, styles.filterButton, statuses.length > 0 && styles.filterActive)} onClick={event => setFilterMenu({ kind: 'status', anchor: event.currentTarget })}><span {...stylex.props(styles.filterLabel)}>{filterLabel(statuses, statusNames, 'All statuses', 'statuses')}</span><ChevronDown size={14} strokeWidth={ICON_STROKE} aria-hidden="true" /></button>
      <label {...stylex.props(styles.pinnedToggle)}><input type="checkbox" aria-hidden="true" tabIndex={-1} {...stylex.props(styles.pinnedBox)} checked={showPinned} onChange={event => { const next = event.currentTarget.checked; setShowPinned(next); try { localStorage.setItem(SHOW_PINNED_KEY, next ? '1' : '0'); } catch { /* storage unavailable */ } }} />Pinned</label>
    </div>}
    {filterMenu && <FilterMenu kind={filterMenu.kind} anchor={filterMenu.anchor} selected={filterMenu.kind === 'project' ? projectIds : statuses} options={filterMenu.kind === 'project' ? [{ id: NO_PROJECT_ID, label: 'No project' }, ...projects.map(project => ({ id: project.id, label: project.name }))] : STATUS_FILTERS} allLabel={filterMenu.kind === 'project' ? 'All projects' : 'All statuses'} onClear={() => filterMenu.kind === 'project' ? setProjectIds([]) : setStatuses([])} onToggle={id => filterMenu.kind === 'project' ? setProjectIds(current => toggleValue(current, id)) : setStatuses(current => toggleValue(current, id))} onClose={() => setFilterMenu(undefined)} />}
    <div {...stylex.props(styles.list)}>
      {rows.length > 0 && <Virtuoso data={rows} initialItemCount={12} defaultItemHeight={layout === 'card' ? 76 : 50} increaseViewportBy={150} style={{ height: '100%' }} computeItemKey={(_, row) => row.kind === 'heading' ? row.group : row.kind === 'more' ? 'load-more' : row.session.id} components={recentSessionListComponents} itemContent={(_, row) => {
        if (row.kind === 'heading') return <h2 {...stylex.props(styles.group)}>{row.group}</h2>;
        if (row.kind === 'more') return <Button {...stylex.props(styles.more)} disabled={isLoadingMoreNative} onClick={() => { void loadMoreNative(); }}>{isLoadingMoreNative ? 'Loading…' : 'Show more'}<ChevronRight size={16} /></Button>;
        const session = row.session;
        const routineBadge = routineCounts.get(session.id);
        const isRunning = session.status === 'running' || session.id === chat.sessionId && chat.isRunning;
        const needsAttention = !!session.suspensionKind || session.status === 'suspended' || session.status === 'waiting';
        return <div {...stylex.props(styles.session, layout === 'card' && styles.card, session.id === chat.sessionId && styles.selected)}>
          <button data-session-id={session.id} {...stylex.props(styles.sessionButton, layout === 'card' && styles.cardButton)} title={session.statusLabel ? `${session.title || 'Untitled conversation'} · ${session.statusLabel}` : session.title || 'Untitled conversation'} aria-current={session.id === chat.sessionId ? 'page' : undefined} onClick={() => onOpen(session.id)}><span {...stylex.props(styles.sessionCopy)}><span {...stylex.props(styles.sessionTitle)}>{session.title || 'Untitled conversation'}</span>{layout === 'card' && session.statusLabel && <span {...stylex.props(styles.statusLabel)}>{session.statusLabel}</span>}</span>{session.isPinned && <Pin {...stylex.props(styles.pin)} size={13} strokeWidth={ICON_STROKE} aria-label="Pinned" />}{routineBadge && <CalendarClock role="img" aria-label={routineBadge.active > 0 ? `${routineBadge.total} routine${routineBadge.total > 1 ? 's' : ''}, ${routineBadge.active} active` : `${routineBadge.total} routine${routineBadge.total > 1 ? 's' : ''}, paused`} {...stylex.props(styles.routineMark, routineBadge.active > 0 && styles.routineMarkActive)} size={13} strokeWidth={ICON_STROKE} />}{isRunning ? <span {...stylex.props(styles.status)} role="img" aria-label="Running"><motion.span {...stylex.props(styles.spinner)} aria-hidden="true" animate={shouldReduceMotion ? undefined : { rotate: 360 }} transition={{ duration: .8, repeat: Infinity, ease: 'linear' }} /></span> : needsAttention ? <span {...stylex.props(styles.status)} role="img" aria-label={session.statusLabel || 'Needs attention'}><span {...stylex.props(styles.attention)} /></span> : session.status === 'errored' ? <span {...stylex.props(styles.status)} role="img" aria-label={session.statusLabel || 'Task failed'}><span {...stylex.props(styles.failed)} /></span> : session.unread && session.id !== chat.sessionId ? <span {...stylex.props(styles.status)} role="img" aria-label="Unread"><span {...stylex.props(styles.indicator)} /></span> : undefined}</button>
          <button type="button" {...stylex.props(styles.options)} aria-label={'Options for ' + (session.title || 'conversation')} aria-haspopup="menu" onClick={event => onMenu({ id: session.id, title: session.title, anchor: event.currentTarget, archived: session.archived, projectId: session.projectId, unread: session.unread, status: session.status })}><Ellipsis size={17} strokeWidth={ICON_STROKE} aria-hidden="true" /></button>
        </div>;
      }} />}
      {!rows.length && <p role="status" {...stylex.props(styles.empty)}>{isLoadingNative ? 'Loading conversations…' : nativeError ? 'Could not load conversations.' : chat.isLoadingSessions ? 'Loading conversations…' : chat.authError ? 'Connect in Settings to see your conversations.' : chat.searchQuery || projectIds.length > 0 || statuses.length > 0 ? 'No matching conversations' : view === 'archived' ? 'No archived conversations.' : 'Your conversations will appear here.'}</p>}
    </div>
    {!chat.searchQuery.trim() && (isShowingAll || recentSessions.length > recentLimit || chat.hasMore) && <Button {...stylex.props(styles.showAll)} aria-expanded={isShowingAll} onClick={() => { setShowingAll(current => !current); setView('active'); setProjectIds([]); setStatuses([]); }}>{isShowingAll ? 'Show recent' : 'Show all'}<ChevronRight size={16} aria-hidden="true" /></Button>}
    <div {...stylex.props(styles.bottom)}><button {...stylex.props(styles.nav)} onClick={onBrowser}><BrowserIcon size={19} />Browser</button><button {...stylex.props(styles.nav)} onClick={onSettings}><Settings2 size={19} strokeWidth={ICON_STROKE} />Settings<span {...stylex.props(styles.connection, chat.isConnected && styles.connected)} role="img" aria-label={chat.isConnected ? 'Connected' : 'Disconnected'} /></button></div>
  </aside>;
}

const recentSessionListComponents = {};

// A checklist for one filter: tick several values, or pick the "all" line to clear it.
function FilterMenu({ kind, anchor, selected, options, allLabel, onClear, onToggle, onClose }: {
  kind: 'project' | 'status'; anchor: HTMLElement; selected: readonly string[]; options: ReadonlyArray<{ id: string; label: string }>; allLabel: string;
  onClear: () => void; onToggle: (id: string) => void; onClose: () => void;
}) {
  return <PopoverMenu anchor={anchor} label={kind === 'project' ? 'Filter by project' : 'Filter by status'} onClose={onClose}>
    <button type="button" role="menuitemcheckbox" aria-checked={selected.length === 0} {...stylex.props(styles.filterItem)} onClick={onClear}><span {...stylex.props(styles.filterItemName)}>{allLabel}</span>{selected.length === 0 && <Check size={18} strokeWidth={ICON_STROKE} aria-hidden="true" {...stylex.props(styles.filterCheck)} />}</button>
    {options.map(option => {
      const checked = selected.includes(option.id);
      return <button key={option.id} type="button" role="menuitemcheckbox" aria-checked={checked} {...stylex.props(styles.filterItem)} onClick={() => onToggle(option.id)}><span {...stylex.props(styles.filterItemName)}>{option.label}</span>{checked && <Check size={18} strokeWidth={ICON_STROKE} aria-hidden="true" {...stylex.props(styles.filterCheck)} />}</button>;
    })}
  </PopoverMenu>;
}

function readNativePage(value: unknown, isArchived: boolean) {
  if (typeof value !== 'object' || value === null) return { items: [], nextCursor: null };
  const list = Reflect.get(value, 'items') ?? Reflect.get(value, 'sessions');
  if (!Array.isArray(list)) return { items: [], nextCursor: null };
  const items = list.flatMap((item): SidebarSession[] => {
    if (typeof item !== 'object' || item === null) return [];
    const id = Reflect.get(item, 'id');
    if (typeof id !== 'string') return [];
    const updatedAt = stringValue(Reflect.get(item, 'updatedAt')) || new Date(0).toISOString();
    const seconds = dateSeconds(Reflect.get(item, 'mtime') ?? updatedAt);
    const status = stringValue(Reflect.get(item, 'status')) || 'idle';
    return [{ id, title: stringValue(Reflect.get(item, 'title')) || 'Untitled conversation', status, unread: Boolean(Reflect.get(item, 'unread')), isPinned: Boolean(Reflect.get(item, 'pinned') ?? Reflect.get(item, 'isPinned')), updatedAt, mtime: seconds, preview: stringValue(Reflect.get(item, 'preview')), lastPrompt: stringValue(Reflect.get(item, 'lastPrompt')), bytes: 0, hasLog: true, archived: isArchived, projectId: stringValue(Reflect.get(item, 'projectId')) || undefined, statusLabel: stringValue(Reflect.get(item, 'statusLabel')) || statusLabel(status), suspensionKind: stringValue(Reflect.get(item, 'suspensionKind')) || undefined }];
  });
  const cursor = Reflect.get(value, 'nextCursor');
  return { items, nextCursor: typeof cursor === 'number' && Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : null };
}

function stringValue(value: unknown) { return typeof value === 'string' ? value : ''; }
function statusLabel(status: string) {
  return ({ running: 'Running', suspended: 'Waiting for you', waiting: 'Waiting for you', interrupted: 'Interrupted', errored: 'Task failed', idle: 'Idle' } as Record<string, string>)[status] ?? status;
}
function dateSeconds(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1_000_000_000_000 ? value / 1000 : value;
  const milliseconds = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(milliseconds) ? milliseconds / 1000 : 0;
}

const styles = stylex.create({
  sidebar: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', backgroundColor: tokens.surface, paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', minWidth: 0 },
  top: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 68, padding: '8px 16px 8px 24px', flexShrink: 0 },
  brand: { display: 'flex', alignItems: 'center', gap: 8, fontSize: '1.3125rem', fontWeight: 650, letterSpacing: '-.5px' },
  newChatRow: { display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, margin: '0 14px 12px' },
  newChat: { display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, flex: 1, padding: '0 14px', borderWidth: 0, borderRadius: 14, backgroundColor: { default: tokens.canvas, ':hover': tokens.hover }, color: tokens.text, fontSize: '0.875rem', fontWeight: 550 },
  search: { display: 'flex', alignItems: 'center', gap: 9, margin: '0 22px 10px', padding: '0 2px', color: tokens.muted, minHeight: 44, flexShrink: 0 },
  searchInput: { borderWidth: 0, backgroundColor: 'transparent', color: tokens.text, width: '100%', minWidth: 0, fontSize: '1rem', padding: '10px 0' },
  clear: { display: 'flex', alignItems: 'center', justifyContent: 'center', borderWidth: 0, color: tokens.muted, backgroundColor: 'transparent', minWidth: 32, minHeight: 44 },
  list: { flex: 1, overflow: 'hidden', minHeight: 0, padding: '0 14px 16px', overscrollBehavior: 'contain' },
  controls: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, padding: '0 14px 10px', flexShrink: 0 },
  // First line: the view switch and the two small buttons. The filters take the line below, where their labels fit.
  segment: { display: 'flex', flex: 1, minWidth: 0, padding: 2, borderRadius: 12, backgroundColor: tokens.canvas },
  filterBreak: { flexBasis: '100%', height: 0 },
  control: { minHeight: 36, flex: 1, minWidth: 0, padding: '0 8px', borderWidth: 0, borderRadius: 10, color: tokens.muted, backgroundColor: 'transparent', fontSize: '0.75rem' },
  activeControl: { color: tokens.text, backgroundColor: tokens.hover },
  projectFilter: { flex: 1, minWidth: 0, height: 36, padding: '0 8px', borderWidth: 1, borderStyle: 'solid', borderColor: tokens.border, borderRadius: 10, backgroundColor: tokens.canvas, color: tokens.text, fontFamily: tokens.font, fontSize: '0.75rem' },
  filterButton: { display: 'inline-flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, cursor: 'pointer', textAlign: 'left', whiteSpace: 'nowrap' },
  filterActive: { borderColor: tokens.primary, color: tokens.primary },
  filterLabel: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  filterItem: { display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, width: '100%', padding: '10px 12px', borderWidth: 0, borderRadius: 14, textAlign: 'left', color: tokens.text, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, fontSize: '0.875rem', lineHeight: 1.4 },
  filterItemName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  filterCheck: { color: tokens.primary, flexShrink: 0 },
  group: { minHeight: 64, margin: 0, padding: '18px 12px 8px', fontSize: '1.875rem', lineHeight: 1.15, letterSpacing: '-.02em', color: tokens.text, fontWeight: 650 },
  pinnedToggle: { display: 'flex', alignItems: 'center', gap: 7, minHeight: 36, marginLeft: 4, color: tokens.text, fontSize: '0.75rem' },
  // The relay turns off native form styling, so the box is drawn here. Off: an empty box. On: the accent colour with a check.
  pinnedBox: { appearance: 'none', WebkitAppearance: 'none', width: 17, height: 17, margin: 0, padding: 0, flexShrink: 0, borderWidth: 1.5, borderStyle: 'solid', borderColor: tokens.border, borderRadius: 5, backgroundColor: tokens.canvas, cursor: 'pointer', ':checked': { backgroundColor: tokens.primary, borderColor: tokens.primary, backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 12.5l5.2 5.2L20 6.5'/%3E%3C/svg%3E\")", backgroundSize: '13px 13px', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' } },
  session: { display: 'flex', alignItems: 'center', minWidth: 0, borderRadius: 12, marginBottom: 2, backgroundColor: { default: 'transparent', ':hover': tokens.hover } },
  card: { minHeight: 68, marginBottom: 8, borderWidth: 1, borderStyle: 'solid', borderColor: tokens.border, backgroundColor: tokens.canvas },
  selected: { backgroundColor: tokens.hover },
  sessionButton: { display: 'flex', alignItems: 'center', gap: 6, textAlign: 'left', flex: 1, minWidth: 0, minHeight: 48, padding: '10px 4px 10px 12px', borderWidth: 0, backgroundColor: 'transparent', color: tokens.text, fontSize: '0.875rem' },
  cardButton: { minHeight: 68 },
  sessionCopy: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 },
  sessionTitle: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  statusLabel: { fontSize: '0.6875rem', color: tokens.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  options: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 44, flexShrink: 0, borderWidth: 0, backgroundColor: 'transparent', color: tokens.muted },
  pin: { color: tokens.primary, flexShrink: 0 },
  routineMark: { color: tokens.muted, flexShrink: 0 },
  routineMarkActive: { color: tokens.primary },
  status: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 14, height: 14, flexShrink: 0 },
  spinner: { width: '100%', height: '100%', borderRadius: '50%', borderWidth: 2, borderStyle: 'solid', borderColor: tokens.primary, borderTopColor: 'transparent' },
  indicator: { width: 6, height: 6, borderRadius: '50%', backgroundColor: tokens.primary, flexShrink: 0 },
  attention: { width: 8, height: 8, borderRadius: '50%', borderWidth: 2, borderStyle: 'solid', borderColor: tokens.primary, flexShrink: 0 },
  failed: { width: 7, height: 7, borderRadius: '50%', backgroundColor: tokens.danger, flexShrink: 0 },
  bottom: { borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: tokens.border, padding: '10px 14px', flexShrink: 0 },
  nav: { display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, width: '100%', borderWidth: 0, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, color: tokens.text, padding: '0 12px', borderRadius: 12, fontSize: '0.875rem', textAlign: 'left' },
  connection: { width: 6, height: 6, borderRadius: '50%', backgroundColor: tokens.muted, marginLeft: 'auto' },
  connected: { backgroundColor: tokens.primary },
  empty: { fontSize: '0.875rem', lineHeight: 1.6, color: tokens.muted, padding: 12 },
  more: { marginTop: 12, width: '100%', backgroundColor: 'transparent' },
  showAll: { margin: '0 14px 12px', flexShrink: 0 },
});
