import { useEffect, useState } from "react";

import CrtMonitor from "./components/CrtMonitor";
import BootSequence from "./components/desktop/BootSequence";
import TextMode, { type TextModePage } from "./components/TextMode";
import { getThemeVariables, useDesktopTheme } from "./hooks/useDesktopTheme";
import { usePhoneTilt } from "./hooks/usePhoneTilt";

// The desktop (src/App.tsx) is switched off for now: every URL plays the boot animation, then shows text mode.
// Text mode is the home page plus /projects; add new pages to spaRoutes in vite.config.ts too.
const TITLES: Record<TextModePage, string> = {
  "/": "Emil Suuronen · suuronen.dev",
  "/projects": "Projects · Emil Suuronen",
};

const readPage = (): TextModePage => (window.location.pathname.replace(/\/+$/, "") === "/projects" ? "/projects" : "/");

function SessionRoot() {
  const theme = useDesktopTheme();
  const [boot, setBoot] = useState(true);
  const [page, setPage] = useState(readPage);
  // The page sits inside a 3D monitor, or fills the window if that can't be drawn.
  const [inMonitor, setInMonitor] = useState(true);
  const [crtEffect, setCrtEffect] = useState(true);
  const phoneTilt = usePhoneTilt();

  useEffect(() => {
    // Old /desktop and /text links still load the app; show them as home.
    if (window.location.pathname !== readPage()) {
      window.history.replaceState(null, "", readPage() + window.location.search);
    }
    const handlePopState = () => setPage(readPage());

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    document.title = TITLES[page];
  }, [page]);

  const navigate = (next: TextModePage) => {
    if (next !== page) {
      window.history.pushState(null, "", next + window.location.search);
    }
    setPage(next);
  };

  const content = (
    <>
      <TextMode
        onCrtEffect={inMonitor ? setCrtEffect : undefined}
        onNavigate={navigate}
        onReboot={() => setBoot(true)}
        page={page}
        phoneTilt={inMonitor ? phoneTilt : undefined}
      />
      {boot ? <BootSequence onDone={() => setBoot(false)} themeId={theme.currentTheme.id} /> : null}
    </>
  );

  return (
    <div className="session-root" style={getThemeVariables(theme.currentTheme)}>
      {inMonitor ? (
        <CrtMonitor
          onFail={() => setInMonitor(false)}
          onPowerOn={() => setBoot(true)}
          phoneTilt={Boolean(phoneTilt?.on)}
          scanlines={crtEffect}
        >
          {content}
        </CrtMonitor>
      ) : (
        content
      )}
    </div>
  );
}

export default SessionRoot;
