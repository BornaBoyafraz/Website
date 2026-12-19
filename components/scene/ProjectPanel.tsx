"use client";

import { forwardRef, useEffect, useRef, useState, type CSSProperties } from "react";
import type { CityProject } from "@/lib/cityProjects";
import ProjectExhibit from "./ProjectExhibit";

type Props = {
  project: CityProject | null;
  /** Where it is among the projects Previous and Next step through, and which those are */
  position: { index: number; total: number; previous: CityProject; next: CityProject } | null;
  onClose: () => void;
  onStep: (by: 1 | -1) => void;
};

/** How long the words take to go before the next project's come (project.css fades them) */
const SWITCH = 130;

/**
 * A project, opened: what you read once you stand in its gallery. The dialog fills the screen and is
 * see-through, so the room in the city stays around it; without the city it brings its own dark wall.
 */
const ProjectPanel = forwardRef<HTMLDialogElement, Props>(function ProjectPanel(
  { project, position, onClose, onStep },
  ref
) {
  const id = project?.id;
  const bodyRef = useRef<HTMLElement>(null);
  // a new project: the reader starts at its title, unless Previous or Next at the top brought it, and keeps the keyboard
  useEffect(() => {
    if (!id || document.activeElement?.closest(".panel-top")) return;
    bodyRef.current?.querySelector<HTMLElement>("#panel-title")?.focus({ preventScroll: true });
  }, [id]);

  // from one project to the next the words cross over quickly; only the first one gets the whole arrival
  const [switched, setSwitched] = useState(false);
  const [going, setGoing] = useState<string | null>(null);
  const timer = useRef<{ id: number; run: () => void } | null>(null);
  useEffect(() => () => clearTimeout(timer.current?.id), []);
  const step = (by: 1 | -1) => {
    // pressed again before the last one was through: that one goes now
    if (timer.current) {
      clearTimeout(timer.current.id);
      timer.current.run();
    }
    const run = () => {
      timer.current = null;
      setGoing(null);
      onStep(by);
    };
    setSwitched(true);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return run();
    setGoing(id ?? null);
    timer.current = { id: window.setTimeout(run, SWITCH), run };
  };

  const steps = position && position.index >= 0 && position.total > 1 ? position : null;

  return (
    <dialog
      ref={ref}
      className="panel"
      aria-labelledby="panel-title"
      style={project ? ({ "--c": project.color } as CSSProperties) : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => setSwitched(false)}
    >
      {project && (
        <>
          {/* Previous and Next keep the keyboard where it is; this says where they went */}
          <p className="sr-only" aria-live="polite">
            {project.title}
          </p>
          <div className="panel-top">
            <button type="button" onClick={onClose}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M13 3.5h7v17h-7M15 12H4M8 7.5 3.5 12 8 16.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              </svg>
              Back to the street
            </button>
            {steps && (
              <span>
                <button type="button" aria-label="Previous project" title={steps.previous.title} onClick={() => step(-1)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
                  </svg>
                  <span className="panel-word">Previous</span>
                </button>
                <span className="panel-count">
                  <span className="sr-only">Project </span>
                  {steps.index + 1} of {steps.total}
                </span>
                <button type="button" aria-label="Next project" title={steps.next.title} onClick={() => step(1)}>
                  <span className="panel-word">Next</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
                  </svg>
                </button>
              </span>
            )}
          </div>
          <ProjectExhibit
            key={project.id}
            ref={bodyRef}
            project={project}
            next={steps?.next ?? null}
            previous={steps && steps.total > 2 ? steps.previous : null}
            className={`${switched ? " switched" : ""}${going === project.id ? " going" : ""}`}
            onStep={step}
          />
        </>
      )}
    </dialog>
  );
});

export default ProjectPanel;
