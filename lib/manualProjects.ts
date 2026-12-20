import type { Category } from "./projectCategory";

export type ProjectLinkKind = "source" | "live" | "video" | "article";

export type ProjectLink = {
  label: string;
  href: string;
  kind: ProjectLinkKind;
  variant?: "primary" | "secondary";
};

export type ManualProject = {
  id: string;
  title: string;
  description: string;
  href: string;
  homepage?: string | null;
  categories: Category[];
  startDate: string;
  endDate?: string;
  thumbnail?: string;
  primaryCtaLabel?: string;
  secondaryCtaLabel?: string;
  isVideo?: boolean;
  links?: ProjectLink[];
};

export const SAFEWALK_PROJECT: ManualProject = {
  id: "safewalk",
  title: "SafeWalk",
  description:
    "SafeWalk shows the fastest walking route in Toronto next to a second, different route, over a heatmap of incidents from Toronto Police open data. The heatmap does not change the routes.",
  href: "https://github.com/BornaBoyafraz/Safe-Walk",
  homepage: "https://safewalk-two.vercel.app/",
  categories: ["Project", "Pitch", "Researches/Articles"],
  startDate: "2026-04-01",
  endDate: "2026-05-01",
  thumbnail: "/pictures/SafeWalk.png",
  links: [
    {
      label: "Source Code",
      href: "https://github.com/BornaBoyafraz/Safe-Walk",
      kind: "source",
      variant: "primary",
    },
    {
      label: "Live Website",
      href: "https://safewalk-two.vercel.app/",
      kind: "live",
      variant: "secondary",
    },
    {
      label: "Watch on Loom",
      href: "https://www.loom.com/share/322eef060d6640678eb73de75c3df5e3",
      kind: "video",
      variant: "secondary",
    },
    {
      label: "Read Article",
      href: "https://medium.com/@bornaboyafraz/the-safe-walk-master-plan-ebe294a94c35",
      kind: "article",
      variant: "secondary",
    },
  ],
};

export const CODEPULSE_PROJECT: ManualProject = {
  id: "codepulse",
  title: "CodePulse",
  description:
    "CodePulse reads the commit history of a GitHub project and gives each file a risk score, with the reasons behind it. It is a learning project in Python: the way it is tested still lets the model see the future, so the scores are not proven predictions.",
  href: "https://github.com/BornaBoyafraz/CodePulse",
  categories: ["Project"],
  startDate: "2026-05-01",
  thumbnail: "/pictures/CodePulse.png",
  links: [
    {
      label: "Source Code",
      href: "https://github.com/BornaBoyafraz/CodePulse",
      kind: "source",
      variant: "primary",
    },
    {
      label: "Read Article",
      href: "https://medium.com/@bornaboyafraz/codepulse-predicting-which-files-will-break-before-anyone-writes-the-code-c4bd4bd80576",
      kind: "article",
      variant: "secondary",
    },
  ],
};

export const ANTIGEN_PROJECT: ManualProject = {
  id: "antigen",
  title: "Antigen",
  description:
    "A small ML classifier that flags prompt-injection text in LLM and agent inputs and shows which clues it used. It is trained and tested on a few hundred examples made for this project, not on real attacks.",
  href: "https://github.com/BornaBoyafraz/Antigen",
  categories: ["Project"],
  startDate: "2026-07-01",
  endDate: "2026-08-01",
  links: [
    {
      label: "Source Code",
      href: "https://github.com/BornaBoyafraz/Antigen",
      kind: "source",
      variant: "primary",
    },
  ],
};

