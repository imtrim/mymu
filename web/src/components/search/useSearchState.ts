import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import {
  EMPTY_SEARCH,
  draftFilter,
  extractFilters,
  fromParams,
  searchKey,
  toParams,
  type SearchState,
} from "@/lib/search";

/** The text without a `key:partial` still being typed at its end. */
export function committed(state: SearchState, complete: boolean): SearchState {
  const extracted = extractFilters(state, complete);
  const draft = complete ? null : draftFilter(extracted.text);
  return draft ? { ...extracted, text: extracted.text.slice(0, draft.start).trimEnd() } : extracted;
}

/**
 * Search state kept in the /search URL, so the top bar and the search page
 * stay in step and results survive a reload. Typing elsewhere opens /search.
 */
export function useSearchState() {
  const location = useLocation();
  const navigate = useNavigate();
  const onSearchPage = location.pathname === "/search";
  const fromUrl = useMemo(
    () => (onSearchPage ? fromParams(new URLSearchParams(location.search)) : EMPTY_SEARCH),
    [location.search, onSearchPage],
  );
  const [state, setState] = useState<SearchState>(fromUrl);
  const pushed = useRef(searchKey(fromUrl));

  useEffect(() => {
    const key = searchKey(fromUrl);
    if (key !== pushed.current) {
      pushed.current = key;
      setState(fromUrl);
    }
  }, [fromUrl]);

  const update = useCallback(
    (next: SearchState, complete = false) => {
      const clean = committed(next, complete);
      setState(complete ? clean : next);
      const query = toParams(clean).toString();
      if (query === pushed.current && (onSearchPage || !query)) return;
      pushed.current = query;
      navigate(`/search${query ? `?${query}` : ""}`, { replace: onSearchPage });
    },
    [navigate, onSearchPage],
  );

  return [state, update] as const;
}
