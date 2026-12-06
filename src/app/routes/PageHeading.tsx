import { createContext, useContext, useEffect, useRef } from "react";
import type { PropsWithChildren, RefObject } from "react";
import { useLocation } from "react-router-dom";

const LastPage = createContext<RefObject<string> | null>(null);

export function RouteFocusProvider({ children }: PropsWithChildren) {
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  return <LastPage.Provider value={lastPath}>{children}</LastPage.Provider>;
}

export function PageHeading({
  children,
  pageTitle = children,
  as: Heading = "h1",
  title,
}: {
  children: string;
  pageTitle?: string;
  as?: "h1" | "h2";
  title?: string;
}) {
  const { pathname } = useLocation();
  const lastPath = useContext(LastPage);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${pageTitle} — StudyMark`;
    // Focus the destination once it renders. PDF page and filter changes keep focus.
    if (lastPath && lastPath.current !== pathname) {
      lastPath.current = pathname;
      heading.current?.focus();
    }
  }, [lastPath, pathname, pageTitle]);
  return (
    <Heading ref={heading} tabIndex={-1} title={title}>
      {children}
    </Heading>
  );
}
