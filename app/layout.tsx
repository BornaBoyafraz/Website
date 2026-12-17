import type { Metadata, Viewport } from "next";
import { signFont, textFont } from "./fonts";
import "./globals.css";

const SITE_URL = "https://bornaba.com";
const SITE_TITLE = "Borna B. Afraz — Software Developer";
const SITE_DESCRIPTION =
  "Python Developer specializing in Machine Learning, Game Development, and Algorithms. Building practical software with a VibeCoding approach.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    icon: [{ url: "/pictures/icon.png", type: "image/png" }],
    shortcut: [{ url: "/pictures/icon.png", type: "image/png" }],
    apple: [{ url: "/pictures/icon.png", type: "image/png" }],
  },
  openGraph: {
    title: "Borna Afraz",
    description:
      "Developer portfolio showcasing AI tools, Python projects, and game development.",
    url: "https://bornaba.com",
    siteName: "Borna Afraz",
    images: [
      {
        url: "https://bornaba.com/og.png",
        width: 1200,
        height: 630,
        alt: "Borna Afraz Portfolio",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Borna Afraz",
    description:
      "Developer portfolio showcasing AI tools, Python projects, and game development.",
    images: ["https://bornaba.com/og.png"],
  },
};

/** Without JavaScript the page is the still photo with everything stacked on it. */
const NO_SCRIPT = `
  .room { position: absolute; height: 100vh; }
  .room-blind { display: none; }
  .scene, .contact { height: auto; margin: 0; padding: 40px 5vw; }
  .scene-home { height: 100vh; }
  .board { margin: auto; }
  .contact { background: var(--ink); }
  .contact-text { height: auto; margin: 0; }
  .scene-projects { display: none; }
`;

export const viewport: Viewport = { themeColor: "#12141f" };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${signFont.variable} ${textFont.variable}`}
      suppressHydrationWarning
    >
      <body>
        {children}
        <noscript>
          <style>{NO_SCRIPT}</style>
        </noscript>
      </body>
    </html>
  );
}
