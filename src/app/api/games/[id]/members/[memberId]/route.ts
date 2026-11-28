import { renameMember } from "@/server/members";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const PATCH = hostRoute<{ id: string; memberId: string }>(
  "games/[id]/members/[memberId]",
  (deps, hostId, request, { id, memberId }) => renameMember(deps, hostId, id, memberId, request),
);
