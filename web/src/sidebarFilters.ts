// Sidebar list filters: which projects and statuses to show. Pure helpers, unit tested in Node.

export const STATUS_FILTERS = [
  { id: 'running', label: 'Running' },
  { id: 'suspended', label: 'Needs attention' },
  { id: 'idle', label: 'Completed' },
  { id: 'interrupted', label: 'Interrupted' },
  { id: 'errored', label: 'Failed' },
] as const;

/** Sentinel in the project checklist for chats that belong to no project. */
export const NO_PROJECT_ID = '__none__';

/** Adds or removes one value, keeping the order in which the rest were picked. */
export function toggleValue(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter(item => item !== value) : [...list, value];
}

/** A pinned chat stays visible when pinned chats are hidden, as long as it is running or has something unread. */
export function pinnedVisible(session: { isPinned?: boolean; unread?: boolean; status?: string }, showPinned: boolean): boolean {
  return showPinned || !session.isPinned || !!session.unread || session.status === 'running';
}

/** What a filter button says: the "all" wording, the one name picked, or how many are picked. */
export function filterLabel(selected: readonly string[], names: ReadonlyMap<string, string>, allLabel: string, plural: string): string {
  if (selected.length === 0) return allLabel;
  if (selected.length === 1) return names.get(selected[0]) ?? selected[0];
  return `${selected.length} ${plural}`;
}

export function nativeQueryKey({ view, sort, projectIds, statuses, query }: { view: 'active' | 'archived'; sort: 'newest' | 'oldest'; projectIds: readonly string[]; statuses: readonly string[]; query: string }) {
  return [view, sort, projectIds.join(','), statuses.join(','), query.trim()].join('\n');
}

/** The relay's list endpoint takes `projectId` and `status` repeated, once per value; the "No project" tick becomes `noProject`. */
export function nativeSessionsUrl({ view, sort, projectIds, statuses, query, cursor, limit }: { view: 'active' | 'archived'; sort: 'newest' | 'oldest'; projectIds: readonly string[]; statuses: readonly string[]; query: string; cursor: number; limit: number }) {
  const params = new URLSearchParams({ limit: String(limit), cursor: String(cursor), archived: view === 'archived' ? 'only' : 'exclude', parent: 'root', sort });
  if (query.trim()) params.set('q', query.trim());
  projectIds.filter(id => id !== NO_PROJECT_ID).forEach(id => params.append('projectId', id));
  if (projectIds.includes(NO_PROJECT_ID)) params.set('noProject', '1');
  statuses.forEach(status => params.append('status', status));
  return '/api/native/sessions?' + params;
}
