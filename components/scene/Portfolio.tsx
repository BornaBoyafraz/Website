"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import portrait from "@/app/assets/borna.webp";
import type { CityProject } from "@/lib/cityProjects";
import { CATEGORY_COLOR } from "@/lib/projectCategory";
import { WORKING_ON_PROJECTS } from "@/lib/workingOn";
import { AboutText, ABOUT_TITLE, ContactText, FilterButtons, LatestText, matches, ProjectRows, SkillsList, type Filter } from "./copy";
import { address } from "./files";
import Laptop, { APPS, Folder, type App } from "./Laptop";
import ProjectPanel from "./ProjectPanel";
import type { Run } from "./run";
import { SiteSheet } from "./Site";
import type { BoardId, SectionId } from "./tour";

const HASH = "#project-";
/** The address while a phone shows the MacBook's website on its whole screen */
const SHEET = "#site";
const NAV: [SectionId, string][] = [
  ["about", "About"],
  ["skills", "Skills"],
  ["latest", "Latest"],
  ["projects", "Projects"],
  ["contact", "Contact"],
];

/** The scene's code: asked for once more if the line drops */
const start = () => import("./run").catch(() => new Promise((done) => setTimeout(done, 1000)).then(() => import("./run")));
/** Asked for as soon as this file is there, before the page is awake (unless the browser could not use it) */
const engine = typeof window !== "undefined" && "WebGL2RenderingContext" in window && "DecompressionStream" in window ? start() : null;
engine?.catch(() => undefined);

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
  // a sign under the pointer, and one reached with the keyboard: the camera flying to the second can slide others under the first
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const hovered = focused ?? pointed;
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState<CityProject | null>(null);
  const [section, setSection] = useState<SectionId>("home");
  const [app, setApp] = useState<App | "desktop" | null>(null);
  const [sheet, setSheet] = useState(false);
  const [ready, setReady] = useState(false);
  /** How often the scene has had to begin again because the graphics were taken away, and when */
  const [round, setRound] = useState(0);
  const losses = useRef<number[]>([]);
  const [sound, setSound] = useState(true);
  useEffect(() => {
    try {
      setSound(localStorage.getItem("sound") !== "off");
    } catch {
      // nothing kept
    }
  }, []);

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
  const sheetHere = useRef(false);

  useEffect(() => {
    if (location.hash === SHEET) history.replaceState(null, "", location.pathname + location.search);
    const sync = () => {
      // the phone's own way back, out of the MacBook's website
      if (sheetHere.current && location.hash !== SHEET) {
        sheetHere.current = false;
        setApp(null);
      }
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
    setPointed(null);
    setFocused(null);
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
      if (!panel.open) {
        panel.showModal();
        // React's autoFocus only works on form controls: the reader starts on the title, not on the whole sheet
        panel.querySelector<HTMLElement>("#panel-title")?.focus({ preventScroll: true });
      }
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
    // the keyboard comes along: the next Tab goes on from there (once the laptop has let go of the rest of the page)
    setTimeout(() => document.getElementById(id)?.focus({ preventScroll: true }), 0);
  }, []);

  const openApp = useCallback(
    (next: App | "desktop" | null) => {
      const root = document.documentElement;
      // a phone is smaller than the MacBook: go to the real thing instead
      if (next && next !== "desktop" && (root.classList.contains("portrait") || !root.classList.contains("live"))) {
        go(next);
        return;
      }
      if (next && live.current.laptop === null) {
        // from the middle of the room, back to the chair first
        if (window.scrollY > window.innerHeight * 0.3) runRef.current?.go("home");
        // too small to read on a phone: the website gets the whole screen, and the way back closes it
        if (next === "desktop" && root.classList.contains("portrait")) {
          sheetHere.current = true;
          history.pushState(null, "", SHEET);
          setSheet(true);
        }
      }
      setApp(next);
    },
    [go]
  );

  useEffect(() => {
    if (app) return;
    setSheet(false);
    if (!sheetHere.current) return;
    sheetHere.current = false;
    history.back();
  }, [app]);

  /** From the contact page back to the MacBook's home screen, or one of its folders */
  const toLaptop = useCallback(
    (next: App | "desktop" = "desktop") => {
      const root = document.documentElement;
      // a phone has no MacBook up close: to the section itself, or back to the desk
      if (!runRef.current || root.classList.contains("portrait")) return go(next === "desktop" ? "home" : next);
      runRef.current.toLaptop();
      history.replaceState(null, "", location.pathname + location.search);
      setApp(next);
      // the keyboard comes along, once the MacBook's screen is laid in place
      let tries = 0;
      const follow = () => {
        // the open window's close button if a folder was picked, else the first folder (a list would match the folders first)
        const target =
          document.querySelector<HTMLElement>(".screen .window-bar button") ?? document.querySelector<HTMLElement>(".screen .files button");
        target?.focus({ preventScroll: true });
        if (document.activeElement !== target && ++tries < 20) setTimeout(follow, 100);
      };
      setTimeout(follow, 60);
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

  // up close, the keyboard stays on the MacBook and the bar: nothing in the city behind can take it and fly the camera away
  useEffect(() => {
    const behind = document.querySelectorAll<HTMLElement>("main > section:not(#home), #home > .note, .home-button, .site-footer");
    behind.forEach((el) => el.toggleAttribute("inert", app !== null));
    return () => behind.forEach((el) => el.removeAttribute("inert"));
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
      setReady(false);
    };
    // the still picture again, and then a new scene on a new canvas, in the same place; unless it keeps happening
    const back = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", back);
      waiting = window.setTimeout(() => !gone && setRound((n) => n + 1), 600);
    };
    let waiting = 0;
    const lost = () => {
      const now = Date.now();
      losses.current = [...losses.current.filter((t) => now - t < 90000), now];
      if (losses.current.length > 2) return flat(new Error("The graphics context was lost"));
      runRef.current?.stop();
      runRef.current = null;
      root.classList.remove("ready");
      setApp(null);
      setReady(false);
      document.addEventListener("visibilitychange", back);
      back();
    };
    if (!("WebGL2RenderingContext" in window) || !("DecompressionStream" in window)) {
      root.classList.add("flat");
      return;
    }
    root.classList.add("live");
    (engine ?? start())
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
            ready: () => root.classList.add("ready"),
            open: () => setReady(true),
            lost,
            flat,
          },
          projects,
          signFont,
          round > 0
        );
      })
      .catch(flat);
    return () => {
      gone = true;
      clearTimeout(waiting);
      document.removeEventListener("visibilitychange", back);
      runRef.current?.stop();
      runRef.current = null;
      root.classList.remove("live", "ready", "flat", "panel-open", "at-laptop");
    };
  }, [projects, signFont, openApp, round]);

  // the clock in the bar keeps time on its own until the scene takes it over (or if it never does)
  useEffect(() => {
    const show = () => {
      if (runRef.current) return;
      const d = new Date();
      const h = d.getHours();
      if (clockRef.current) clockRef.current.textContent = `${((h + 11) % 12) + 1}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
    };
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, []);

  const caption = projects.find((p) => p.id === hovered) ?? null;

  // where the open project is among those Previous and Next go through (the same list step() uses), and its neighbours
  const position = useMemo(() => {
    if (!shown) return null;
    const list = projects.filter((p) => matches(p, filter));
    const pool = list.some((p) => p.id === shown.id) ? list : projects;
    const index = pool.findIndex((p) => p.id === shown.id);
    const at = (by: number) => pool[(index + by + pool.length) % pool.length];
    return { index, total: pool.length, previous: at(-1), next: at(1) };
  }, [shown, projects, filter]);

  return (
    <>
      <div className="stage" aria-hidden="true">
        <canvas key={round} ref={canvasRef} />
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
        {/* no made-up time: the real one is written in as soon as the page runs */}
        <span className="bar-clock" ref={clockRef} aria-hidden="true">
          {"\u00a0"}
        </span>
        {/* there from the start, so the links beside it never move; it works once the city (and its sound) is ready */}
        <button
          type="button"
          className="bar-sound"
          disabled={!ready}
          aria-pressed={sound}
          aria-label="Sound"
          title={sound ? "Sound on" : "Sound off"}
          onClick={() => {
            runRef.current?.sound(!sound);
            setSound(!sound);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
            {sound ? (
              <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            ) : (
              <path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            )}
          </svg>
        </button>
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
        {/* a phone shows just the house */}
        <span className="home-label">Home</span>
      </button>

      <main>
        <section id="home" className="scene scene-home" aria-labelledby="name" tabIndex={-1}>
          <Laptop
            ref={screenRef}
            projects={projects}
            latest={latest}
            filter={filter}
            onFilter={setFilter}
            ready={ready}
            app={app}
            onApp={openApp}
            onProject={open}
          />
          <button
            type="button"
            className="note"
            ref={noteRef}
            // until the city is there, the note only says so
            aria-disabled={ready ? undefined : true}
            onClick={() => {
              // (the picture is there a moment before the city is: whoever is that quick leaves as soon as it is)
              if (!ready && !document.documentElement.classList.contains("ready")) return;
              if (runRef.current) runRef.current.outside();
              else go("about");
            }}
          >
            {ready ? (
              <>
                <span className="by-mouse">Click</span>
                <span className="by-hand">Tap</span> the window or scroll to go outside
              </>
            ) : (
              <>
                The city is loading
                <span className="dots" aria-hidden="true" />
              </>
            )}
          </button>
        </section>

        <section id="about" className="scene" aria-labelledby="about-title" tabIndex={-1}>
          <div className="board board-about" ref={(el) => { boardRefs.current.about = el; }}>
            <div className="about-photo">
              {/* (after everything the first screen needs: the scene asks for it when it prints the billboard) */}
              <Image src={portrait} alt="Borna working at a laptop" fill unoptimized loading="lazy" />
            </div>
            <div className="about-text">
              <h2 id="about-title">{ABOUT_TITLE}</h2>
              <AboutText />
            </div>
          </div>
        </section>

        <section id="skills" className="scene" aria-labelledby="skills-title" tabIndex={-1}>
          <div className="board board-skills" ref={(el) => { boardRefs.current.skills = el; }}>
            <h2 id="skills-title" className="sr-only">
              What I do
            </h2>
            <SkillsList />
          </div>
        </section>

        <section id="latest" className="scene" aria-labelledby="latest-title" tabIndex={-1}>
          <div
            className="board board-latest"
            ref={(el) => { boardRefs.current.latest = el; }}
            style={{ "--sign": latest.color } as CSSProperties}
          >
            <div className="latest-main">
              <LatestText project={latest} titleId="latest-title" />
            </div>
            {/* the same facts the project's own page gives, beside the words on a wide board */}
            <dl className="latest-facts">
              <div>
                <dt>Type</dt>
                <dd>{latest.categories.join(", ")}</dd>
              </div>
              {latest.language && (
                <div>
                  <dt>Built with</dt>
                  <dd>{latest.language}</dd>
                </div>
              )}
              {latest.dateLabel && (
                <div>
                  <dt>When</dt>
                  <dd>{latest.dateLabel}</dd>
                </div>
              )}
            </dl>
          </div>
        </section>

        <section
          id="projects"
          className="scene scene-projects"
          aria-labelledby="projects-title"
          tabIndex={-1}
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
                onPointerEnter={(event) => event.pointerType !== "touch" && setPointed(p.id)}
                onPointerLeave={() => setPointed(null)}
                onFocus={(event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  setFocused(p.id);
                  runRef.current?.showSign(p.id);
                }}
                onBlur={() => setFocused(null)}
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
            {/* the street is long: the list of every project is one step away */}
            <a
              className="hoarding-more"
              href="#index"
              onClick={(event) => {
                event.preventDefault();
                go("index");
              }}
            >
              The full list
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M6 13l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          </div>
        </section>

        <section id="index" className="index" aria-labelledby="index-title" tabIndex={-1}>
          {WORKING_ON_PROJECTS.length > 0 && (
            <>
              <h2>Working on now</h2>
              <ul className="index-list">
                {WORKING_ON_PROJECTS.map((p) => (
                  <li key={p.id}>
                    <i style={{ color: CATEGORY_COLOR[p.categories[0]] }} />
                    <a className="index-title" href={p.links[0]?.href}>
                      {p.title}
                    </a>
                    <span className="index-meta">
                      <span className="index-type">{p.categories.join(", ")}</span>
                    </span>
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

        <section id="contact" className="contact" aria-labelledby="contact-title" tabIndex={-1}>
          <div className="contact-text" ref={contactRef}>
            <div className="screen-bar">
              <b aria-hidden="true">Borna B. Afraz</b>
              <button type="button" onClick={() => toLaptop()}>
                Home screen
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="wallpaper" src={address("laptop-site.webp", false)} alt="" decoding="async" loading="lazy" />
            <div className="window window-contact" role="region" aria-labelledby="contact-title">
              <div className="window-bar">
                <button type="button" onClick={() => toLaptop()} aria-label="Close, back to the home screen" />
                <i />
                <i />
                <span>Contact</span>
              </div>
              <div className="window-body">
                <ContactText titleId="contact-title" />
                <button type="button" className="home-screen" onClick={() => toLaptop()}>
                  Back to the home screen
                </button>
              </div>
            </div>
            <ul className="files" aria-label="Folders">
              {APPS.map(([id, label, color]) => (
                <li key={id}>
                  <button type="button" onClick={() => toLaptop(id)} style={{ "--c": color } as CSSProperties}>
                    <Folder />
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      {/* the page's own footer, outside main so it is the page's contentinfo; it lies along the bottom of the contact page */}
      <footer className="site-footer">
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

      {sheet && <SiteSheet onClose={() => setApp(null)} />}
      <ProjectPanel ref={panelRef} project={shown} position={position} onClose={close} onStep={step} />
    </>
  );
}
