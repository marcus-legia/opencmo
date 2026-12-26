/**
 * The web app's `DocumentSession`, plus an ear for Claude: when the MCP server saves a version, the open tab takes it as
 * one Undo step (`rebase`), as it does for the web app's own Assistant.
 */

export * from "../../../../../apps/web/lib/editor/session";
import { DocumentSession as Session } from "../../../../../apps/web/lib/editor/session";

export class DocumentSession extends Session {
  private events: EventSource;

  constructor(...args: ConstructorParameters<typeof Session>) {
    super(...args);
    const clip = location.pathname.split("/").pop() ?? "";
    this.events = new EventSource(`/api/v1/local/events?clip_id=${clip}`);
    this.events.onmessage = async (event) => {
      const { version } = JSON.parse(event.data as string) as { version: number };
      if (version <= this.getState().version) return;
      const response = await fetch(`/api/v1/editor/project?clip_id=${clip}`).catch(() => null);
      if (!response?.ok) return;
      const project = await response.json();
      if (project.version > this.getState().version) this.rebase(project.document, project.version, project.document_hash, `claude-${project.version}`, project.manifest);
    };
  }

  dispose(): void {
    this.events.close();
    super.dispose();
  }
}
