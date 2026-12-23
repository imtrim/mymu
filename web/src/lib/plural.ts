export function plural(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

export function albumsLabel(count: number) {
  return `${count} ${plural(count, "album", "albums")}`;
}

export function tracksLabel(count: number) {
  return `${count} ${plural(count, "track", "tracks")}`;
}

export function artistsLabel(count: number) {
  return `${count} ${plural(count, "artist", "artists")}`;
}
