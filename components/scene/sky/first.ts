/**
 * Runs before the first paint: chooses the layout, so it does not jump when the
 * page wakes up, and the still picture for the visitor's time of day. The exact
 * light follows once the city has loaded.
 */
export const FIRST = `(function (d) {
  if (window.WebGL2RenderingContext && window.DecompressionStream) d.add("live");
  var at = (new URLSearchParams(location.search).get("at") || "").match(/(\\d{1,2}):(\\d{2})/), now = new Date();
  var h = at ? +at[1] + at[2] / 60 : now.getHours() + now.getMinutes() / 60;
  // how far the season pushes sunrise and sunset: summer where July is the warmer month
  var jan = new Date(now.getFullYear(), 0, 1).getTimezoneOffset(), jul = new Date(now.getFullYear(), 6, 1).getTimezoneOffset();
  var south = jan < jul, long = Math.cos(((now.getMonth() + now.getDate() / 30 - 5.7) / 12) * 6.283) * (south ? -1 : 1);
  var shift = jan === jul ? 0 : long > 0 ? 1 : 0, up = 6.4 - 1.2 * long + shift, down = 18.1 + 1.3 * long + shift;
  if (h < up - 0.6 || h > down + 0.6) d.add("at-night"); else if (h < up + 0.5 || h > down - 0.6) d.add("at-dusk");
})(document.documentElement.classList)`;
