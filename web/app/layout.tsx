import "@fontsource/barlow/400.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/700.css";
import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "LotBuddy", description: "Find, hold and pay for parking by number plate." };
// Every page shows live data, so nothing is prerendered.
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
