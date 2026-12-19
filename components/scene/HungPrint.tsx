import { useEffect, useRef } from "react";
import type { CityProject } from "@/lib/cityProjects";

/** A project's print (covers.tsx), drawn once it is on the page, as sharp as its place there needs */
export default function HungPrint({ project }: { project: CityProject }) {
  const frame = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let gone = false;
    import("./covers")
      .then(({ cover }) => cover(project, Math.min(1536, Math.ceil((frame.current?.clientWidth || 700) * Math.min(devicePixelRatio, 2)))))
      .then((canvas) => {
        if (!gone) frame.current?.replaceChildren(canvas);
      })
      // the page says everything without it
      .catch((error) => console.error("The print could not be drawn.", error));
    return () => {
      gone = true;
    };
  }, [project]);
  return <span className="print" ref={frame} aria-hidden="true" />;
}
