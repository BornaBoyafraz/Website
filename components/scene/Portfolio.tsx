"use client";

import Image, { getImageProps } from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import portrait from "@/app/assets/borna.webp";
import type { CityProject } from "@/lib/cityProjects";
import { CATEGORY_COLOR } from "@/lib/projectCategory";
import { WORKING_ON_PROJECTS } from "@/lib/workingOn";
import { AboutText, ABOUT_TITLE, ContactText, FilterButtons, LatestText, matches, ProjectRows, SkillsList, type Filter } from "./copy";
import Laptop, { type App } from "./Laptop";
import ProjectPanel, { COVER_SIZES } from "./ProjectPanel";
import type { Run } from "./run";
import type { BoardId, SectionId } from "./tour";

const HASH = "#project-";
const NAV: [SectionId, string][] = [
  ["about", "About"],
  ["skills", "Skills"],
  ["latest", "Latest"],
  ["projects", "Projects"],
  ["contact", "Contact"],
];

export default function Portfolio({
  projects,
  latest,
  signFont,
  year,
}: {
  projects: CityProject[];
  latest: CityProject;
  signFont: string;
  year: number;
}) {
  const [filter, setFilter] = useState<Filter>("All");
  const [hovered, setHovered] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState<CityProject | null>(null);
  const [section, setSection] = useState<SectionId>("home");
  const [app, setApp] = useState<App | "desktop" | null>(null);
  const [ready, setReady] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLParagraphElement>(null);
  const contactRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const boardRefs = useRef<Partial<Record<BoardId, HTMLDivElement | null>>>({});
  const signRefs = useRef<Map<string, HTMLElement>>(new Map());
  const runRef = useRef<Run | null>(null);

  const state = useMemo(
    () => ({ matches: (p: CityProject) => matches(p, filter), hovered, openId, laptop: app }),
    [filter, hovered, openId, app]
  );
  // The animation loop reads these without starting again.
  const live = useRef(state);
  live.current = state;
  const liveFilter = useRef(filter);
  liveFilter.current = filter;

  /* ---------------------------------------------------- opening a project */

  const openedHere = useRef(false);

  useEffect(() => {
    const sync = () => {
      const id = location.hash.startsWith(HASH) ? location.hash.slice(HASH.length) : null;
      setOpenId(id && projects.some((p) => p.id === id) ? id : null);
    };
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [projects]);

  const open = useCallback((id: string) => {
    if (!location.hash.startsWith(HASH)) {
      openedHere.current = true;
      history.pushState(null, "", `${HASH}${id}`);
    } else {
      history.replaceState(null, "", `${HASH}${id}`);
    }
    setHovered(null);
    setOpenId(id);
  }, []);

  const close = useCallback(() => {
    if (openedHere.current) {
      openedHere.current = false;
      history.back();
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      setOpenId(null);
    }
  }, []);

  const step = useCallback(
    (by: 1 | -1) => {
      const list = projects.filter((p) => matches(p, liveFilter.current));
      const pool = list.some((p) => p.id === live.current.openId) ? list : projects;
      const i = pool.findIndex((p) => p.id === live.current.openId);
      open(pool[(i + by + pool.length) % pool.length].id);
    },
    [projects, open]
  );

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const target = projects.find((p) => p.id === openId) ?? null;
    const root = document.documentElement;
    root.classList.toggle("panel-open", !!target);
    if (target) {
      setShown(target);
      if (!panel.open) panel.showModal();
      panel.classList.remove("leaving");
      panel.scrollTop = 0;
      return;
    }
    if (!panel.open) return;
    panel.classList.add("leaving");
    const timer = setTimeout(() => panel.close(), 260);
    return () => clearTimeout(timer);
  }, [openId, projects]);

  /* ----------------------------------------------------------- the laptop */

  const go = useCallback((id: SectionId) => {
    setApp(null);
    // a project that is open closes on the way
    if (live.current.openId) {
      openedHere.current = false;
      setOpenId(null);
    }
    if (runRef.current) runRef.current.go(id);
    else document.getElementById(id)?.scrollIntoView(); // the plain page, without the city
    history.replaceState(null, "", id === "home" ? location.pathname + location.search : `#${id}`);
  }, []);

  const openApp = useCallback(
    (next: App | "desktop" | null) => {
      const root = document.documentElement;
      // a phone is smaller than the MacBook: go to the real thing instead
      if (next && next !== "desktop" && (root.classList.contains("portrait") || !root.classList.contains("live"))) {
        go(next);
        return;
      }
      setApp(next);
    },
    [go]
  );

  useEffect(() => {
    document.documentElement.classList.toggle("at-laptop", app !== null);
    if (!app) return;
    const key = (event: KeyboardEvent) => {
      // first the window, then the laptop
      if (event.key === "Escape" && !live.current.openId) setApp(app === "desktop" ? null : "desktop");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [app]);

  /* ------------------------------------------------------------ the scene */

  useEffect(() => {
    const root = document.documentElement;
    let gone = false;
    const flat = (error: unknown) => {
      console.error("The 3D scene could not be drawn, showing the still picture.", error);
      runRef.current?.stop();
      runRef.current = null;
      root.classList.remove("live", "ready");
      root.classList.add("flat");
      setApp(null);
    };
    if (!("WebGL2RenderingContext" in window) || !("DecompressionStream" in window)) {
      root.classList.add("flat");
      return;
    }
    root.classList.add("live");
    import("./run")
      .then(({ run }) => {
        if (gone) return;
        runRef.current = run(
          {
            canvas: canvasRef.current!,
            clock: clockRef.current!,
            screen: screenRef.current!,
            note: noteRef.current!,
            tip: tipRef.current!,
            contact: contactRef.current!,
            panel: panelRef.current!,
            boards: boardRefs.current,
            signs: signRefs.current,
          },
          {
            state: () => live.current,
            section: setSection,
            openLaptop: () => openApp("desktop"),
            closeLaptop: () => setApp(null),
            ready: () => {
              root.classList.add("ready");
              setReady(true);
            },
            flat,
          },
          projects,
          signFont
        );
      })
      .catch(flat);
    return () => {
      gone = true;
      runRef.current?.stop();
      runRef.current = null;
      root.classList.remove("live", "ready", "flat", "panel-open", "at-laptop");
    };
  }, [projects, signFont, openApp]);

  const caption = projects.find((p) => p.id === hovered) ?? null;

  // fetch the covers once the city is up, so no panel opens on an empty frame
  useEffect(() => {
    if (!ready) return;
    const covers = projects.flatMap((p) => {
      if (!p.thumbnail) return [];
      const { props } = getImageProps({ src: p.thumbnail, alt: "", fill: true, sizes: COVER_SIZES });
      const image = new window.Image();
      image.sizes = props.sizes ?? "";
      image.srcset = props.srcSet ?? "";
      image.src = props.src;
      return [image];
    });
    return () => covers.forEach((image) => (image.src = ""));
  }, [ready, projects]);

  return (
    <>
      <div className="stage" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>

      <header className="bar">
        <a
          href="#home"
          className="bar-name"
          onClick={(event) => {
            event.preventDefault();
            go("home");
          }}
        >
          Borna B. Afraz
        </a>
        <span className="bar-clock" ref={clockRef} aria-hidden="true">
          8:10 am
        </span>
        <nav aria-label="Sections">
          {NAV.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={section === id || (id === "projects" && section === "index") ? "true" : undefined}
              onClick={(event) => {
                event.preventDefault();
                go(id);
              }}
            >
              {label}
            </a>
          ))}
        </nav>
      </header>

      <button type="button" className="home-button" onClick={() => go("home")}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-6h3v6h5V9.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
        Home
      </button>

      <main>
        <section id="home" className="scene scene-home" aria-labelledby="name">
          <Laptop
            ref={screenRef}
            projects={projects}
            latest={latest}
            filter={filter}
            onFilter={setFilter}
            app={app}
            onApp={openApp}
            onProject={open}
          />
          <button type="button" className="note" ref={noteRef} onClick={() => (runRef.current ? runRef.current.outside() : go("about"))}>
            {ready ? (
              <>
                <span className="by-mouse">Click</span>
                <span className="by-hand">Tap</span> the window or scroll to go outside
              </>
            ) : (
              "The city is loading"
            )}
          </button>
        </section>

        <section id="about" className="scene" aria-labelledby="about-title">
          <div className="board board-about" ref={(el) => { boardRefs.current.about = el; }}>
            <div className="about-photo">
              <Image src={portrait} alt="Borna working at a laptop" fill unoptimized priority />
            </div>
            <div className="about-text">
              <h2 id="about-title">{ABOUT_TITLE}</h2>
              <AboutText />
            </div>
          </div>
        </section>

        <section id="skills" className="scene" aria-labelledby="skills-title">
          <div className="board board-skills" ref={(el) => { boardRefs.current.skills = el; }}>
            <h2 id="skills-title" className="sr-only">
              What I do
            </h2>
            <SkillsList />
          </div>
        </section>

        <section id="latest" className="scene" aria-labelledby="latest-title">
          <div
            className="board board-latest"
            ref={(el) => { boardRefs.current.latest = el; }}
            style={{ "--sign": latest.color } as CSSProperties}
          >
            <LatestText project={latest} titleId="latest-title" />
          </div>
        </section>

        <section
          id="projects"
          className="scene scene-projects"
          aria-labelledby="projects-title"
          style={{ "--signs": projects.length } as CSSProperties}
        >
          <nav className="signs" aria-label="Project signs on King Street">
            {projects.map((p) => (
              <a
                key={p.id}
                href={`${HASH}${p.id}`}
                className="sign-link"
                ref={(el) => {
                  if (el) signRefs.current.set(p.id, el);
                  else signRefs.current.delete(p.id);
                }}
                onClick={(event) => {
                  event.preventDefault();
                  open(p.id);
                }}
                onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(p.id)}
                onPointerLeave={() => setHovered(null)}
                onFocus={(event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  setHovered(p.id);
                  runRef.current?.showSign(p.id);
                }}
                onBlur={() => setHovered(null)}
              >
                <span className="sr-only">{p.title}</span>
              </a>
            ))}
          </nav>
          <div className="hoarding">
            <h2 id="projects-title">Projects</h2>
            <FilterButtons
              projects={projects}
              filter={filter}
              onChange={(next) => {
                setFilter(next);
                // the first sign that stays lit may be further down the street
                const lit = projects.find((p) => matches(p, next));
                if (next !== "All" && lit) runRef.current?.showSign(lit.id, true);
              }}
            />
          </div>
        </section>

        <section id="index" className="index" aria-labelledby="index-title">
          {WORKING_ON_PROJECTS.length > 0 && (
            <>
              <h2>Working on now</h2>
              <ul className="index-list">
                {WORKING_ON_PROJECTS.map((p) => (
                  <li key={p.id}>
                    <i style={{ background: CATEGORY_COLOR[p.categories[0]] }} />
                    <a className="index-title" href={p.links[0]?.href}>
                      {p.title}
                    </a>
                    <span className="index-type">{p.categories.join(", ")}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="index-head">
            <h2 id="index-title">The full list</h2>
            <FilterButtons projects={projects} filter={filter} onChange={setFilter} />
          </div>
          <ProjectRows projects={projects} filter={filter} onOpen={open} />
        </section>

        <section id="contact" className="contact" aria-labelledby="contact-title">
          <div className="contact-text" ref={contactRef}>
            <ContactText titleId="contact-title" />
          </div>
          <footer>
            <span>© {year} Borna B. Afraz</span>
            <span>
              City model:{" "}
              <a href="https://open.toronto.ca/open-data-license/" target="_blank" rel="noopener noreferrer">
                Contains information licensed under the Open Government Licence – Toronto
              </a>
              . Weather:{" "}
              <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
                Open-Meteo.com
              </a>
            </span>
          </footer>
        </section>
      </main>

      <p className="tip" ref={tipRef} aria-hidden="true" data-on="0" />
      <p
        className="caption"
        aria-hidden="true"
        data-on={caption && section === "projects" ? "1" : "0"}
        style={caption ? { background: caption.color } : undefined}
      >
        {caption && (
          <>
            <b>{caption.title}</b> {caption.categories.join(", ")}
          </>
        )}
      </p>

      <ProjectPanel ref={panelRef} project={shown} onClose={close} onStep={step} />
    </>
  );
}