export const MANUAL_PROJECTS: ManualProject[] = [
  CODEPULSE_PROJECT,
  SAFEWALK_PROJECT,
  ANTIGEN_PROJECT,
  {
    id: "foreman",
    title: "Foreman",
    description:
      "Make Claude a manager: Foreman routes your prompt to the best skills and agents, runs them in parallel like coworkers, keeps token spend low, and maintains a CLAUDE.md memory it updates as it works.",
    href: "https://github.com/BornaBoyafraz/Foreman",
    categories: ["Project", "Fun"],
    startDate: "2026-08-23",
    links: [
      {
        label: "Source Code",
        href: "https://github.com/BornaBoyafraz/Foreman",
        kind: "source",
        variant: "primary",
      },
    ],
  },
  {
    id: "drake",
    title: "Drake",
    description:
      "A small compiler, written from scratch to learn, that watches the sizes in a language model's decode step, groups them into buckets and picks a plan for each. The bucket choice is compiled with LLVM. No speed-up has been measured yet.",
    href: "https://github.com/BornaBoyafraz/DRAKE---",
    categories: ["Project"],
    startDate: "2026-07-01",
    endDate: "2026-08-01",
    links: [
      {
        label: "Source Code",
        href: "https://github.com/BornaBoyafraz/DRAKE---",
        kind: "source",
        variant: "primary",
      },
    ],
  },
  {
    id: "opportunityos",
    title: "Opportunity OS",
    description:
      "A full-stack application that helps students organize opportunities, deadlines, and applications in one place.",
    href: "https://github.com/BornaBoyafraz/OpportunityOS",
    homepage: "https://opportunity-os-smoky.vercel.app/",
    categories: ["Project"],
    startDate: "2026-07-01",
    endDate: "2026-08-01",
    links: [
      {
        label: "Source Code",
        href: "https://github.com/BornaBoyafraz/OpportunityOS",
        kind: "source",
        variant: "primary",
      },
      {
        label: "Live Demo",
        href: "https://opportunity-os-smoky.vercel.app/",
        kind: "live",
        variant: "secondary",
      },
    ],
  },
  {
    id: "integrating-deep-reinforcement-learning-dynamic-markets",
    title:
      "Integrating Deep Reinforcement Learning for Operational Discovery in Dynamic Markets",
    description:
      "A detailed analysis of how Machine Learning and Deep Reinforcement Learning can be combined to shift from traditional market forecasting toward autonomous, sequential decision systems. The article explores state representation, model-based and model-free reinforcement learning approaches, risk-aware policy design, and adaptation in evolving market conditions.",
    href: "https://medium.com/@bornaboyafraz/integrating-deep-reinforcement-learning-for-operational-discovery-in-dynamic-markets-342af8af33cf",
    categories: ["Researches/Articles"],
    startDate: "2026-02-01",
    thumbnail: "/pictures/Research.png",
    links: [
      {
        label: "Read on Medium",
        href: "https://medium.com/@bornaboyafraz/integrating-deep-reinforcement-learning-for-operational-discovery-in-dynamic-markets-342af8af33cf",
        kind: "article",
        variant: "primary",
      },
    ],
  },
  {
    id: "debtguard",
    title: "DebtGuard",
    description:
      "DebtGuard is an AI-assisted app for debt decisions. Users input their finances to assess risk and simulate what-if scenarios, helping them understand outcomes and make better financial choices.",
    href: "https://github.com/BornaBoyafraz/DebtGuard",
    categories: ["Project"],
    startDate: "2026-01-01",
    endDate: "2026-04-01",
    thumbnail: "/pictures/debtguard.png",
  },
  {
    id: "loveable-ai-user-growth-pitch",
    title: "Loveable.ai User Growth Pitch",
    description: "A pitch focused on increasing Loveable.ai users.",
    href: "https://www.loom.com/share/e0d66f81e0784b3896f6cb886a029657",
    categories: ["Pitch"],
    startDate: "2026-01-01",
    thumbnail: "/pictures/Loveable.png",
    primaryCtaLabel: "Watch on Loom",
    isVideo: true,
  },
  {
    id: "q-neo",
    title: "q-neo",
    description:
      "A hackathon prototype, placed Top 10, that suggests whether to sell, repair, reuse or recycle an item. It is a web page and a demo with sample data: there is no real image recognition or pricing behind it yet.",
    href: "https://github.com/BornaBoyafraz/q-neo",
    homepage: "https://www.loom.com/share/79e478861c6242a99139f08a8f679ef3",
    categories: ["Project", "Pitch"],
    startDate: "2026-03-01",
    thumbnail: "/pictures/q neo.png",
    primaryCtaLabel: "Source Code",
    secondaryCtaLabel: "Watch on Loom",
  },
];

export const LATEST_PROJECT = MANUAL_PROJECTS.filter((project) =>
  project.categories.includes("Project")
).reduce((latest, project) => {
  const latestDate = latest.endDate ?? latest.startDate;
  const projectDate = project.endDate ?? project.startDate;

  return projectDate > latestDate ? project : latest;
});
