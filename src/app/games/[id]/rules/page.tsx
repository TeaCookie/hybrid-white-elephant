import type { Metadata } from "next";
import { RulesClient } from "./rules-client";

export const metadata: Metadata = {
  title: "Game rules · Hybrid White Elephant",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function RulesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RulesClient gameId={id} />;
}
