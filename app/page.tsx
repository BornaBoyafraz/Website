import { requestAsyncStorage } from "next/dist/client/components/request-async-storage.external";
import { early, stillFirst, stillStyles } from "@/components/scene/early";
import Portfolio from "@/components/scene/Portfolio";
import { buildCityProjects, getLatestProject } from "@/lib/cityProjects";
import type { ProjectData } from "@/lib/github";
import { getProjects } from "@/lib/projects";
import { signFont } from "./fonts";

export const revalidate = 3600;

/** The addresses of the scene's own code (three.js, and the rest), which the page only asks for once it is awake: known
 * here from the build, so they can be asked for with the first bytes of the page. None if the build does not say. */
function sceneCode() {
  const build = requestAsyncStorage.getStore();
  const files = build?.reactLoadableManifest?.["components/scene/Portfolio.tsx -> ./run"]?.files ?? [];
  // (the same address the page's own loader will use, to the letter, or it would be fetched twice)
  const version = process.env.NEXT_DEPLOYMENT_ID ? `?dpl=${process.env.NEXT_DEPLOYMENT_ID}` : "";
  return files.filter((f) => f.endsWith(".js")).map((f) => `${build!.assetPrefix}/_next/${encodeURI(f)}${version}`);
}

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
    <>
      {/* (first in the page: what these ask for is on its way before the rest of it has been read) */}
      <style dangerouslySetInnerHTML={{ __html: stillStyles }} />
      <script dangerouslySetInnerHTML={{ __html: `${stillFirst};${early(sceneCode())}` }} />
      <Portfolio
        projects={projects}
        latest={getLatestProject(projects)}
        signFont={signFont.style.fontFamily}
        year={new Date().getFullYear()}
      />
    </>
  );
}
