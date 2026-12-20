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

- **MacBook.** The portfolio's previous design is on it, as a real page: with the
  pointer over the display the wheel scrolls it, and a click brings the MacBook
  close, to read and use it. Its links open in a new tab. The five folders in the
  dock open the same content as the rest of the page, for anyone who would rather
  not go outside; the dock slides away while the site is being read and comes
  back on the way up or with the pointer at the bottom edge. On a phone a tap
  opens the site on the whole screen. Until the page is there (and, on a slow or
  metered connection, until somebody wants it) its picture stands in.
- **Desk.** A watch shows the visitor's own time. The lamp and the mug can be
  clicked.
- **Window.** Scrolling, or clicking the window, gets you up from the chair: your
  own hand reaches over the desk, turns the lever and pushes the window open,
  and you go out in front of the tower with the whole city in view.
- **Home.** The apartment is on the 31st floor of a tower on Adelaide Street,
  furnished: a bed, a chair at the desk, an armchair, a bookcase, lamps that
  come on at night. Everywhere but at the desk there is a Home button: the
  camera comes down in front of the tower, level through the open window, lands
  on its feet (you see them), walks to the chair, pulls it out, sits down and
  has a sip of coffee. Any scroll on the way stops it.
- **Coffee.** Click the mug for a sip; each sip leaves less. When it is empty,
  clicking it takes you up from the desk with the mug, through the door at the
  back of the room into the kitchen, to pour a fresh cup from the carafe, and
  back to the desk for a sip. The kitchen is fetched after the room, only when
  the page has settled. A scroll or a link on the way does not leave the mug
  floating: the picture dips to black and comes back with you at the desk.
- **Sound.** Footsteps (oak in the room, stone in the kitchen), the window's
  lever, the window opening and shutting, the kitchen door, the chair, the
  landing, the mug, the pour and the sip each have a sound with a small room's
  echo. Outside, high up it is the wind you hear, in gusts, and the faster you
  fly the more it rushes; down in the street the traffic leads, and the cars
  and streetcars near you are heard from where they are. The window lets it in
  as it opens. All of it is made from nothing in `sounds.py`. The speaker in
  the bar turns it off. Browsers only allow sound once the visitor has clicked,
  tapped or pressed a key.
- **Menu.** The links in the bar fly straight to their place over the roofs,
  setting off slowly and slowing to a stop.
- **Scrolling.** The camera rests at each board and each sign. Let go between
  two of them and it flies on to the next.
- **Time.** The sun and moon stand where they stand for the visitor, and light
  the streets and the desk from there. Trees follow the visitor's season.
