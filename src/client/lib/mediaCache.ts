import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { AdminMediaItem } from "@shared/types";

interface MediaPage {
  media: AdminMediaItem[];
  total: number;
  limit: number;
  offset: number;
}

type InfiniteMediaData = InfiniteData<MediaPage, unknown>;

function matchesMediaFilters(media: AdminMediaItem, q: string, unusedOnly: boolean): boolean {
  if (unusedOnly && media.usageCount !== 0) return false;
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const haystack = `${media.name} ${media.altText ?? ""} ${media.originalName ?? ""}`.toLowerCase();
  return haystack.includes(needle);
}

function parseMediaQueryKey(key: readonly unknown[]): { q: string; unusedOnly: boolean; picker: boolean } {
  if (key[1] === "ide") {
    return {
      q: typeof key[2] === "string" ? key[2] : "",
      unusedOnly: Boolean(key[3]),
      picker: false,
    };
  }
  if (key[1] === "picker") {
    return { q: typeof key[2] === "string" ? key[2] : "", unusedOnly: false, picker: true };
  }
  return {
    q: typeof key[1] === "string" ? key[1] : "",
    unusedOnly: Boolean(key[2]),
    picker: false,
  };
}

/**
 * Ajoute immédiatement un média fraîchement importé aux listes en cache qui
 * correspondent aux filtres actifs. L'utilisateur voit le média dès la fin de
 * l'import, avant même la revalidation réseau.
 */
export function cacheUploadedMedia(queryClient: QueryClient, media: AdminMediaItem): void {
  const entries = queryClient.getQueryCache().findAll({ queryKey: ["admin-media"] });
  for (const query of entries) {
    const key = query.queryKey;
    const { q, unusedOnly, picker } = parseMediaQueryKey(key);
    if (!matchesMediaFilters(media, q, unusedOnly)) continue;
    const data = queryClient.getQueryData(key);
    if (!data) continue;

    if (picker) {
      const list = data as { media: AdminMediaItem[] };
      if (!Array.isArray(list.media) || list.media.some((item) => item.id === media.id)) continue;
      queryClient.setQueryData(key, { ...list, media: [media, ...list.media] });
      continue;
    }

    const infinite = data as InfiniteMediaData;
    const first = infinite.pages?.[0];
    if (!first || first.media.some((item) => item.id === media.id)) continue;
    queryClient.setQueryData<InfiniteMediaData>(key, {
      ...infinite,
      pages: [
        { ...first, media: [media, ...first.media], total: first.total + 1 },
        ...infinite.pages.slice(1),
      ],
    });
  }
}
