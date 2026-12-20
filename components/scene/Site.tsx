"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { address } from "./files";

/** The design bornaba.com had before this one, as plain files (made by tools/editorial.sh). */
export const SITE_PAGE = "/editorial/index.html";
const SITE_TITLE = "The previous website of Borna B. Afraz";
/** How wide the MacBook's display is for the site, in the site's own pixels */
const WIDE = 1360;

/** On a slow connection, or one that is paid for, the picture does until somebody wants the real thing. */
const sparing = () => {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || /2g|3g/.test(c.effectiveType ?? ""));
};
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Makes the site at home in a frame: nothing in it can lead the frame away, and the keys it does not need go on to the page. */
function settleIn(view: Window) {
  const { document: doc } = view;
  view.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest?.("a");
    const to = link?.getAttribute("href");
    if (!link || !to || event.defaultPrevented) return;
    if (to.startsWith("#")) {
      // there, but without a step for the back button to take (a bare "#about" would be read from this page's address)
      event.preventDefault();
      view.location.replace(new URL(to, view.location.href));
    } else {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  });
  view.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" && event.key !== "Tab") return;
      // Escape first closes a menu of the site's own, or empties its search box
      const typed = (doc.activeElement as HTMLInputElement | null)?.value;
      if (event.key === "Escape" && (typed || doc.querySelector('[aria-haspopup][aria-expanded="true"]'))) return;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: event.key }));
    },
    true
  );
  view.addEventListener("pointerdown", () => window.dispatchEvent(new Event("pointerdown")));
}

/** On a phone the MacBook is too small to read from: there the site gets the whole screen. */
export function SiteSheet({ onClose }: { onClose: () => void }) {
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => sheet.current?.showModal(), []);
  return (
    <dialog
      className="site-sheet"
      ref={sheet}
      aria-label={SITE_TITLE}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="screen-bar">
        <b aria-hidden="true">Borna B. Afraz</b>
        <button type="button" onClick={onClose}>
          Back to the desk
        </button>
      </div>
      <iframe
        src={SITE_PAGE}
        title={SITE_TITLE}
        onLoad={(event) => {
          const view = event.currentTarget.contentDocument?.defaultView;
          if (view) settleIn(view);
        }}
      />
    </dialog>
  );
}

type Props = {
  /** The room is drawn, so there is time for this */
  ready: boolean;
  /** The laptop is up close with no window open: the site is the visitor's to use */
  inUse: boolean;
  /** The laptop stands on the desk */
  onDesk: boolean;
  onOpen: () => void;
  /** Whether there is room for the dock: at the top, on the way up, or with the pointer at the bottom edge */
  onDock: (shown: boolean) => void;
};

