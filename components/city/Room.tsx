import type { ReactNode, Ref } from "react";

/**
 * The room you are standing in: painted wall, a wide window that swings outward, a yellow blind that is down while the photo loads, and a sill.
 * City.tsx drives it through CSS variables.
 */
export default function Room({
  innerRef,
  children,
}: {
  innerRef: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className="room" ref={innerRef}>
      <div className="room-wall" aria-hidden="true" />
      <div className="room-opening" aria-hidden="true">
        <div className="room-swing">
          <div className="room-sash">
            <i />
          </div>
        </div>
        <div className="room-blind" />
        <div className="room-frame" />
      </div>
      <div className="room-ledge" aria-hidden="true" />
      <div className="room-below">{children}</div>
    </div>
  );
}
