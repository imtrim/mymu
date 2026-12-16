export function formatDuration(milliseconds: number | null) {
  if (!milliseconds) {
    return "—";
  }
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;
}
