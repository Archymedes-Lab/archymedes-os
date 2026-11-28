import type { Metadata } from "next";

/** The workspace itself: private to each company, so search engines stay out. */
export const metadata: Metadata = {
  title: "Workspace",
  alternates: { canonical: "/app/" },
  robots: { index: false, follow: false },
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return children;
}
