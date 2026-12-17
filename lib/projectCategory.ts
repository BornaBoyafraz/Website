export type Category = "Project" | "Fun" | "Pitch" | "Researches/Articles";

export const FILTER_CATEGORIES: Category[] = [
  "Project",
  "Pitch",
  "Fun",
  "Researches/Articles",
];

export const CATEGORY_BY_REPO: Record<string, Category> = {
  "AI-Search-Agent": "Project",
  "lab-report-humanizer": "Project",
  PackMan: "Project",
  Packman: "Project",
  packman: "Project",
  PacMan: "Project",
  Pacman: "Project",
  "pack-man": "Project",
  "pac-man": "Project",
};

function normalizeRepoName(repoName: string): string {
  return repoName.trim().toLowerCase();
}

const CATEGORY_BY_REPO_NORMALIZED: Record<string, Category> = Object.fromEntries(
  Object.entries(CATEGORY_BY_REPO).map(([name, category]) => [
    normalizeRepoName(name),
    category,
  ])
) as Record<string, Category>;

/**
 * GitHub topic keywords → category. Lets a repo describe itself (via its
 * configured topics) so it lands in the right bucket instead of the generic
 * fallback. Kept conservative: only confident signals override.
 */
const TOPIC_CATEGORY: Record<string, Category> = {
  game: "Fun",
  gamedev: "Fun",
  "game-development": "Fun",
  pygame: "Fun",
  unity: "Fun",
  godot: "Fun",
  arcade: "Fun",
  research: "Researches/Articles",
  paper: "Researches/Articles",
  arxiv: "Researches/Articles",
  study: "Researches/Articles",
  article: "Researches/Articles",
  pitch: "Pitch",
  demo: "Pitch",
  presentation: "Pitch",
  "machine-learning": "Project",
  ml: "Project",
  ai: "Project",
  "deep-learning": "Project",
  "data-science": "Project",
  automation: "Project",
  tool: "Project",
  cli: "Project",
  app: "Project",
  webapp: "Project",
  api: "Project",
};

function inferCategoryFromTopics(topics?: string[]): Category | null {
  if (!topics || topics.length === 0) return null;
  for (const topic of topics) {
    const match = TOPIC_CATEGORY[topic.trim().toLowerCase()];
    if (match) return match;
  }
  return null;
}

export function getCategory(repoName: string, topics?: string[]): Category {
  return (
    CATEGORY_BY_REPO[repoName] ??
    CATEGORY_BY_REPO_NORMALIZED[normalizeRepoName(repoName)] ??
    inferCategoryFromTopics(topics) ??
    "Fun"
  );
}

export function getProjectCategories(project: {
  name: string;
  categories?: Category[];
  category?: Category;
  topics?: string[];
}): Category[] {
  const fallbackCategories = project.category
    ? [project.category]
    : [getCategory(project.name, project.topics)];
  const categories =
    project.categories && project.categories.length > 0
      ? project.categories
      : fallbackCategories;

  return Array.from(new Set(categories));
}

/**
 * Sign colors, sampled from the lights in the photo of Toronto: tungsten
 * offices, the CN Tower's magenta band, the green crown on the left, and
 * fluorescent white.
 */
export const CATEGORY_COLOR: Record<Category, string> = {
  Project: "#ffb81c",
  Fun: "#ff4f9a",
  Pitch: "#45e6a0",
  "Researches/Articles": "#dfe9ff",
};
