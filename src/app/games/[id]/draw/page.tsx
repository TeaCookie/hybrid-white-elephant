import type { Metadata } from "next";
import { DrawClient } from "./draw-client";

export const metadata: Metadata = {
  title: "Run the draw · Hybrid White Elephant",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function DrawPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DrawClient gameId={id} />;
}
