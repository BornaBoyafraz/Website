"use client";

import Image from "next/image";
import { forwardRef, useEffect, useRef, useState, type CSSProperties } from "react";
import portrait from "@/app/assets/borna.webp";
import type { CityProject } from "@/lib/cityProjects";
import { AboutText, ABOUT_TITLE, ContactText, FilterButtons, LatestText, ProjectRows, SkillsList, type Filter } from "./copy";
import Site from "./Site";

export type App = "about" | "skills" | "latest" | "projects" | "contact";
export const APPS: [id: App, label: string, color: string][] = [
  ["about", "Who I am", "#8fd0ff"],
  ["skills", "What I do", "#5feaae"],
  ["latest", "Latest work", "#ff76b0"],
  ["projects", "Projects", "#ffb81c"],
  ["contact", "Contact", "#f3f6fb"],
];

type Props = {
  projects: CityProject[];
  latest: CityProject;
  filter: Filter;
  onFilter: (f: Filter) => void;
  /** The room is drawn and the page has time for the website on the display */
  ready: boolean;
  /** "desktop" is the laptop up close with no window open; null is the laptop on the desk */
  app: App | "desktop" | null;
  onApp: (app: App | "desktop" | null) => void;
  onProject: (id: string) => void;
};

/** What is on the MacBook's display. */
const Laptop = forwardRef<HTMLDivElement, Props>(function Laptop(
  { projects, latest, filter, onFilter, ready, app, onApp, onProject },
  ref
) {
  const current = APPS.find(([id]) => id === app)?.[0] ?? null;

  // a window that was closed stays for a moment, to be seen closing
  const [leaving, setLeaving] = useState<App | null>(null);
  const last = useRef<App | null>(null);
  const folders = useRef<Partial<Record<App, HTMLButtonElement | null>>>({});
  useEffect(() => {
    const before = last.current;
    last.current = current;
    if (current || !before) return setLeaving(null);
    // the keyboard goes back to the folder the window came from
    if (document.documentElement.classList.contains("keys")) folders.current[before]?.focus({ preventScroll: true });
    setLeaving(before);
    const timer = setTimeout(() => setLeaving(null), 220);
    return () => clearTimeout(timer);
  }, [current]);
  const open = APPS.find(([id]) => id === (current ?? leaving));
  // the dock slides out of the way of whoever is reading the site
  const [dock, setDock] = useState(true);

  return (
    <div className="screen" ref={ref} data-near={app ? "1" : "0"} data-open={current ? "1" : "0"} data-dock={dock ? "1" : "0"}>
      <div className="screen-in">
        <div className="screen-bar">
          {/* the same words as the h1 below: read once */}
          <b aria-hidden="true">Borna B. Afraz</b>
          {app && (
            <button type="button" onClick={() => onApp(null)}>
              Back to the desk
            </button>
          )}
        </div>

        <h1 id="name">
          Borna B. <span>Afraz</span>
        </h1>
        <p className="lead">
          Software developer working in Python, machine learning and games.
          <span>
            {" "}
            I turn experiments, game mechanics and algorithmic ideas into focused
            software people can actually use.
          </span>
        </p>

        <ul className="files">
          {APPS.map(([id, label, color]) => (
            <li key={id}>
              <button
                type="button"
                ref={(el) => {
                  folders.current[id] = el;
                }}
                onClick={() => onApp(id)}
                tabIndex={current ? -1 : undefined}
                style={{ "--c": color } as CSSProperties}
              >
                <Folder />
                {label}
              </button>
            </li>
          ))}
        </ul>

        {/* after the folders, so the keyboard does not have to go through the whole site to reach them */}
        <Site ready={ready} inUse={app === "desktop"} onDesk={app === null} onOpen={() => onApp("desktop")} onDock={setDock} />

        {open && (
          <div
            className={`window window-${open[0]}${current ? "" : " closing"}`}
            role="region"
            aria-label={open[1]}
            key={open[0]}
            style={{ "--from": `${10 + APPS.indexOf(open) * 20}%` } as CSSProperties}
            // a window on its way out can't be reached; the keyboard has gone back to its folder
            // (React 18 knows no inert prop, so the attribute is written as it is in HTML)
            {...(current ? {} : ({ inert: "", "aria-hidden": true } as Record<string, unknown>))}
          >
            <div className="window-bar">
              {/* only a window that is opening takes the keyboard, so a closing one can't take it back */}
              <button type="button" onClick={() => onApp("desktop")} aria-label="Close window" autoFocus={current !== null} />
              <i />
              <i />
              <span>{open[1]}</span>
            </div>
            <div className="window-body">
              {open[0] === "about" && (
                <>
                  <div className="window-photo">
                    <Image src={portrait} alt="Borna working at a laptop" fill unoptimized priority />
                  </div>
                  <div>
                    <h2>{ABOUT_TITLE}</h2>
                    <AboutText />
                  </div>
                </>
              )}
              {open[0] === "skills" && <SkillsList />}
              {open[0] === "latest" && <LatestText project={latest} inWindow />}
              {open[0] === "projects" && (
                <>
                  <FilterButtons projects={projects} filter={filter} onChange={onFilter} />
                  <ProjectRows projects={projects} filter={filter} onOpen={onProject} />
                </>
              )}
              {open[0] === "contact" && <ContactText />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export function Folder() {
  return (
    <svg viewBox="0 0 64 50" aria-hidden="true">
      <path d="M3 7a4 4 0 0 1 4-4h16l6 6h28a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" fill="color-mix(in srgb, var(--c), #000 26%)" />
      <path d="M3 18a3 3 0 0 1 3-3h52a3 3 0 0 1 3 3v25a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" fill="var(--c)" />
    </svg>
  );
}

export default Laptop;
