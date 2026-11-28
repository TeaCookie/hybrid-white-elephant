import { requestSignInCode } from "@/server/members";
import { route } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = route("signin/request-code", requestSignInCode);
