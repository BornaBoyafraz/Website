import Portfolio from "@/components/scene/Portfolio";
import { buildCityProjects, getLatestProject } from "@/lib/cityProjects";
import type { ProjectData } from "@/lib/github";
import { getProjects } from "@/lib/projects";
import { signFont } from "./fonts";

export const revalidate = 3600;

export default async function Home() {
  // If GitHub is unreachable the curated projects still fill the skyline.
  let repos: ProjectData[] = [];
  try {
    repos = await getProjects();
  } catch (error) {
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
