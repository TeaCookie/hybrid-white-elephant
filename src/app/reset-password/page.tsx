import { ResetPasswordFlow } from "./reset-password-flow";

// The token rides in the query, so keep it out of the referrer of anything the page links to.
export const metadata = { title: "Reset your password · Hybrid White Elephant", referrer: "no-referrer" as const };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <ResetPasswordFlow token={token ?? ""} />;
}
