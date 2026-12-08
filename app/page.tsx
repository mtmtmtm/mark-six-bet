import { Dashboard } from "@/components/dashboard/dashboard";
import { parseBudget } from "@/lib/dashboard/format";
import { loadPublicDesk } from "@/lib/dashboard/load-public";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ budget?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = params.budget;
  const budget = parseBudget(typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] : null);
  const desk = await loadPublicDesk();
  return <Dashboard initialBudget={budget} desk={desk} />;
}
