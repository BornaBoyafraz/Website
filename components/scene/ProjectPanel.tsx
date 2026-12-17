"use client";

import Image from "next/image";
import { forwardRef } from "react";
import type { CityProject } from "@/lib/cityProjects";

type Props = {
  project: CityProject | null;
  onClose: () => void;
  onStep: (by: 1 | -1) => void;
};

export const COVER_SIZES = "460px";

/** A project, opened. Shown beside the building it lives in. */
const ProjectPanel = forwardRef<HTMLDialogElement, Props>(function ProjectPanel(
  { project, onClose, onStep },
  ref
) {
  return (
    <dialog
      ref={ref}
      className="panel"
      aria-labelledby="panel-title"
      style={project ? { background: project.color } : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {project && (
        <div className="panel-body" key={project.id}>
          <div className="panel-top">
            <button type="button" onClick={onClose}>
              Back to the city
            </button>
            <span>
              <button type="button" onClick={() => onStep(-1)}>
                Previous
              </button>
              <button type="button" onClick={() => onStep(1)}>
                Next
              </button>
            </span>
          </div>

          <h2
            id="panel-title"
            tabIndex={-1}
            autoFocus
            className={project.title.length > 28 ? "long" : undefined}
          >
            {project.title}
          </h2>

          {project.thumbnail && (
            <div className="panel-image">
              <Image
                src={project.thumbnail}
                alt={`${project.title} cover`}
                fill
                sizes={COVER_SIZES}
                priority
              />
            </div>
          )}

          <p className="panel-text">{project.description}</p>

          <dl className="panel-facts">
            <div>
              <dt>Type</dt>
              <dd>{project.categories.join(", ")}</dd>
            </div>
            {project.dateLabel && (
              <div>
                <dt>When</dt>
                <dd>{project.dateLabel}</dd>
              </div>
            )}
            {project.language && (
              <div>
                <dt>Mostly</dt>
                <dd>{project.language}</dd>
              </div>
            )}
          </dl>

          <div className="panel-links">
            {project.links.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                {link.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </dialog>
  );
});

export default ProjectPanel;
