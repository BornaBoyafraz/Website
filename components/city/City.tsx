"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import portrait from "@/app/assets/Borna.jpeg";
import {
  BUILDING_BY_ID,
  BUILDING_SLOTS,
  LAYER_DEPTH,
  buildingAt,
  clamp01,
  ease,
  formatClock,
  mix,
  mixCamera,
  plane,
  project as toScreen,
  skyAt,
  type Camera,
} from "@/lib/city";
import type { CityProject } from "@/lib/cityProjects";
import { SITE } from "@/lib/constants";
import { CATEGORY_COLOR, FILTER_CATEGORIES, type Category } from "@/lib/projectCategory";
import { SKILLS } from "@/lib/skills";
import { WORKING_ON_PROJECTS } from "@/lib/workingOn";
import ProjectPanel from "./ProjectPanel";
import Room from "./Room";
import { createCity, type City as CityRenderer } from "./renderer";
import {
  BOARD_SPOT,
  SECTIONS,
  boardPresence,
  buildingShot,
  nameSpot,
  momentAt,
  openingFor,
  shotsFor,
  viewFor,
  type BoardId,
  type Layout,
  type SectionId,
} from "./shots";
import { paintName, paintSigns, placeSigns } from "./signs";

type Filter = "All" | Category;
const BOARDS: BoardId[] = ["about", "skills", "latest"];
const HASH = "#project-";
const NAV: [SectionId, string][] = [
  ["about", "About"],
  ["skills", "Skills"],
  ["latest", "Latest"],
  ["projects", "Projects"],
  ["contact", "Contact"],
];
const CONTACT_LINKS = [
  { label: "GitHub", href: SITE.github },
  { label: "LinkedIn", href: SITE.linkedin },
  { label: "X", href: SITE.x },
  { label: "Instagram", href: SITE.instagram },
];

const matches = (p: CityProject, f: Filter) => f === "All" || p.categories.includes(f);

