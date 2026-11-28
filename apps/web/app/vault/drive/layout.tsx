import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Choose Drive files for your vault",
  alternates: { canonical: "/vault/drive/" },
  robots: { index: false, follow: false },
};

export default function VaultDriveLayout({ children }: { children: React.ReactNode }) {
  return children;
}
