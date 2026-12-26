/** Where the web app has its own Assistant: here the assistant is the Claude the user already talks to. */

import { useState } from "react";

import { Button } from "@/components/shadcn/button";

const ASKS = ["Cut the pauses", "Remove the filler words and repeated takes", "Add a title for the first 3 seconds", "Make a 9:16 version", "Export it"];

export function AssistantPanel() {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-4 text-sm text-foreground" data-testid="ask-claude">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Edit with Claude</h2>
        <p className="text-muted-foreground">Ask in your Claude chat. Its changes appear here, and Undo takes them back. You can edit by hand at the same time.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {ASKS.map((ask) => (
          <li key={ask}>
            <Button variant="outline" className="h-auto w-full justify-between whitespace-normal text-left" onClick={() => void navigator.clipboard.writeText(ask).then(() => setCopied(ask))}>
              {ask}
              <span className="font-normal text-muted-foreground">{copied === ask ? "Copied" : "Copy"}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