/** The website on the MacBook: its picture first, then the page itself, to scroll and to use. */
export default function Site({ ready, inUse, onDesk, onOpen, onDock }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const glass = useRef<HTMLButtonElement>(null);
  const [wanted, setWanted] = useState(false);
  const [there, setThere] = useState(false);
  const failed = useRef(false);
  const dock = useRef({ up: true, edge: false, mark: 0, timer: 0 });
  const tell = useRef(onDock);
  tell.current = onDock;

  // not before the room is drawn, and only while nothing moves: a flight never waits for it
  useEffect(() => {
    if (!ready || wanted) return;
    let timer = 0;
    const look = () => {
      const root = document.documentElement;
      // (a phone has the site on its whole screen instead, so the picture is enough there)
      const phone = root.classList.contains("portrait") && window.matchMedia("(pointer: coarse)").matches;
      const resting = !document.hidden && window.scrollY < 2 && !root.classList.contains("away");
      if (!phone && (inUse || (resting && !sparing()))) setWanted(true);
      else timer = window.setTimeout(look, 1500);
    };
    if (inUse) return look();
    timer = window.setTimeout(look, 1500);
    return () => clearTimeout(timer);
  }, [ready, wanted, inUse]);

  // laid out as on a real screen, and scaled to whatever size the display is drawn at
  useLayoutEffect(() => {
    const fit = () => {
      const { offsetWidth: w, offsetHeight: h } = box.current!;
      if (!w || !frame.current) return;
      frame.current.style.height = `${Math.ceil((h * WIDE) / w)}px`;
      frame.current.style.transform = `scale(${w / WIDE})`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [wanted]);

  useEffect(() => () => clearTimeout(dock.current.timer), []);
  const show = () => tell.current(dock.current.up || dock.current.edge);
  /** How far down the display the pointer is, 0 to 1: the dock comes at the edge, and stays while the pointer is about where it is */
  const near = (down: number) => {
    dock.current.edge = down > (dock.current.edge ? 0.84 : 0.95);
    show();
  };
  const loaded = async () => {
    const doc = frame.current?.contentDocument;
    const view = doc?.defaultView;
    failed.current = !view || !doc.querySelector("main");
    if (!view || failed.current) return; // not the site: the picture stays
    settleIn(view);
    const d = dock.current;
    view.addEventListener(
      "scroll",
      () => {
        // (a finger can pull the page past its end, and it springs back: that is no way up)
        const y = Math.min(Math.max(0, view.scrollY), doc.documentElement.scrollHeight - view.innerHeight);
        if (y > 40 && Math.abs(y - d.mark) < 24) return;
        d.up = y <= 40 || y < d.mark;
        d.mark = y;
        show();
        // in the middle of the site it does not stay for long (a finger has no bottom edge to call it back from: there it stays)
        clearTimeout(d.timer);
        if (d.up && y > 40 && !window.matchMedia("(pointer: coarse)").matches)
          d.timer = window.setTimeout(() => {
            d.up = false;
            show();
          }, 3000);
      },
      { passive: true }
    );
    view.addEventListener("pointermove", (event) => event.pointerType !== "touch" && near(event.clientY / view.innerHeight));
    doc.documentElement.addEventListener("pointerleave", () => near(0));
    // its fonts, and its own entrance, happen behind the picture
    await doc.fonts.ready;
    setTimeout(() => setThere(true), 900);
  };

  // the keyboard goes to the site when the laptop comes close, and back to the laptop when it is left
  const used = useRef(false);
  useEffect(() => {
    if (inUse && there && !document.activeElement?.closest(".files")) frame.current?.contentWindow?.focus();
    if (onDesk && used.current && document.documentElement.classList.contains("keys")) glass.current?.focus({ preventScroll: true });
    used.current = !onDesk;
  }, [inUse, onDesk, there]);

  // on the desk, the wheel over the display turns the site's pages and not the world's
  useEffect(() => {
    const display = box.current?.closest<HTMLElement>(".screen");
    if (!display || !onDesk) return;
    let at = 0;
    let to = 0;
    let raf = 0;
    let last = 0;
    const step = (now: number) => {
      const view = frame.current?.contentWindow;
      // (a frame's own time can be from just before the wheel turned)
      at += (to - at) * (1 - Math.exp(-Math.max(0, now - last) / 55));
      last = now;
      if (Math.abs(to - at) < 0.5 || still()) at = to;
      view?.scrollTo({ top: at, behavior: "instant" });
      raf = at === to ? 0 : requestAnimationFrame(step);
    };
    const wheel = (event: WheelEvent) => {
      // (arriving through the window, the wheel still belongs to the way in)
      if (event.ctrlKey || window.scrollY > 2 || failed.current) return;
      event.preventDefault();
      event.stopPropagation();
      setWanted(true);
      const view = frame.current?.contentWindow;
      if (!there || !view) return;
      const end = view.document.documentElement.scrollHeight - view.innerHeight;
      if (!raf) at = to = view.scrollY;
      // the display is small from here, so a turn of the wheel goes twice as far on it
      const turn = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? view.innerHeight : 2);
      to = Math.min(end, Math.max(0, to + turn));
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };
    display.addEventListener("wheel", wheel, { passive: false });
    return () => {
      display.removeEventListener("wheel", wheel);
      cancelAnimationFrame(raf);
    };
  }, [there, onDesk]);

  return (
    <>
      <div className="site" ref={box} data-there={there ? "1" : "0"}>
        <picture>
          {/* (a phone never shows it wider than itself: its own version, if there is one) */}
          <source media="(max-aspect-ratio: 9/10) and (max-width: 500px)" srcSet={address("laptop-site.webp", true)} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="wallpaper" src={address("laptop-site.webp", false)} alt="" decoding="async" fetchPriority="high" />
        </picture>
        {wanted && (
          <iframe
            ref={frame}
            src={SITE_PAGE}
            title={SITE_TITLE}
            style={{ width: WIDE }}
            onLoad={loaded}
            // from the desk it is only looked at (React 18 knows no inert prop, so it is written as in HTML)
            {...(inUse ? {} : ({ inert: "", "aria-hidden": true } as Record<string, unknown>))}
          />
        )}
      </div>
      {onDesk && (
        <button
          type="button"
          className="site-glass"
          ref={glass}
          onClick={onOpen}
          onPointerMove={(event) => event.pointerType !== "touch" && near(event.nativeEvent.offsetY / event.currentTarget.offsetHeight)}
          onPointerLeave={() => near(0)}
          aria-label="Use the laptop: the previous website is on it"
        />
      )}
    </>
  );
}
