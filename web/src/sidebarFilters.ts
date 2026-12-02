// Sidebar list filters: which projects and statuses to show. Pure helpers, unit tested in Node.

export const STATUS_FILTERS = [
  { id: 'running', label: 'Running' },
  { id: 'suspended', label: 'Needs attention' },
  { id: 'idle', label: 'Completed' },
  { id: 'interrupted', label: 'Interrupted' },
  { id: 'errored', label: 'Failed' },
] as const;

/** Adds or removes one value, keeping the order in which the rest were picked. */
export function toggleValue(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter(item => item !== value) : [...list, value];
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

/** The relay's list endpoint takes `projectId` and `status` repeated, once per value. */
export function nativeSessionsUrl({ view, sort, projectIds, statuses, query, cursor, limit }: { view: 'active' | 'archived'; sort: 'newest' | 'oldest'; projectIds: readonly string[]; statuses: readonly string[]; query: string; cursor: number; limit: number }) {
  const params = new URLSearchParams({ limit: String(limit), cursor: String(cursor), archived: view === 'archived' ? 'only' : 'exclude', parent: 'root', sort });
  if (query.trim()) params.set('q', query.trim());
  projectIds.forEach(id => params.append('projectId', id));
  statuses.forEach(status => params.append('status', status));
  return '/api/native/sessions?' + params;
}
