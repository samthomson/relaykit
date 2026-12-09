import { format, formatDistanceToNow } from 'date-fns'

/**
 * Format bytes into human-readable string
 */
export function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/** "2 minutes ago" — for list rows, where space is tight. */
export const formatRelative = (unixSeconds: number): string =>
  formatDistanceToNow(new Date(unixSeconds * 1000), { addSuffix: true })

/** "2026-12-06 10:47:03" — the exact record, shown on hover in lists and in the detail view. */
export const formatExact = (unixSeconds: number): string =>
  format(new Date(unixSeconds * 1000), 'yyyy-MM-dd HH:mm:ss')
