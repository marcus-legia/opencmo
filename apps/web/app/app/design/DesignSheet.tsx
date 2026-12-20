"use client";

import { useState } from "react";

import {
  Button,
  Chip,
  EmptyState,
  Field,
  Kpi,
  KpiStrip,
  MonoLabel,
  Panel,
  SampleTag,
  Segmented,
  SelectField,
  Sparkline,
  Tabs,
  TextareaField,
  Toggle,
} from "@/components/ui";

/** The `.k` palette the shadcn colours map onto (app/globals.css `@theme inline`). */
const COLOURS: [string, string, string][] = [
  ["background", "--bg", "ground"],
  ["card", "--panel", "panels, cards"],
  ["muted", "--raised", "wash, idle"],
  ["accent", "--hover", "hover"],
  ["foreground", "--text", "text"],
  ["muted-foreground", "--muted", "secondary text"],
  ["subtle", "--subtle", "labels, meta"],
  ["border", "--line", "rules"],
  ["input", "--line-2", "field borders"],
  ["primary", "--accent", "buttons, links, marks"],
  ["primary-wash", "--accent-wash", "selected, waiting on you"],
  ["success", "--ok", "posted, connected"],
  ["warning", "--warn", "waiting, allowance"],
  ["destructive", "--bad", "stuck, delete"],
];

export function DesignSheet() {
  const [tab, setTab] = useState<"business" | "brand" | "voice">("business");
  const [range, setRange] = useState<"7" | "30" | "90">("7");
  const [on, setOn] = useState(true);

  return (
    <div className="flex flex-col gap-9 px-[clamp(16px,3vw,40px)] pt-7 pb-12" data-testid="v2-design">
      <header className="flex max-w-[900px] flex-col gap-2.5">
        <MonoLabel muted mark>The app&apos;s tokens</MonoLabel>
        <h1 className="text-[22px] leading-normal font-semibold tracking-[-0.4px]">Warm paper, ink and one indigo accent.</h1>
        <p className="text-base text-muted-foreground">
          shadcn/ui components on the `.k` palette, light and dark. Flat surfaces, thin rules, 10 px corners. The accent
          passes 4.5:1 as text and on filled buttons.
        </p>
      </header>

      <section aria-label="Colours" className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
        {COLOURS.map(([name, token, note]) => (
          <div key={name} className="flex flex-col gap-1.5 [&_b]:font-semibold">
            <span className="h-[72px] border" style={{ background: `var(${token})` }} />
            <b>{name}</b>
            <span className="font-mono text-[12px] text-subtle">{`${token} · ${note}`}</span>
          </div>
        ))}
      </section>

      <section aria-label="Type" className="flex flex-col gap-3.5">
        <MonoLabel muted>Type · Geist + Geist Mono</MonoLabel>
        <span className="text-[22px] font-semibold tracking-[-0.4px]">Page title 22 / 600</span>
        <span className="text-[20px] font-semibold tracking-[-0.01em]">Figure 20 / 600</span>
        <span className="text-[15px] font-semibold">Card title 15 / 600</span>
        <span className="text-sm">Body 14 / 400, line height 1.45. Copy describes software: drafts you approve and publish.</span>
        <MonoLabel>Label 12.5, sentence case</MonoLabel>
        <span className="font-mono text-[12.5px] text-subtle">12 · 3.4k · 64% · numbers in mono</span>
      </section>

      <section aria-label="Buttons" className="flex flex-col gap-3">
        <MonoLabel muted>Buttons</MonoLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="quiet">Quiet</Button>
          <Button variant="danger">Pause Ferreto</Button>
          <Button variant="on-dark">On dark</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" compact>Approve</Button>
          <Button variant="secondary" compact>Edit</Button>
          <Button variant="quiet" compact>Skip with reason</Button>
          <Button variant="primary" disabled title="Arrives with Studio cards">Disabled</Button>
        </div>
      </section>

      <section aria-label="Chips" className="flex flex-col gap-3">
        <MonoLabel muted>Chips</MonoLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="running">Running</Chip>
          <Chip tone="waiting">Waiting on you</Chip>
          <Chip tone="stuck">Stuck</Chip>
          <Chip tone="posted">Posted</Chip>
          <Chip tone="scheduled">Scheduled</Chip>
          <Chip tone="idle">Idle</Chip>
          <SampleTag />
        </div>
      </section>

      <section aria-label="Tabs and segmented" className="flex flex-col gap-3">
        <MonoLabel muted>Tabs · Segmented</MonoLabel>
        <Tabs
          label="Library"
          idBase="design-tabs"
          value={tab}
          onChange={setTab}
          items={[
            { id: "business", label: "Business" },
            { id: "brand", label: "Brand Kit" },
            { id: "voice", label: "Voice" },
          ]}
        />
        <div id="design-tabs-panel" role="tabpanel" aria-labelledby={`design-tabs-${tab}`} className="text-[12.5px] text-subtle">
          Selected: {tab}
        </div>
        <Segmented
          label="Range"
          value={range}
          onChange={setRange}
          items={[
            { id: "7", label: "7 days" },
            { id: "30", label: "30 days" },
            { id: "90", label: "90 days" },
          ]}
        />
      </section>

      <KpiStrip label="KPIs">
        <Kpi label="Week goal" value="Launch the editor" text progress={64} />
        <Kpi label="Deliverables done" value="9 / 14" />
        <Kpi label="Impressions" value="14.2k" delta={{ label: "+18%", direction: "up" }} />
        <Kpi label="Clicks" value="212" delta={{ label: "−4%", direction: "down" }} />
        <Kpi label="Followers" value={null} delta={{ label: "not reported", direction: "flat" }} />
      </KpiStrip>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] items-start gap-6">
        <Panel id="design-panel" title="Results · last 7 days" sample link={{ href: "/app/analytics", label: "Analytics" }}>
          <div className="flex items-center gap-4 px-[18px] py-4">
            <Sparkline label="Rising" values={[30, 45, 40, 60, 100, 70, 85]} />
            <Sparkline label="Spiky" tone="brand" values={[15, 100, 35, 20, 80, 30, 25]} />
            <Sparkline label="Flat" tone="flat" values={[40, 50, 45, 40, 55, 50, 45]} />
          </div>
          <div className="flex flex-wrap items-center gap-2.5 border-t px-4 py-2.5 text-[13px]">
            <span className="inline-block size-1.5 flex-none rounded-full bg-success" aria-hidden="true" />
            <span><b>Brain used this:</b> 3 lessons for next week.</span>
          </div>
        </Panel>

        <section aria-label="Fields" className="flex flex-col gap-3">
          <Field label="Input" defaultValue="ferreto.io" />
          <Field label="With an error" defaultValue="not a url" error="Enter a website, like ferreto.io." />
          <SelectField label="Time zone" defaultValue="Asia/Ho_Chi_Minh">
            <option>Asia/Ho_Chi_Minh</option>
            <option>Europe/London</option>
          </SelectField>
          <TextareaField label="Textarea" hint="Shown to the Writer before every draft." defaultValue="No question openers." />
          <Toggle checked={on} onChange={setOn}>Morning email</Toggle>
          <Toggle checked={false} onChange={() => undefined} disabled title="Arrives with the off switch">Disabled toggle</Toggle>
        </section>
      </div>

      <EmptyState title="Nothing waits on you.">Your team keeps working. The next card lands here and in the morning email.</EmptyState>
    </div>
  );
}
