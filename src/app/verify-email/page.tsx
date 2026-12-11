import { VerifyEmail } from "./verify-email";

export const metadata = { title: "Verify your email · Hybrid White Elephant", referrer: "no-referrer" as const };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <VerifyEmail token={token ?? ""} />;
}