export default function City({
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

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const boardRefs = useRef<Partial<Record<BoardId, HTMLDivElement | null>>>({});
  const signRefs = useRef<Map<string, HTMLAnchorElement>>(new Map());

  const signs = useMemo(() => placeSigns(projects), [projects]);
  const byBuilding = useMemo(
    () => new Map(signs.map((s) => [s.slot.id, s.project])),
    [signs]
  );
  const counts = useMemo(
    () =>
      (["All", ...FILTER_CATEGORIES] as Filter[]).map(
        (f) => [f, projects.filter((p) => matches(p, f)).length] as const
      ),
    [projects]
  );

  // The animation loop reads these without re-subscribing.
  const live = useRef({ filter, hovered, openId, signs, byBuilding });
  live.current = { filter, hovered, openId, signs, byBuilding };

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
      const list = projects.filter((p) => matches(p, live.current.filter));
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
    if (target) {
      setShown(target);
      root.classList.add("panel-open");
      if (!panel.open) panel.showModal();
      panel.classList.remove("leaving");
      panel.scrollTop = 0;
      return;
    }
    root.classList.remove("panel-open");
    if (!panel.open) return;
    panel.classList.add("leaving");
    const timer = setTimeout(() => panel.close(), 260);
    return () => clearTimeout(timer);
  }, [openId, projects]);

  /* --------------------------------------------------------- the scene */

  useEffect(() => {
    const canvas = canvasRef.current!;
    const room = roomRef.current!;
    const root = document.documentElement;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    root.classList.add("live");

    let city: CityRenderer | null = null;
    let disposed = false;
    let raf = 0;
    let layout!: Layout;
    const touch = window.matchMedia("(pointer: coarse)");
    let sized = { w: 0, h: 0 };
    let shots!: ReturnType<typeof shotsFor>;
    const tops = {} as Record<SectionId, number>;
    let nameAt = "";

    const measure = () => {
      const w = root.clientWidth;
      // The scene fills the tallest the screen can be. The window is sized for
      // the shortest, so a phone's address bar sliding away moves nothing.
      const h = canvas.clientHeight || window.innerHeight;
      const now = window.innerHeight;
      const same = touch.matches && w === sized.w && Math.abs(now - sized.h) < 140;
      sized = { w, h: same ? Math.min(now, sized.h) : now };
      const opening = openingFor(w, sized.h);
      const view = viewFor(w, h, opening);
      const out = Math.max(w / 1800, h / (view.portrait ? 1240 : 1160)) / view.base;

      const boardW = (id: BoardId) => boardRefs.current[id]?.offsetWidth ?? w;
      const skillScale = view.portrait
        ? 2
        : Math.min((Math.min(w * 0.74, 1040)) / 338, (h * 0.74) / 219);
      root.style.setProperty("--skill-row", `${(54.8 * skillScale).toFixed(2)}px`);
      root.style.setProperty(
        "--skill-w",
        `${Math.round(view.portrait ? w - 24 : 338 * skillScale)}px`
      );
      const boardScale: Layout["boardScale"] = {
        about: Math.max(boardW("about") / 400, view.base * out * 1.5),
        skills: skillScale,
        latest: Math.max(boardW("latest") / 340, view.base * out * 1.6),
      };
      const boardSize = {} as Layout["boardSize"];
      for (const id of BOARDS) {
        const el = boardRefs.current[id];
        boardSize[id] = { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 };
      }
      layout = { view, opening, boardScale, boardSize, out };
      shots = shotsFor(layout);
      for (const id of SECTIONS) {
        const el = document.getElementById(id);
        tops[id] = el ? el.getBoundingClientRect().top + window.scrollY : 0;
      }

      const ratio = Math.min(window.devicePixelRatio || 1, w < 820 ? 2 : 1.75);
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      const set = (k: string, v: number) => room.style.setProperty(k, `${v}px`);
      set("--ol", opening.l);
      set("--ot", opening.t);
      set("--ow", opening.w);
      set("--oh", opening.h);
      root.style.setProperty("--oh", `${opening.h}px`);
      root.style.setProperty("--ot", `${opening.t}px`);
      root.style.setProperty("--ol", `${opening.l}px`);
      root.classList.toggle("tight", opening.h < 340);
      const spot = nameSpot(layout, shots);
      if (city && nameAt !== `${spot.left},${spot.top}`) {
        nameAt = `${spot.left},${spot.top}`;
        city.setName(paintName(spot, signFont));
      }
    };

    measure();

    const resize = new ResizeObserver(() => measure());
    resize.observe(document.body);
    BOARDS.forEach((id) => {
      const el = boardRefs.current[id];
      if (el) resize.observe(el);
    });
    window.addEventListener("resize", measure);

    /* pointer: lean a little, and find the building under the cursor */
    const lean = { x: 0, y: 0, tx: 0, ty: 0 };
    let camera: Camera = shots.home.from;
    let clickable = true;
    const overUi = (e: PointerEvent | MouseEvent) =>
      e.target instanceof Element && !!e.target.closest("a,button,dialog,.board,.index,.contact-text,.hoarding,.bar");
    const find = (e: PointerEvent | MouseEvent) => {
      if (!clickable || live.current.openId || overUi(e)) return null;
      if (room.dataset.in === "1") {
        const o = layout.opening;
        if (e.clientX < o.l || e.clientX > o.l + o.w || e.clientY < o.t || e.clientY > o.t + o.h) return null;
      }
      const b = buildingAt(camera, layout.view, e.clientX, e.clientY);
      return b ? live.current.byBuilding.get(b.id) ?? null : null;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      lean.tx = e.clientX / layout.view.w - 0.5;
      lean.ty = e.clientY / layout.view.h - 0.5;
      if (e.target instanceof Element && e.target.closest(".sign-link")) return;
      const p = find(e);
      setHovered(p?.id ?? null);
      root.classList.toggle("over-building", !!p);
    };
    const onClick = (e: MouseEvent) => {
      const p = find(e);
      if (p) open(p.id);
    };
    window.addEventListener("pointermove", onMove);
    document.addEventListener("click", onClick);

    /* loop */
    const lit = new Float32Array(BUILDING_SLOTS).fill(1);
    const power = new Float32Array(BUILDING_SLOTS).fill(-1);
    const seeds = Array.from({ length: BUILDING_SLOTS }, (_, i) => (Math.sin(i * 127.1) * 43758.5) % 1).map(Math.abs);
    let y = window.scrollY;
    let visit = 0; // 0 = following the scroll, 1 = in front of the open building
    let visitCam: Camera | null = null;
    let last = performance.now();
    let lastSection: SectionId | null = null;
    let lastClock = "";
    let lastSoft = -1;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const jump = still.matches;
      const { view } = layout;
      const state = live.current;

      const target = window.scrollY;
      y = jump || Math.abs(target - y) < 0.4 ? target : mix(target, y, Math.exp(-dt * 7.5));
      const m = momentAt(y, tops, shots, view.h, jump);

      // walking up to a building
      const openProject = state.openId ? projects.find((p) => p.id === state.openId) : null;
      if (openProject?.slot) {
        const el = panelRef.current;
        const sign = state.signs.find((s) => s.project.id === openProject.id)!.box;
        const goal = buildingShot(layout, openProject.slot, sign, {
          w: el?.offsetWidth ?? 0,
          h: el?.offsetHeight ?? 0,
        });
        visitCam = visitCam && visit > 0.02 && !jump ? mixCamera(goal, visitCam, Math.exp(-dt * 4)) : goal;
      }
      const going = openProject?.slot ? 1 : 0;
      visit = jump ? going : clamp01(visit + (going ? dt / 1.25 : -dt / 0.95));
      const v = ease(visit);
      camera = visitCam && v > 0 ? mixCamera(m.camera, visitCam, v) : m.camera;

      if (!jump) {
        const k = 1 - Math.exp(-dt * 4);
        lean.x += (lean.tx - lean.x) * k;
        lean.y += (lean.ty - lean.y) * k;
        const reach = 26 * (1 - clamp01(Math.abs(camera.f)) * 0.75);
        camera = { ...camera, x: camera.x + lean.x * reach, y: camera.y + lean.y * reach * 0.5 };
      }

      const inRoom = m.room * (1 - clamp01(v * 2.4));
      const sky = skyAt(m.t);

      // who is lit
      const presence = Object.fromEntries(BOARDS.map((id) => [id, boardPresence(id, m) * (1 - clamp01(v * 3))])) as Record<BoardId, number>;
      lit.fill(1);
      power.fill(-1);
      for (const { project: p, slot } of state.signs) {
        const i = BUILDING_BY_ID.get(slot.id)!.index;
        const isHot = p.id === state.hovered || p.id === state.openId;
        const isOff = state.filter !== "All" && !matches(p, state.filter) && m.t > 0.85;
        const start = 0.3 + seeds[i] * 0.4;
        let on = clamp01((sky.lights - start) / 0.07);
        if (on > 0 && on < 1 && !jump) on *= Math.sin(now * 0.05 + i * 9) > -0.2 ? 1 : 0.15;
        power[i] = isOff && !isHot ? 0 : isHot ? Math.max(1.25, on) : on;
        lit[i] = isHot ? 1.5 : isOff ? 0.12 : 1;
      }
      if (presence.latest > 0.02) power[BUILDING_BY_ID.get("slab")!.index] = -presence.latest;
      if (presence.about > 0.02) power[BUILDING_BY_ID.get("front-left")!.index] = -1;
      if (presence.skills > 0.02) lit[BUILDING_BY_ID.get("brick")!.index] = 0.5;

      const near = (depth: number) => {
        const r = (depth - camera.f) / depth;
        return ease(clamp01((r - 0.08) / 0.16));
      };
      const soft =
        (m.at === "contact" ? 1 : m.at === "index" ? clamp01((m.leave - 0.72) / 0.28) : 0) * (1 - v);
      city?.draw({
        camera,
        view,
        sky,
        time: jump ? 0 : now / 1000,
        layerAlpha: [1, near(LAYER_DEPTH[1]), near(LAYER_DEPTH[2])],
        // phones only have sky enough for the name at the window
        nameOn:
          (1 - ease(clamp01(camera.f / 0.42))) *
          (1 - soft) *
          (view.portrait ? clamp01(m.room * 3) : 1),
        dim: m.at === "index" ? 0.35 * Math.min(1, m.hold * 4) * (1 - m.leave) : 0,
        lit,
        signs: power,
      });

      // signs you can tab to and click
      const signsLive = (m.at === "home" || m.at === "projects" || (m.at === "latest" && m.leave > 0.7)) && v < 0.02;
      clickable = signsLive;
      for (const { project: p, slot, box } of state.signs) {
        const el = signRefs.current.get(p.id);
        if (!el) continue;
        const depth = LAYER_DEPTH[BUILDING_BY_ID.get(slot.id)!.layer - 1];
        const at = toScreen(camera, view, depth, box.x, box.y);
        el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
        el.style.width = `${(box.w * at.scale).toFixed(1)}px`;
        el.style.height = `${(box.h * at.scale).toFixed(1)}px`;
        el.style.pointerEvents = signsLive ? "auto" : "none";
      }

      // boards, fixed to their buildings
      for (const id of BOARDS) {
        const el = boardRefs.current[id];
        if (!el) continue;
        const a = presence[id];
        if (a <= 0.001) {
          if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
          continue;
        }
        const spot = BOARD_SPOT[id];
        const size = layout.boardSize[id];
        const p = toScreen(camera, view, spot.depth, view.portrait ? spot.xPortrait : spot.x, spot.y);
        const k = p.scale / layout.boardScale[id];
        el.style.visibility = "visible";
        el.style.opacity = a.toFixed(3);
        el.style.transform = `translate(${(p.x - size.w / 2).toFixed(2)}px, ${(p.y - size.h).toFixed(2)}px) scale(${k.toFixed(4)})`;
      }

      // the room
      room.style.visibility = inRoom > 0.001 ? "visible" : "hidden";
      room.dataset.in = inRoom > 0.5 ? "1" : "0";
      room.dataset.night = m.t > 0.8 ? "1" : "0";
      if (inRoom > 0.001) {
        const out = 1 - inRoom;
        room.style.setProperty("--zoom", (1 + out * out * 2.4 + out * 0.5).toFixed(4));
        room.style.setProperty("--fade", clamp01(inRoom * 5).toFixed(3));
        room.style.setProperty("--open", Math.max(m.open, clamp01(v * 4)).toFixed(4));
        room.style.setProperty("--night", sky.night.toFixed(3));
      }
      // pull focus from the city to the glass
      canvas.style.filter =
        soft > 0.02
          ? `blur(${(soft * 8).toFixed(1)}px) brightness(${(1 - soft * 0.42).toFixed(2)})`
          : "";
      if (soft !== lastSoft) {
        lastSoft = soft;
        root.style.setProperty("--glass", clamp01((soft - 0.35) / 0.65).toFixed(3));
      }

      const label = formatClock(sky.clock);
      if (label !== lastClock && clockRef.current) {
        clockRef.current.textContent = lastClock = label;
      }
      const current = m.leave > 0.6 ? SECTIONS[SECTIONS.indexOf(m.at) + 1] ?? m.at : m.at;
      if (current !== lastSection) {
        lastSection = current;
        setSection(current);
        if (current !== "home" && current !== "projects") {
          root.classList.remove("over-building");
          setHovered(null);
        }
      }
    };

    const visibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };
    document.addEventListener("visibilitychange", visibility);
    raf = requestAnimationFrame(tick);

    (async () => {
      try {
        await document.fonts.load(`40px ${signFont}`);
        if (disposed) return;
        const { art, lookup } = paintSigns(live.current.signs, signFont);
        const spot = nameSpot(layout, shots);
        nameAt = `${spot.left},${spot.top}`;
        const name = paintName(spot, signFont);
        const made = await createCity(canvas, Math.max(root.clientWidth, window.innerHeight) < 1000, { signs: art, lookup, name });
        if (disposed) {
          made?.destroy();
          return;
        }
        city = made;
        if (!made) root.classList.add("flat");
      } catch (error) {
        console.error("The city could not be drawn, showing the still photo.", error);
        root.classList.add("flat");
      }
      measure();
      requestAnimationFrame(() => root.classList.add("ready"));
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("click", onClick);
      document.removeEventListener("visibilitychange", visibility);
      root.classList.remove("live", "ready", "flat", "over-building", "panel-open");
      city?.destroy();
    };
  }, [projects, signFont, open]);

  const caption = projects.find((p) => p.id === hovered) ?? null;
  const visible = projects.filter((p) => matches(p, filter));

  return (
    <>
      <div className="stage" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>

      <header className="bar">
        <a href="#home" className="bar-name">
          Borna B. Afraz
        </a>
        <span className="bar-clock" ref={clockRef} aria-hidden="true">
          7:10 am
        </span>
        <nav aria-label="Sections">
          {NAV.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={section === id || (id === "projects" && section === "index") ? "true" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
      </header>

      <main>
        <section id="home" className="scene scene-home" aria-labelledby="name">
          <Room innerRef={roomRef}>
            <div className="below-day">
              <h1 id="name" className="sr-only">
                Borna B. Afraz
              </h1>
              <p className="lead">
                Software developer working in Python, machine learning and
                games. I turn experiments, game mechanics and algorithmic ideas
                into focused software people can actually use.
              </p>
              <p className="hint">
                Every sign out there is something I built. Pick one to go
                straight to it, or scroll to climb out the window.
              </p>
            </div>
            <footer className="below-night">
              <span>© {year} Borna B. Afraz</span>
              <a href="https://unsplash.com/photos/gOq27RHoL3s" target="_blank" rel="noopener noreferrer">
                Photo of Toronto by Zia Syed
              </a>
            </footer>
          </Room>
        </section>

        <section id="about" className="scene" aria-labelledby="about-title">
          <div className="board board-about" ref={(el) => { boardRefs.current.about = el; }}>
            <div className="about-photo">
              <Image src={portrait} alt="Borna working at a laptop" fill sizes="(max-width: 820px) 92vw, 380px" placeholder="blur" />
            </div>
            <div className="about-text">
              <h2 id="about-title">Turning ideas into working systems.</h2>
              <p>
                I am a developer focused on building practical software using
                Python. My work includes machine learning experiments, game
                development, and small tools designed to solve real problems
                quickly.
              </p>
              <p>
                I enjoy turning ideas into working systems using algorithmic
                thinking and a rapid VibeCoding approach. My goal is to keep
                building projects that combine creativity, automation, and
                intelligent problem-solving.
              </p>
            </div>
            <Posts />
          </div>
        </section>

        <section id="skills" className="scene" aria-labelledby="skills-title">
          <div className="board board-skills" ref={(el) => { boardRefs.current.skills = el; }}>
            <h2 id="skills-title" className="sr-only">
              What I do
            </h2>
            <ul>
              {SKILLS.map((skill) => (
                <li key={skill.name}>
                  <h3>{skill.name}</h3>
                  <p>{skill.detail}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="latest" className="scene" aria-labelledby="latest-title">
          <div
            className="board board-latest"
            ref={(el) => { boardRefs.current.latest = el; }}
            style={{ "--sign": latest.color } as CSSProperties}
          >
            <p className="latest-kicker">
              Latest work{latest.dateLabel ? `, ${latest.dateLabel}` : ""}
            </p>
            <h2 id="latest-title">{latest.title}</h2>
            <p className="latest-text">{latest.description}</p>
            <div className="latest-links">
              {[...latest.links].reverse().map((link) => (
                <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                  {link.label}
                </a>
              ))}
            </div>
            <Posts />
          </div>
        </section>

        <section id="projects" className="scene scene-projects" aria-labelledby="projects-title">
          <nav className="signs" aria-label="Projects on the skyline">
            {signs.map(({ project: p }) => (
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
                  event.stopPropagation();
                  open(p.id);
                }}
                onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(p.id)}
                onPointerLeave={() => setHovered(null)}
                onFocus={(event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  setHovered(p.id);
                  if (section !== "home" && section !== "projects") {
                    document.getElementById("projects")?.scrollIntoView();
                  }
                }}
                onBlur={() => setHovered(null)}
              >
                <span className="sr-only">{p.title}</span>
              </a>
            ))}
          </nav>
          <div className="hoarding">
            <h2 id="projects-title">Projects</h2>
            <FilterButtons counts={counts} filter={filter} onChange={setFilter} />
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
            <FilterButtons counts={counts} filter={filter} onChange={setFilter} />
          </div>
          <ul className="index-list">
            {visible.map((p) => (
              <li key={p.id}>
                <i style={{ background: p.color }} />
                <a
                  className="index-title"
                  href={`${HASH}${p.id}`}
                  onClick={(event) => {
                    event.preventDefault();
                    open(p.id);
                  }}
                >
                  {p.title}
                </a>
                <span className="index-type">{p.categories.join(", ")}</span>
                <span className="index-date">{p.dateLabel}</span>
              </li>
            ))}
          </ul>
        </section>

        <section id="contact" className="contact" aria-labelledby="contact-title">
          <div className="contact-text">
            <h2 id="contact-title">Stay in touch with me.</h2>
            <p>
              I am always excited to connect, collaborate, and explore new
              opportunities. Whether you have a project in mind, an idea to
              build, or just want to talk about technology, I would be happy to
              hear from you.
            </p>
            <p>
              I may not be a coffee person, but I am always ready to stay
              focused and work alongside you as long as it takes to get the job
              done.
            </p>
            <a className="contact-mail" href={SITE.mailto}>
              {SITE.email}
            </a>
            <ul>
              {CONTACT_LINKS.map((link) => (
                <li key={link.label}>
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <p
        className="caption"
        aria-hidden="true"
        data-on={caption && (section === "home" || section === "projects") ? "1" : "0"}
        data-raised={section === "projects" ? "1" : "0"}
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

function Posts() {
  return (
    <div className="posts" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

function FilterButtons({
  counts,
  filter,
  onChange,
}: {
  counts: (readonly [Filter, number])[];
  filter: Filter;
  onChange: (f: Filter) => void;
}) {
  return (
    <div className="filters" role="group" aria-label="Show projects by type">
      {counts.map(([name, count]) => (
        <button
          key={name}
          type="button"
          aria-pressed={filter === name}
          onClick={() => onChange(name)}
          style={name === "All" ? undefined : ({ "--c": CATEGORY_COLOR[name] } as CSSProperties)}
        >
          {name} <span>{count}</span>
        </button>
      ))}
    </div>
  );
}
