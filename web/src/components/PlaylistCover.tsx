import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ListMusic } from "lucide-react";

import { api, type Track } from "@/api";
import { Artwork } from "@/components/Artwork";
import { cn } from "@/lib/utils";
import { qk } from "@/queries";

export function coverAlbums(tracks: Track[] | undefined) {
  const ids: string[] = [];
  for (const track of tracks ?? []) {
    if (track.album_id && !ids.includes(track.album_id)) {
      ids.push(track.album_id);
      if (ids.length === 4) {
        break;
      }
    }
  }
  return ids;
}

export function PlaylistCover({
  playlistId,
  tracks,
  size = 300,
  className,
  iconClassName,
}: {
  playlistId: string;
  tracks?: Track[];
  size?: number;
  className?: string;
  iconClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(tracks !== undefined);

  useEffect(() => {
    const element = ref.current;
    if (visible || !element) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  const detail = useQuery({
    queryKey: qk.playlist(playlistId),
    queryFn: () => api.playlist(playlistId),
    enabled: tracks === undefined && visible,
    staleTime: 5 * 60_000,
  });
  const albums = coverAlbums(tracks ?? detail.data?.tracks);
  const tile = albums.length >= 4 ? Math.round(size / 2) : size;

  return (
    <div ref={ref} className={cn("relative h-full w-full overflow-hidden bg-muted", className)}>
      {albums.length >= 4 ? (
        <div className="grid h-full w-full grid-cols-2 grid-rows-2">
          {albums.map((albumId) => (
            <Artwork key={albumId} albumId={albumId} size={tile} title="" className="h-full w-full" iconClassName="h-5 w-5" />
          ))}
        </div>
      ) : albums.length > 0 ? (
        <Artwork albumId={albums[0]} size={tile} title="" className="h-full w-full" iconClassName={iconClassName} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
          <ListMusic className={cn("h-8 w-8", iconClassName)} />
        </div>
      )}
    </div>
  );
}
