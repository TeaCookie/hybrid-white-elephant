import { cookies } from "next/headers";
import { hostForSessionToken, SESSION_COOKIE, type SignedInHost } from "./accounts";
import { describeError } from "./handlers";
import { productionDeps } from "./production";

/**
 * For server-rendered pages: the host whose session cookie came with this request, or null when nobody is signed in.
 * When the session cannot be checked (the database is unreachable, say) the answer is also null, so a page that only
 * uses this to choose where to send someone still renders.
 */
export async function signedInHost(): Promise<SignedInHost | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return await hostForSessionToken(productionDeps(), token);
  } catch (error) {
    console.error("page session: could not check the host's session", describeError(error));
    return null;
  }
}
