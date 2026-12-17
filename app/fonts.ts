import { Bungee, Overpass } from "next/font/google";

/** Drawn for shop signs: every name on a building uses it. */
export const signFont = Bungee({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-sign",
});

/** Drawn from highway signs: everything meant to be read. */
export const textFont = Overpass({
  subsets: ["latin"],
  variable: "--font-text",
});
