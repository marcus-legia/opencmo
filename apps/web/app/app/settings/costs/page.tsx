import { notFound } from "next/navigation";

import { PageHeader, Screen } from "@/components/screens/parts";
import { Panel, TableWrap } from "@/components/ui";
import { providerRows, STATE_LABEL } from "@/lib/ops/providers";
import { cmoSwitches } from "@/lib/ops/switches";
import { createServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * What Ferreto pays its providers (docs/plans/cmo/2026-11-02-provider-spend-ledger-plan.md), for the owner only. The
 * report is read under the owner's own session: `provider_spend_report` refuses anyone not in `app_owners`, so this
 * page needs no service role and shows nothing to anyone else. It also lists the CMO's live switches (env only, never a
 * secret value), so an unset key shows here instead of silently doing nothing, and checks each provider's key live
 * (`lib/ops/providers.ts`), so a refused key shows too.
 */
type Row = { provider?: string; kind?: string; email?: string; micro_usd: number; calls?: number };
type Report = {
  since: string;
  total_micro_usd: number;
  unpriced_calls: number;
  by_provider: Row[];
  by_kind: Row[];
  top_founders: Row[];
  approved_cards: number;
  micro_usd_per_approved: number | null;
};

const usd = (micro: number | null | undefined) => (micro == null ? "—" : `$${(micro / 1e6).toFixed(micro < 10_000 ? 4 : 2)}`);

function Table({ label, head, rows }: { label: string; head: string; rows: { name: string; micro_usd: number; calls?: number }[] }) {
  if (!rows.length) return <p className="px-[18px] py-4 text-muted-foreground">Nothing recorded yet.</p>;
  return (
    <TableWrap label={label}>
      <table className="w-full border-collapse text-[13px] [&_th]:text-left [&_th]:align-bottom [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:text-subtle [&_td]:border-t [&_td]:align-top [&_tr[data-stuck]_td]:bg-destructive-wash [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 min-w-0 [&_:is(th,td)]:px-4 [&_:is(th,td)]:py-3">
        <thead>
          <tr>
            <th>{head}</th>
            <th>Cost</th>
            {rows.some((row) => row.calls !== undefined) ? <th>Calls</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td>{row.name}</td>
              <td className="font-mono tabular-nums">{usd(row.micro_usd)}</td>
              {row.calls !== undefined ? <td className="font-mono tabular-nums">{row.calls}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export default async function CostsPage() {
  const supabase = await createServerClient();
  const { data, error } = await supabase.rpc("provider_spend_report", { p_days: 7 });
  if (error || !data) notFound();
  const report = data as Report;
  // After the owner check above: the live calls run only for the owner's page.
  const providers = await providerRows();
  return (
    <Screen label="Costs">
      <PageHeader
        eyebrow="Owner"
        title={`${usd(report.total_micro_usd)} in the last 7 days.`}
        sub={`${usd(report.micro_usd_per_approved)} per approved card (${report.approved_cards} approved).${report.unpriced_calls ? ` ${report.unpriced_calls} calls have no price yet.` : ""}`}
      />
      <Panel id="costs-provider-keys" title="Provider keys">
        <TableWrap label="Provider keys">
          <table className="w-full border-collapse text-[13px] [&_th]:text-left [&_th]:align-bottom [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:text-subtle [&_td]:border-t [&_td]:align-top [&_tr[data-stuck]_td]:bg-destructive-wash [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 min-w-0 [&_:is(th,td)]:px-4 [&_:is(th,td)]:py-3">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Key</th>
                <th>What it means</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((row) => (
                <tr key={row.id} data-provider={row.id} data-state={row.state}>
                  <td>{row.label}</td>
                  <td>{STATE_LABEL[row.state]}</td>
                  <td className="text-muted-foreground">{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
      <Panel id="costs-switches" title="Live switches">
        <TableWrap label="Live switches">
          <table className="w-full border-collapse text-[13px] [&_th]:text-left [&_th]:align-bottom [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:text-subtle [&_td]:border-t [&_td]:align-top [&_tr[data-stuck]_td]:bg-destructive-wash [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 min-w-0 [&_:is(th,td)]:px-4 [&_:is(th,td)]:py-3">
            <thead>
              <tr>
                <th>Switch</th>
                <th>State</th>
                <th>What it needs</th>
              </tr>
            </thead>
            <tbody>
              {cmoSwitches().map((s) => (
                <tr key={s.id} data-switch={s.id} data-on={s.on ? "1" : "0"}>
                  <td>{s.label}</td>
                  <td>{s.on ? "On" : "Off"}</td>
                  <td className="text-muted-foreground">{s.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
      <Panel id="costs-providers" title="By provider">
        <Table label="By provider" head="Provider" rows={report.by_provider.map((row) => ({ name: row.provider ?? "?", micro_usd: row.micro_usd, calls: row.calls }))} />
      </Panel>
      <Panel id="costs-kinds" title="By kind of work">
        <Table label="By kind of work" head="Work" rows={report.by_kind.map((row) => ({ name: row.kind ?? "?", micro_usd: row.micro_usd, calls: row.calls }))} />
      </Panel>
      <Panel id="costs-founders" title="Top founders">
        <Table label="Top founders" head="Founder" rows={report.top_founders.map((row) => ({ name: row.email ?? "?", micro_usd: row.micro_usd }))} />
      </Panel>
    </Screen>
  );
}
