# Borna Afraz Portfolio

Live site: https://bornaba.com

## Overview

The portfolio of Seyedborna Boyafraz (Borna Afraz). The page opens at a desk in
Toronto: a MacBook with the portfolio on it, a coffee that steams, and the real
downtown outside the window. Click the window, or scroll, and you fly out over
King Street, past the billboards and the neon project signs, and back to the
desk at the end.

It is the visitor's own time of day out there, and their own weather: 3 am and
raining in Beijing means a wet night on the page. Everything is 3D and drawn
live in the browser. The buildings are the City of Toronto's own 3D model of
downtown.

## How the page works

- **MacBook.** Its desktop picture is the portfolio's previous design. The five
  folders in its dock open the same content as the rest of the page, for anyone
  who would rather not go outside.
- **Desk.** A watch shows the visitor's own time. The lamp and the mug can be
  clicked.
- **Window.** Clicking the window glides out in front of the tower, with the
  whole city in view.
- **Home.** The apartment is on the 31st floor of a tower on Adelaide Street.
  Everywhere but at the desk there is a Home button: the camera flies round to
  face the tower, in through the open window, and sits down again.
- **Menu.** The links in the bar fly straight to their place over the roofs,
  setting off slowly and slowing to a stop.
- **Scrolling.** The camera rests at each board and each sign. Let go between
  two of them and it flies on to the next.
- **Time.** The sun and moon stand where they stand for the visitor, and light
  the streets and the desk from there. Trees follow the visitor's season.
- **Weather.** `/api/weather` asks [Open-Meteo](https://open-meteo.com/) for
  the weather at the visitor's place, which comes from Vercel's location headers
  if they agree with the visitor's clock, and otherwise from the main city of
  their time zone. Only a place rounded to about 10 km is sent, and nothing is
  stored.
- **City.** Cars, streetcars and people follow the streets and stop at the
  lights. Fewer are out late at night, umbrellas open in the rain, and coats go
  on in the cold.
- **Boards.** About, Skills and Latest work stand on rooftops and on a wall at
  King and Spadina. Their text is ordinary HTML, bent to fit the picture, so it
  can be selected, searched and read aloud.
- **Signs.** Every project has a neon sign on King Street. Its colour shows the
  kind of project: Project, Pitch, Fun, or Researches/Articles. A filter
  switches the other signs off and goes to the first one that stays lit.
- **Links.** Each project has its own address, such as `/#project-safewalk`.
- **Fallbacks.** Without WebGL2 or JavaScript, the same content is an ordinary
  page in front of a still picture. With `prefers-reduced-motion` the camera
  moves straight from stop to stop. On slow machines the picture drops
  resolution to stay smooth.

## Tech stack

- Next.js 14 (App Router), React 18, TypeScript
- three.js, loaded after the page itself
- Plain CSS in `app/globals.css`
- Bungee and Overpass, through `next/font`
- Blender, run from Python, to model the desk and bake its light
- Vercel

## Project structure

- `app/`: page, layout, fonts and global styles.
- `components/scene/`
  - `Portfolio.tsx`: the page content and its state.
  - `Laptop.tsx`, `copy.tsx`, `ProjectPanel.tsx`: the MacBook's desktop, the
    shared texts, and the project details.
  - `run.ts`: the animation loop, scrolling, clicking and placing the text.
  - `tour.ts`: where the camera is, and what time it is, at each scroll
    position.
  - `stage.ts`: draws one frame from the desk and the city.
  - `flight.ts`: flights between places, and the way home through the window.
  - `sky/`: the visitor's time and weather (`now.ts`), the light that follows
    from them, the atmosphere and the clouds.
  - `desk.ts`, `coffee.ts`: the room, the light in it, the coffee and steam.
  - `boards.ts`: billboards and neon signs.
  - `film.ts`: focus, contact shadows, drops on the glass, glow and tone curve.
  - `print.ts`: prints the page's own boards on the billboards.
  - `city/`: air, building facades and roofs, the apartment tower, ground,
    rain and snow, and everything that moves.
- `lib/cityProjects.ts`: merges GitHub repositories with
  `lib/manualProjects.ts`.
- `lib/signSites.ts`: places on King Street where a sign can hang (generated).
- `lib/zones.ts`: where each time zone's main city lies (generated).
- `lib/github.ts`, `lib/projectCategory.ts`: GitHub fetching and categories.
- `public/scene/`: the packed models, light maps and textures (generated).
- `3d/tools/`: the scripts that make them.

## Trying other times and weather

Add these to the address, alone or together:

- `?at=15:30`, or a full date such as `?at=2026-07-01T20:15`
- `?sky=clear`, `partly`, `cloudy`, `fog`, `drizzle`, `rain`, `storm`, `snow`
  or `frost`
- `?tz=Asia/Shanghai` for the time and weather of another time zone

For example: `http://localhost:3000/?at=21:00&sky=rain`

## Adding a project

New public repositories appear by themselves and take the next sign along King
Street. To set the category, use `lib/projectCategory.ts`.

## Changing the 3D models

This is only needed to change the desk or the city itself. The source files are
about 3 GB, so they are not in the repository; they go in
`3d/downloads.nosync/`. The scripts run with Blender as a Python module
(`bpy` 5.0.1), installed in `3d/blender.nosync/`. Each script explains itself at
the top.

- Desk: `room.py preview` for a quick look, then `room_bake.py` to bake the
  light and write `public/scene/desk/`.
- City: `massing.py`, `export_city.py`, `export_web.py`, `life.py`, then
  `signs.py`.
- Clouds and time zones: `sky.py`.
- Textures and props: `fetch_assets.py`.

`public/scene/laptop-site.webp` is a picture of the first screen of the
previous design, used as the MacBook's desktop.

After changing the opening view, take the `public/scene/still-*.webp` pictures
again (day, dusk and night, wide and tall): they are shown while the city loads.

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

- City model: City of Toronto 3D Massing. Contains information licensed under
  the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-license/).
- Textures, plant and lamp: [Poly Haven](https://polyhaven.com), CC0.
- Weather: [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0.
- Sky: after S. Hillaire, "A Scalable and Production Ready Sky and Atmosphere
  Rendering Technique" (2020).

## License

This project is proprietary and all rights are reserved. No copying, reuse,
redistribution, or modification is permitted without written permission.
