// The few changes that turn a copy of the Website-Editorial folder into plain files under /editorial.
// Run by editorial.sh on its temporary copy, never on the folder itself.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
const at = (file) => join(root, file);
const add = (file, text) => writeFileSync(at(file), readFileSync(at(file), "utf8") + text);
const swap = (file, from, to) => {
  const text = readFileSync(at(file), "utf8");
  if (!text.includes(from)) return console.warn(`${file} has changed: "${from}" is not in it any more, so this step was left out (see tools/editorial.mjs)`);
  writeFileSync(at(file), text.replace(from, to));
};

writeFileSync(at("next.config.js"), 'module.exports = { output: "export", basePath: "/editorial", images: { unoptimized: true } };\n');
// plain files answer no requests
rmSync(at("app/api"), { recursive: true, force: true });
// the portrait at the size it is shown
swap("components/About.tsx", "@/app/assets/Borna.jpeg", "@/app/assets/borna.webp");
// search engines: the site is bornaba.com, not this copy
add("app/page.tsx", '\nexport const metadata = { alternates: { canonical: "https://bornaba.com" }, robots: { index: false, follow: true } };\n');

// "updated 3 days ago" and the year: as of the build in the file, then as of now, so the two never disagree
writeFileSync(
  at("lib/now.ts"),
  `import { useSyncExternalStore } from "react";
const LOADED = Date.now();
const never = () => () => undefined;
export const useNow = () => useSyncExternalStore(never, () => LOADED, () => Number(process.env.NEXT_PUBLIC_BUILT));
`
);
swap("lib/utils.ts", "formatRelativeTime(iso: string | undefined | null)", "formatRelativeTime(iso: string | undefined | null, now: number)");
swap("lib/utils.ts", "Date.now() - then", "now - then");
swap("components/ProjectCard.tsx", "formatRelativeTime(project.pushed_at ?? project.updated_at)", "formatRelativeTime(project.pushed_at ?? project.updated_at, useNow())");
swap("components/ProjectCard.tsx", 'import { cn } from "@/lib/cn";', 'import { cn } from "@/lib/cn";\nimport { useNow } from "@/lib/now";');
swap("components/Footer.tsx", "new Date().getFullYear()", "new Date(useNow()).getFullYear()");
swap("components/Footer.tsx", 'import { SITE } from "@/lib/constants";', 'import { SITE } from "@/lib/constants";\nimport { useNow } from "@/lib/now";');
