export function formatW(w: number | null | undefined): string {
  if (w === null || w === undefined) {
    return '—';
  }
  return Math.abs(w) >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${String(Math.round(w))} W`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${String(minutes)} min`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${String(hours)} h ${String(minutes % 60)} min` : `${String(Math.floor(hours / 24))} d`;
}
