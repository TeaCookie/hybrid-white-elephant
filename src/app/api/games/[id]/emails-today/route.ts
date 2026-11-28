import { emailsSentToday } from "@/server/members";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = hostRoute<{ id: string }>("games/[id]/emails-today", (deps, hostId, _request, { id }) =>
  emailsSentToday(deps, hostId, id),
);
