import { rotateLink } from "@/server/members";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string; memberId: string }>(
  "games/[id]/members/[memberId]/rotate-link",
  (deps, hostId, _request, { id, memberId }) => rotateLink(deps, hostId, id, memberId),
);
