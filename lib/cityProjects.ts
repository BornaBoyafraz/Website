import type { ProjectData } from "./github";
import {
  MANUAL_PROJECTS,
  type ManualProject,
  type ProjectLink,
} from "./manualProjects";
import {
  CATEGORY_COLOR,
  getProjectCategories,
  type Category,
} from "./projectCategory";
import { getProjectImage } from "./projectImages";
import { slugifyRepoName } from "./slug";
import { WORKING_ON_PROJECTS } from "./workingOn";
import { SIGN_SLOTS } from "./city";

export type CityProject = {
  id: string;
  title: string;
  /** What the sign on the building says, one string per line. */
  sign: string[];
  description: string;
  categories: Category[];
  color: string;
  dateLabel: string | null;
  sortDate: string;
  thumbnail: string | null;
  language: string | null;
  links: ProjectLink[];
  /** Sign slot on the skyline, or null once every building is taken. */
  slot: string | null;
};

type Dates = { startDate: string; endDate?: string };

/** Real project dates for repos whose GitHub dates are not meaningful. */
const FIXED_DATES: Record<string, Dates> = {
  cargame: { startDate: "2022-01-01" },
  flappybird: { startDate: "2022-02-01" },
  matchinggame: { startDate: "2022-04-01" },
  defence2d: { startDate: "2022-09-01", endDate: "2022-11-01" },
  packman: { startDate: "2023-01-01", endDate: "2023-05-01" },
  pacman: { startDate: "2023-01-01", endDate: "2023-05-01" },
  subwaysurfers: { startDate: "2024-01-01", endDate: "2024-03-01" },
  subwaysurface: { startDate: "2024-01-01", endDate: "2024-03-01" },
  gta6: { startDate: "2025-04-01", endDate: "2025-07-01" },
  gtavi: { startDate: "2025-04-01", endDate: "2025-07-01" },
  calorytracker: { startDate: "2025-07-01", endDate: "2025-10-01" },
  calorietracker: { startDate: "2025-07-01", endDate: "2025-10-01" },
  aisearchagent: { startDate: "2026-01-01" },
};

/** Projects that have a building of their own. New ones take a free slot. */
const HOME_SLOT: Record<string, string> = {
  foreman: "white-tower",
  codepulse: "dark-tower",
  safewalk: "grey-tower",
  antigen: "glass-condo",
  drake: "glass-slab",
  opportunityos: "slab",
  debtguard: "lit-block",
  "q-neo": "pale-condo",
  "loveable-ai-user-growth-pitch": "maroon",
  "integrating-deep-reinforcement-learning-dynamic-markets": "front-long",
  "lab-report-humanizer": "brick",
  "calorie-tracker": "canada-trust",
  "ai-search-agent": "harbour-a",
};

/** Shorter wording where the full title would not fit on a building. */
const SIGN_TEXT: Record<string, string[]> = {
  "integrating-deep-reinforcement-learning-dynamic-markets": ["Deep RL"],
  "loveable-ai-user-growth-pitch": ["Loveable", "Pitch"],
};

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function readableTitle(name: string): string {
  return name
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function monthYear(date: string): string {
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function dateLabel({ startDate, endDate }: Dates): string {
  return endDate
    ? `${monthYear(startDate)} to ${monthYear(endDate)}`
    : monthYear(startDate);
}

function splitSign(title: string): string[] {
  const words = title.split(/\s+/);
  if (title.length <= 9 || words.length === 1) return [title];
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const diff = Math.abs(
      words.slice(0, i).join(" ").length - words.slice(i).join(" ").length
    );
    if (diff < bestDiff) [best, bestDiff] = [i, diff];
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

function defaultLinks(project: ManualProject): ProjectLink[] {
  const links: ProjectLink[] = [
    {
      label: project.primaryCtaLabel ?? "Source Code",
      href: project.href,
      kind: project.isVideo ? "video" : "source",
    },
  ];
  if (project.homepage) {
    links.push({
      label: project.secondaryCtaLabel ?? "Live Website",
      href: project.homepage,
      kind: project.secondaryCtaLabel ? "video" : "live",
    });
  }
  return links;
}

type Draft = Omit<CityProject, "slot" | "sign" | "color">;

function fromManual(project: ManualProject, repo?: ProjectData): Draft {
  return {
    id: project.id,
    title: project.title,
    description: project.description,
    categories: project.categories,
    dateLabel: dateLabel(project),
    sortDate: project.endDate ?? project.startDate,
    thumbnail: project.thumbnail ?? null,
    language: repo?.language ?? null,
    links: project.links ?? defaultLinks(project),
  };
}

function fromRepo(repo: ProjectData): Draft {
  const dates = FIXED_DATES[key(repo.name)] ?? {
    startDate: repo.created_at.slice(0, 10),
  };
  const links: ProjectLink[] = [
    { label: "Source Code", href: repo.html_url, kind: "source" },
  ];
  if (repo.homepage) {
    links.push({ label: "Live Website", href: repo.homepage, kind: "live" });
  }
  const image = getProjectImage(repo.name);
  return {
    id: slugifyRepoName(repo.name),
    title: readableTitle(repo.name),
    description: repo.description,
    categories: getProjectCategories(repo),
    dateLabel: dateLabel(dates),
    sortDate: dates.endDate ?? dates.startDate,
    thumbnail: image.endsWith("/default.png") ? null : image,
    language: repo.language,
    links,
  };
}

/**
 * Curated projects plus whatever is public on GitHub, newest first, each
 * assigned to a building in the skyline.
 */
export function buildCityProjects(repos: ProjectData[]): CityProject[] {
  const unfinished = new Set(
    WORKING_ON_PROJECTS.filter((p) => !p.showInProjects).map((p) => key(p.title))
  );
  const repoByKey = new Map(repos.map((repo) => [key(repo.name), repo]));
  const manualKeys = new Set(MANUAL_PROJECTS.map((p) => key(p.title)));

  const drafts = [
    ...MANUAL_PROJECTS.map((p) => fromManual(p, repoByKey.get(key(p.title)))),
    ...repos
      .filter((r) => !manualKeys.has(key(r.name)) && !unfinished.has(key(r.name)))
      .map(fromRepo),
  ].sort((a, b) => b.sortDate.localeCompare(a.sortDate));

  const present = new Set(drafts.map((d) => d.id));
  const reserved = new Set(
    Object.entries(HOME_SLOT)
      .filter(([id]) => present.has(id))
      .map(([, slot]) => slot)
  );
  const free = SIGN_SLOTS.map((s) => s.id).filter((id) => !reserved.has(id));

  return drafts.map((draft) => ({
    ...draft,
    sign: (SIGN_TEXT[draft.id] ?? splitSign(draft.title)).map((line) =>
      line.toUpperCase()
    ),
    color: CATEGORY_COLOR[draft.categories[0]],
    slot: HOME_SLOT[draft.id] ?? free.shift() ?? null,
  }));
}

/** The newest finished piece of work that isn't only for fun. */
export function getLatestProject(projects: CityProject[]): CityProject {
  return projects.find((p) => p.categories.includes("Project")) ?? projects[0];
}