- **Weather.** The browser is asked first where the visitor is; the precise
  place stays in the page, for the sun. `/api/weather` asks
  [Open-Meteo](https://open-meteo.com/) for the weather there, rounded to about
  10 km. If the visitor says no, the place comes from Vercel's location headers
  when they agree with the visitor's clock, and otherwise from the main city of
  their time zone. Nothing is stored on the server; the browser keeps the
  rounded place for a month, so the next visit starts with the right sky.
- **City.** Cars, streetcars and people follow the streets and stop at the
  lights. Fewer are out late at night, umbrellas open in the rain, and coats go
  on in the cold.
- **Boards.** About, Skills and Latest work stand on rooftops and on a wall at
  King and Spadina. Their text is ordinary HTML, bent to fit the picture, so it
  can be selected, searched and read aloud.
- **Signs.** Every project has a neon sign on King Street. Its colour shows the
  kind of project: Project, Pitch, Fun, or Researches/Articles. A filter
  switches the other signs off and goes to the first one that stays lit.
- **Projects.** Clicking a sign (or a project anywhere else) flies down to the
  street door of its building. The doors slide open onto a gallery, where the
  project's picture hangs in its own light and its page is laid out beside it:
  what it is, why it exists, how it works. Previous and Next lead to the
  neighbours; Back to the street goes out through the doors again.
- **Contact.** The last page is the MacBook's own screen, with the contact
  details in a window and a way back to its home screen.
- **Phones.** A phone gets its own, much smaller files, and the picture is live
  as soon as the desk is there; the streets, the hands, the room behind you and
  the sounds follow quietly. Each phone is timed over a few pictures and drawn as
  sharply as it can keep up with, and rests while nothing moves.
- **Links.** Each project has its own address, such as `/#project-safewalk`.
- **Fallbacks.** Without WebGL2 or JavaScript, the same content is an ordinary
  page in front of a still picture. With `prefers-reduced-motion` the camera
  moves straight from stop to stop. On slow machines the picture drops
  resolution to stay smooth.

## Tech stack

- Next.js 14 (App Router), React 18, TypeScript
- three.js, loaded after the page itself
- Plain CSS in `app/globals.css`, and `app/project.css` for a project's page
- Bungee and Overpass, through `next/font`
- Blender, run from Python, to model the desk and bake its light
- Vercel

## Project structure

- `app/`: page, layout, fonts and global styles.
- `components/scene/`
  - `Portfolio.tsx`: the page content and its state.
  - `Laptop.tsx`, `copy.tsx`: the MacBook's desktop and the shared texts.
  - `ProjectPanel.tsx`, `ProjectExhibit.tsx`, `HungPrint.tsx`, `NextDoor.tsx`:
    a project's page, its picture, and the way to the next one. `covers.tsx`
    draws the pictures.
  - `gallery.ts`, `entrance.ts`: the room behind every project's door, and the
    doors themselves.
  - `Site.tsx`: the website on the MacBook's display.
  - `run.ts`: the animation loop, scrolling, clicking and placing the text.
  - `tour.ts`: where the camera is, and what time it is, at each scroll
    position.
  - `stage.ts`: draws one frame from the desk and the city.
  - `files.ts`, `early.ts`, `pictures.ts`, `warm.ts`: what is fetched when, and
    made ready before it is seen. `unpack.ts`, `spread.ts`: the packed models.
  - `pace.ts`: how sharp and how often a phone draws.
  - `flight.ts`: flights between places, into and out of a project's building,
    and the way home through the window. `follow.ts`: how the camera keeps up
    with the page while you scroll.
  - `hand.ts`: the visitor's hands: the left opens the window, the kitchen
    door and the carafe; the right (the left in a mirror) pulls the chair out
    and holds the mug.
  - `feet.ts`: the visitor's legs and shoes, seen when looking down.
  - `sound.ts`: the room's sounds, played as things happen; `ambience.ts`: the
    wind and the streets, mixed live from where the camera is and how it moves.
  - `sky/`: the visitor's time and weather (`now.ts`), the light that follows
    from them, the atmosphere and the clouds.
  - `desk.ts`, `coffee.ts`: the desk and the room, the light in them, the
    coffee and steam. The rest of the room comes after the desk, from
    `room.bin`.
  - `boards.ts`: billboards and neon signs.
  - `film.ts`: focus, contact shadows, drops on the glass, glow and tone curve,
    and the holes through which the MacBook's page and the note are seen.
  - `print.ts`: prints the page's own boards on the billboards.
  - `city/`: air, building facades and roofs, the apartment tower, ground,
    rain and snow, and everything that moves.
- `lib/cityProjects.ts`: merges GitHub repositories with
  `lib/manualProjects.ts`.
- `lib/projectStories.ts`: what each project's page says beyond its
  description.
- `lib/signSites.ts`, `lib/doorSites.ts`: places on King Street where a sign can
  hang, and where the street door of that building goes (generated).
- `lib/zones.ts`: where each time zone's main city lies (generated).
- `lib/github.ts`, `lib/projectCategory.ts`: GitHub fetching and categories.
- `public/scene/`: the packed models, light maps and textures (generated).
- `3d/tools/`: the scripts that make them.
- `public/editorial/`: the website on the MacBook (generated), and
  `tools/editorial.sh`, which makes it.

## Trying other times and weather

Add these to the address, alone or together:

- `?at=15:30`, or a full date such as `?at=2026-07-01T20:15`
- `?sky=clear`, `partly`, `cloudy`, `fog`, `drizzle`, `rain`, `storm`, `snow`
  or `frost`
- `?tz=Asia/Shanghai` for the time and weather of another time zone
- `?place=43.65,-79.38` for the sun and weather of a place, without asking

For example: `http://localhost:3000/?at=21:00&sky=rain`

## Adding a project

New public repositories appear by themselves and take the next sign along King
Street. To set the category, use `lib/projectCategory.ts`. To tell more about it
(why it exists, how it works, what it can do), add it to
`lib/projectStories.ts`.

## The website on the MacBook

`public/editorial/` is the Website-Editorial project, exported as plain files
(about 1 MB), so it is served from this site's own address. After changing that
project, or to refresh its list of GitHub projects, run

```bash
tools/editorial.sh            # or: tools/editorial.sh /path/to/Website-Editorial
```

It only reads that folder (next to this one, with its `node_modules` installed)
and builds a copy in a temporary place. The few things that differ from
the original are in `tools/editorial.mjs`: search engines are told to keep to
bornaba.com, and the portrait is the smaller file this site already has.

`public/scene/laptop-site.webp` is a picture of its first screen, 1360 by 831
pixels at one and a half times the size. It shows on the display until the page
itself is there, and on the contact page. Take it again
(`http://localhost:3000/editorial`) if the first screen changes.

## Changing the 3D models

This is only needed to change the desk or the city itself. The source files are
about 3 GB, so they are not in the repository; they go in
`3d/downloads.nosync/`. The scripts run with Blender as a Python module
(`bpy` 5.0.1), installed in `3d/blender.nosync/`. Each script explains itself at
the top.

- Desk and room: `fabric.py` once, for the room's textures (oak, linen, knit,
  tweed, the rug and the prints, all drawn from noise); `room.py preview` for a
  quick look (`VIEW=home` or `bed` for the room); then `room_bake.py` to bake
  the light and write `public/scene/desk/`, then `quiet.py` to take the stray
  specks out of the lamp light, smooth the kitchen door's light, and measure
  the kitchen's light where the mug is put down. The furniture is in
  `furniture.py`.
- Hand: `hand.py preview` to check its poses, then `hand.py` to write
  `public/scene/hand/`. Feet: `feet.py` writes `public/scene/feet/`. Both use
  `cloth.py` for the folds in the clothes.
- Gallery: `gallery.py preview` for a quick look, then `gallery.py bake` to write
  `public/scene/gallery/`.
- Kitchen: `house.py` (called by `room.py`); it is baked with the room, into
  its own file `public/scene/desk/house.bin`.
- Sounds: `sounds.py` writes `public/scene/sound/` (on a Mac: the loops are
  packed with its `afconvert`).
- City: `massing.py`, `export_city.py`, `export_web.py`, `life.py`, `signs.py`,
  then `doors.py`.
- Clouds and time zones: `sky.py`.
- Textures and props: `fetch_assets.py`.
- Last, after any of these: `phone.py`. It packs the models (`pack.py` says how;
  `components/scene/unpack.ts` puts them back) and writes the smaller files for
  phones, `public/scene/s/`, with their list, `components/scene/lighter.ts`. It
  needs only Python with numpy and Pillow, and a C compiler.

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
