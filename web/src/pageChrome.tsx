import { createContext, useContext, useEffect, type ReactNode, type RefObject } from "react";

type PageChrome = {
  setTitle: (title: string | null) => void;
  scrollRoot: RefObject<HTMLElement | null>;
};

const PageChromeContext = createContext<PageChrome>({
  setTitle: () => undefined,
  scrollRoot: { current: null },
});

export function PageChromeProvider({
  value,
  children,
}: {
  value: PageChrome;
  children: ReactNode;
}) {
  return <PageChromeContext.Provider value={value}>{children}</PageChromeContext.Provider>;
}

export function usePageTitle(title: string | null | undefined) {
  const { setTitle } = useContext(PageChromeContext);
  useEffect(() => {
    setTitle(title ?? null);
    return () => setTitle(null);
  }, [title, setTitle]);
}

export function useScrollRoot() {
  return useContext(PageChromeContext).scrollRoot;
}
