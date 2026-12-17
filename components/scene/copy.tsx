import type { CSSProperties } from "react";
import type { CityProject } from "@/lib/cityProjects";
import { SITE } from "@/lib/constants";
import { CATEGORY_COLOR, FILTER_CATEGORIES, type Category } from "@/lib/projectCategory";
import { SKILLS } from "@/lib/skills";

/** The words of the page. Each is shown in the city and again on the MacBook. */

export type Filter = "All" | Category;
export const matches = (p: CityProject, f: Filter) => f === "All" || p.categories.includes(f);

const CONTACT_LINKS = [
  { label: "GitHub", href: SITE.github },
  { label: "LinkedIn", href: SITE.linkedin },
  { label: "X", href: SITE.x },
  { label: "Instagram", href: SITE.instagram },
];

export const ABOUT_TITLE = "Turning ideas into working systems.";
export const CONTACT_TITLE = "Stay in touch with me.";

export function AboutText() {
  return (
    <>
      <p>
        I am a developer focused on building practical software using Python. My
        work includes machine learning experiments, game development, and small
        tools designed to solve real problems quickly.
      </p>
      <p>
        I enjoy turning ideas into working systems using algorithmic thinking
        and a rapid VibeCoding approach. My goal is to keep building projects
        that combine creativity, automation, and intelligent problem-solving.
      </p>
    </>
  );
}

export function SkillsList() {
  return (
    <ul className="skills">
      {SKILLS.map((skill) => (
        <li key={skill.name}>
          <h3>{skill.name}</h3>
          <p>{skill.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export function LatestText({ project, titleId }: { project: CityProject; titleId?: string }) {
  return (
    <>
      <p className="latest-kicker">
        Latest work{project.dateLabel ? `, ${project.dateLabel}` : ""}
      </p>
      <h2 id={titleId}>{project.title}</h2>
      <p className="latest-text">{project.description}</p>
      <div className="latest-links">
        {[...project.links].reverse().map((link) => (
          <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
            {link.label}
          </a>
        ))}
      </div>
    </>
  );
}

export function ContactText({ titleId }: { titleId?: string }) {
  return (
    <>
      <h2 id={titleId}>{CONTACT_TITLE}</h2>
      <p>
        I am always excited to connect, collaborate, and explore new
        opportunities. Whether you have a project in mind, an idea to build, or
        just want to talk about technology, I would be happy to hear from you.
      </p>
      <p>
        I may not be a coffee person, but I am always ready to stay focused and
        work alongside you as long as it takes to get the job done.
      </p>
      <a className="contact-mail" href={SITE.mailto}>
        {SITE.email}
      </a>
      <ul className="contact-links">
        {CONTACT_LINKS.map((link) => (
          <li key={link.label}>
            <a href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

export function FilterButtons({
  projects,
  filter,
  onChange,
}: {
  projects: CityProject[];
  filter: Filter;
  onChange: (f: Filter) => void;
}) {
  return (
    <div className="filters" role="group" aria-label="Show projects by type">
      {(["All", ...FILTER_CATEGORIES] as Filter[]).map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={filter === name}
          onClick={() => onChange(name)}
          style={name === "All" ? undefined : ({ "--c": CATEGORY_COLOR[name] } as CSSProperties)}
        >
          {name} <span>{projects.filter((p) => matches(p, name)).length}</span>
        </button>
      ))}
    </div>
  );
}

export function ProjectRows({
  projects,
  filter,
  onOpen,
}: {
  projects: CityProject[];
  filter: Filter;
  onOpen: (id: string) => void;
}) {
  return (
    <ul className="index-list">
      {projects
        .filter((p) => matches(p, filter))
        .map((p) => (
          <li key={p.id}>
            <i style={{ background: p.color }} />
            <a
              className="index-title"
              href={`#project-${p.id}`}
              onClick={(event) => {
                event.preventDefault();
                onOpen(p.id);
              }}
            >
              {p.title}
            </a>
            <span className="index-type">{p.categories.join(", ")}</span>
            <span className="index-date">{p.dateLabel}</span>
          </li>
        ))}
    </ul>
  );
}
