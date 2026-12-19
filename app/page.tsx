import Portfolio from "@/components/scene/Portfolio";
import { buildCityProjects, getLatestProject } from "@/lib/cityProjects";
import type { ProjectData } from "@/lib/github";
import { getProjects } from "@/lib/projects";
import { signFont } from "./fonts";

export const revalidate = 3600;

export default async function Home() {
  // A build without GitHub still has the curated projects. A refresh without it
  // has to fail: Next then keeps the last good page, with every project on it.
  let repos: ProjectData[] = [];
  try {
    repos = await getProjects();
  } catch (error) {
    if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") throw error;
    console.error("GitHub projects could not be loaded:", error);
  }
  const projects = buildCityProjects(repos);

  return (
    <Portfolio
      projects={projects}
      latest={getLatestProject(projects)}
      signFont={signFont.style.fontFamily}
      year={new Date().getFullYear()}
    />
  );
}
