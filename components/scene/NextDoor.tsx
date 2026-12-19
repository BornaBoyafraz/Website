import type { CSSProperties } from "react";
import type { CityProject } from "@/lib/cityProjects";
import HungPrint from "./HungPrint";

/** A number that is always the same for the same project: what its front is built of, which windows are lit */
function hash(id: string, i = 0) {
  let s = i * 7919 + 13;
  for (const ch of id) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return s;
}

/** The front of a project's building: a row of windows, its sign, and the glass doors to its own gallery */
function House({ project, label, onClick }: { project: CityProject; label: string; onClick: () => void }) {
  const letters = Math.max(...project.sign.map((l) => l.length));
  return (
    <button
      type="button"
      className="house"
      data-built={hash(project.id) % 3}
      style={{ "--c": project.color, "--letters": letters, "--lines": project.sign.length } as CSSProperties}
      onClick={onClick}
    >
      <span className="front" aria-hidden="true">
        <span className="windows">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} className={hash(project.id, i + 1) % 7 < 2 ? "lit" : undefined} />
          ))}
        </span>
        <span className="neon">
          {project.sign.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </span>
        <span className="doors">
          <HungPrint project={project} />
          <i />
          <i />
        </span>
      </span>
      <span className="house-name">
        {label}{" "}
        <b>{project.title}</b>
      </span>
    </button>
  );
}

/** The way on: the projects in the buildings on either side, seen from the pavement at night */
export default function NextDoor({ next, previous, onStep }: { next: CityProject; previous: CityProject | null; onStep: (by: 1 | -1) => void }) {
  return (
    <nav className="next-door" aria-label="More projects">
      {previous && <House project={previous} label="Back one door" onClick={() => onStep(-1)} />}
      <House project={next} label="Next door" onClick={() => onStep(1)} />
    </nav>
  );
}
