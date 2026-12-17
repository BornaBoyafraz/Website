# Borna Afraz Portfolio

Live site: https://bornaba.com

## Overview

The portfolio of Seyedborna Boyafraz (Borna Afraz), seen from a window in
Toronto. The page opens on a real photograph of the skyline, and every project
is a sign on one of its buildings. Pick a sign to walk up to that building and
read about the project, or scroll: the window opens, you climb out over the
roofs, and the day runs from early morning to late night as you go.

## How the page works

- **Window.** The first and last screens are inside the room. Scrolling opens
  the window, and the last screen closes it again for the contact details.
- **City.** One photograph, cut into three planes at different distances and
  drawn by a single WebGL2 shader. The shader moves the planes with true
  perspective, relights the photo for the time of day, and switches the
  buildings' own windows on one by one after dark.
- **Boards.** About, Skills and Latest work are billboards fixed to rooftops.
- **Signs.** Sign colour shows the kind of project: Project, Pitch, Fun, or
  Researches/Articles. The filters turn the other buildings' lights off.
- **Links.** Each project has its own address, such as `/#project-safewalk`.
- **Fallbacks.** Without WebGL2 the still photo is shown behind the same
  content, every project is also in a plain list, and camera movement is
  removed under `prefers-reduced-motion`.

## Tech stack

- Next.js 14 (App Router), React 18, TypeScript
- WebGL2, with no 3D or animation library
- Plain CSS in `app/globals.css`
- Bungee and Overpass, through `next/font`
- Vercel

## Project structure

- `app/`: page, layout, fonts and global styles.
- `components/city/`
  - `City.tsx`: the page content and the animation loop.
  - `shots.ts`: where the camera is, and what time it is, at each scroll
    position.
  - `renderer.ts`: the shader.
  - `signs.ts`: paints the project signs and the name in the sky.
  - `Room.tsx`, `ProjectPanel.tsx`: the window, and the project details.
- `lib/city.ts`: building outlines, sign positions, camera maths and the
  colours of the day.
- `lib/cityProjects.ts`: merges GitHub repositories with
  `lib/manualProjects.ts` and gives each project a building.
- `lib/github.ts`, `lib/projectCategory.ts`: GitHub fetching and categories.
- `public/city/`: the photo planes and light maps.

## Adding a project

New public repositories appear by themselves and take the next free building.
To choose the building, add the project to `HOME_SLOT` in
`lib/cityProjects.ts`; to set its category, use `lib/projectCategory.ts`.

## Environment variables

None are required. `GITHUB_TOKEN` is optional and raises the GitHub API limit
from 60 to 5,000 requests an hour. Repositories are cached for an hour, and the
projects in `lib/manualProjects.ts` still show if GitHub is unreachable.

## Local development

```bash
npm install
npm run dev
```

## Credits

Photograph of Toronto by Zia Syed on
[Unsplash](https://unsplash.com/photos/gOq27RHoL3s), published under CC0 on
Wikimedia Commons. The bank logos were removed and the sky was extended.

## License

This project is proprietary and all rights are reserved. No copying, reuse,
redistribution, or modification is permitted without written permission.
