import { useEffect, useRef } from "react";
import type { CityProject } from "@/lib/cityProjects";
import { letGo } from "./sheet";

/** A project's print (covers.tsx), drawn once it is on the page, as sharp as its place there needs */
export default function HungPrint({ project }: { project: CityProject }) {
  const frame = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = frame.current!;
    let gone = false;
    const clear = () => el.childNodes.forEach(letGo);
    const draw = (wide: number) =>
      import("./covers")
        .then(({ cover }) => (gone ? null : cover(project, Math.min(1536, Math.ceil(wide * Math.min(devicePixelRatio, 2))))))
        .then((canvas) => {
          if (gone) return letGo(canvas);
          if (!canvas) return;
          clear();
          el.replaceChildren(canvas);
        })
        // the page says everything without it
        .catch((error) => console.error("The print could not be drawn.", error));
    // (one that has no place on this screen, like the house on the left of a phone, is not drawn until it gets one)
    const seen = new ResizeObserver(() => {
      if (!el.clientWidth) return;
      seen.disconnect();
      draw(el.clientWidth);
    });
    seen.observe(el);
    return () => {
      gone = true;
      seen.disconnect();
      // (the next project's print takes its place in a moment; if the page itself goes, so does this)
      setTimeout(() => !el.isConnected && clear(), 0);
    };
  }, [project]);
  return <span className="print" ref={frame} aria-hidden="true" />;
}
