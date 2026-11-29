import { GiftsClient } from "./gifts-client";

export const metadata = { title: "Gifts · Hybrid White Elephant", referrer: "no-referrer" as const };

export default async function GiftsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main style={{ maxWidth: "40rem", margin: "0 auto", lineHeight: 1.5 }}>
      <h1>Gifts</h1>
      <GiftsClient gameId={id} />
    </main>
  );
}
