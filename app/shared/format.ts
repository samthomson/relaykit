/** Bytes in the largest unit that keeps the value at 1 or above: 649 → "649KB", 2.83 MB → "3MB". */
export const formatBytesRounded = (bytes: number | null): string => {
  if (bytes === null || !Number.isFinite(bytes)) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = Math.max(0, bytes)
  let idx = 0
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024
    idx += 1
  }
  return `${Math.round(size)}${units[idx]}`
}
