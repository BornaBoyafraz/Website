import type { Metadata, Viewport } from "next";
import { FIRST } from "@/components/scene/sky/first";
import { signFont, textFont } from "./fonts";
import "./globals.css";
import "./project.css";

const SITE_URL = "https://bornaba.com";
const SITE_TITLE = "Borna B. Afraz — Software Developer";
const SITE_DESCRIPTION =
  "Python Developer specializing in Machine Learning, Game Development, and Algorithms. Building practical software with a VibeCoding approach.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    // (made from pictures/icon.png, which is a megabyte and a half)
    icon: [
      { url: "/pictures/icon-48.png", type: "image/png", sizes: "48x48" },
      { url: "/pictures/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/pictures/icon-180.png", type: "image/png", sizes: "180x180" }],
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
        <script dangerouslySetInnerHTML={{ __html: FIRST }} />
        {children}
      </body>
    </html>
  );
}
