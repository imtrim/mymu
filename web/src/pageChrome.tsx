import { createContext, useContext, useEffect, type ReactNode } from "react";

type PageChrome = {
  setTitle: (title: string | null) => void;
};

const PageChromeContext = createContext<PageChrome>({ setTitle: () => undefined });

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
