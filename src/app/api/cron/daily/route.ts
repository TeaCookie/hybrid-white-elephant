import { runDailyJob } from "@/server/daily";
import { route } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = route("cron/daily", runDailyJob);
