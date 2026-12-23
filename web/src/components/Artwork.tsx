import { useState } from "react";
import { Music2 } from "lucide-react";

import { api } from "@/api";
import { cn } from "@/lib/utils";

type ArtworkProps = {
  albumId?: string | null;
  url?: string;
  title: string;
  size?: number;
  className?: string;
  iconClassName?: string;
};

export function Artwork({
  albumId,
  url,
  title,
  size = 300,
  className,
  iconClassName,
}: ArtworkProps) {
  const src = url ?? (albumId ? api.artworkUrl(albumId, size) : null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const loaded = src !== null && loadedSrc === src;
  const showImage = src !== null && failedSrc !== src;

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden bg-muted text-muted-foreground",
        showImage && !loaded && "mc-shimmer",
        className,
      )}
    >
      {showImage ? (
        <img
          key={src}
          src={src}
          alt={title}
          loading="lazy"
          decoding="async"
          ref={(image) => {
            if (image?.complete && image.naturalWidth > 0 && loadedSrc !== src) {
              setLoadedSrc(src);
            }
          }}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-500",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : (
        <Music2 className={cn("h-8 w-8", iconClassName)} />
      )}
    </div>
  );
}
