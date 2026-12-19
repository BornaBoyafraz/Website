"use client";

import Image from "next/image";
import { forwardRef, type CSSProperties } from "react";
import type { CityProject } from "@/lib/cityProjects";
import type { ProjectLinkKind } from "@/lib/manualProjects";
import { OutLink } from "./copy";
import NextDoor from "./NextDoor";
import HungPrint from "./HungPrint";

/** What can be tried comes before what can be read */
const LINK_ORDER: ProjectLinkKind[] = ["live", "source", "video", "article"];

/** The projects' own pictures: their shape, what is on them for those who cannot see it, and how far to step in past a drawn frame */
const PICTURES: Record<string, { ratio: number; alt: string; zoom?: number }> = {
  safewalk: { ratio: 1.75, zoom: 1.06, alt: "SafeWalk's title card: a green walking route winds over a dark street map to a pin, with the words Safer Routes, Smarter Walking." },
  codepulse: { ratio: 1.777, alt: "CodePulse's dashboard: a score for the repository, a list of files ranked by risk and a timeline of commits." },
  debtguard: { ratio: 1.9, alt: "DebtGuard's logo: a shield on a sand-coloured tile beside the name." },
  "q-neo": { ratio: 1.955, alt: "q-neo's home page: Unlock the hidden value of physical goods in real time, beside a live scan of a pair of running sneakers worth 142 dollars." },
  "integrating-deep-reinforcement-learning-dynamic-markets": { ratio: 1.5, alt: "The article's cover, From Machine Learning to Autonomous Strategy: a robot hand reaches for a rising market chart beside a chess king and a globe." },
  "loveable-ai-user-growth-pitch": { ratio: 1.5, zoom: 1.08, alt: "The pitch's title slide: Loveable.ai Pitch in white neon, with a heart for the first o." },
  "calorie-tracker": { ratio: 1.5, alt: "Calorie Tracker's cover: 1,582 calories remaining of 2,000, with an apple, grilled chicken and exercise counted." },
  "ai-search-agent": { ratio: 1.5, alt: "AI Search Agent's cover: web pages flow into a glowing brain and one answer comes out." },
};

const same = (a: string, b: string) => a.toLowerCase().replace(/\s/g, "") === b.toLowerCase().replace(/\s/g, "");

type Props = {
  project: CityProject;
  next: CityProject | null;
  previous: CityProject | null;
  className: string;
  onStep: (by: 1 | -1) => void;
};

const ProjectExhibit = forwardRef<HTMLElement, Props>(function ProjectExhibit({ project, next, previous, className, onStep }, ref) {
  const { story, sign } = project;
  const links = [...project.links].sort((a, b) => LINK_ORDER.indexOf(a.kind) - LINK_ORDER.indexOf(b.kind));
  const picture = PICTURES[project.id];
  const kind = project.categories[0];
  const named = same(sign.join(""), project.title);
  // the sign is as large as its longest line allows
  const letters = Math.max(...sign.map((l) => l.length));
  const made = story?.made.length ? story.made : project.language ? [project.language] : [];
  const lede = story?.lede ?? project.description;
  const why = story?.why ?? [];
  const facts = story?.facts ?? [];

  return (
    <article ref={ref} className={`exhibit${className}`} data-id={project.id}>
      <header className={`hall${named ? "" : " titled"}`}>
        <h2 id="panel-title" tabIndex={-1} style={{ "--letters": letters, "--lines": sign.length } as CSSProperties}>
          <span className="neon" aria-hidden="true">
            {sign.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </span>
          {/* a name too long for its sign is written out below it */}
          <span className={named ? "sr-only" : "hall-title"}>{project.title}</span>
        </h2>
        <div className="hall-words">
          <p className={`lede${lede.length > 170 ? " long" : ""}`}>{lede}</p>
          <div className="panel-links">
            {links.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                {link.label}
                <OutLink />
              </a>
            ))}
          </div>
        </div>
        <div className="hung">
          <HungPrint project={project} />
          {/* the card beside a work in any gallery: when, out of what, and what kind of thing it is */}
          <dl className="card">
            {project.dateLabel && (
              <div>
                <dt className="sr-only">When</dt>
                <dd>{project.dateLabel}</dd>
              </div>
            )}
            {made.length > 0 && (
              <div>
                <dt className="sr-only">Made with</dt>
                <dd>{made.slice(0, 3).join(", ")}</dd>
              </div>
            )}
            <div>
              <dt className="sr-only">Type</dt>
              <dd>{project.categories.join(", ")}</dd>
            </div>
          </dl>
        </div>
      </header>

      <div className="wall">
        {(why.length > 0 || facts.length > 0 || project.thumbnail) && (
          <section className={`why${project.thumbnail ? "" : " no-picture"}`}>
            {why.length > 0 && (
              <>
                <h3>{kind === "Researches/Articles" || kind === "Pitch" ? "What it argues" : "Why it exists"}</h3>
                <div className="why-words">
                  {why.map((text) => (
                    <p key={text}>{text}</p>
                  ))}
                </div>
              </>
            )}
            {project.thumbnail && (
              <div className="own-picture" style={{ aspectRatio: picture?.ratio ?? 1.5 }}>
                <Image src={project.thumbnail} alt={picture?.alt ?? `${project.title}'s cover`} fill sizes="(max-aspect-ratio: 9/10) 100vw, 45vw" style={{ scale: picture?.zoom }} />
              </div>
            )}
            {facts.length > 0 && (
              <dl className="facts">
                {facts.map((fact) => (
                  <div key={fact.label} className={fact.value.length > 10 ? "wordy" : undefined}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        )}

        {!!story?.how.length && (
          <section className="how">
            <h3>{kind === "Researches/Articles" ? "What it covers" : "How it works"}</h3>
            <ol style={{ "--steps": story.how.length } as CSSProperties}>
              {story.how.map((step) => (
                <li key={step.title}>
                  <h4>{step.title}</h4>
                  <p>{step.text}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {(!!story?.can.length || made.length > 0) && (
          <div className="last">
            {!!story?.can.length && (
              <section className="can">
                <h3>What it can do</h3>
                <ul>
                  {story.can.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </section>
            )}
            {made.length > 0 && (
              <section className="made">
                <h3>Made with</h3>
                {/* the most important first, and largest */}
                <ul>
                  {made.map((name, i) => (
                    <li key={name} style={{ "--i": i } as CSSProperties}>
                      {name}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>

      {next && <NextDoor next={next} previous={previous} onStep={onStep} />}
    </article>
  );
});

export default ProjectExhibit;
