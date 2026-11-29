import type { Metadata } from "next";

import { PlanView } from "@/components/today/PlanView";
import { requireUiV2 } from "@/lib/screens/flag";

export const metadata: Metadata = { title: "Post plan" };

export default function PlanPage() {
  requireUiV2();
  return <PlanView />;
}
