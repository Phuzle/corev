import { enterprise } from "../edition-ext";
import type { ControlStore } from "../store/control";
import type { Actor } from "./rbac";

// Main-process side of mapping people on a git host (or Slack) to org members: their
// sign-in identities (provider + login) in control.db. A tenant worker asks for its
// org's list ("members.hosts") before deciding on comment commands. Personal has no
// members: the list is empty. Enterprise: src/enterprise/host-members.ts.

export interface HostMember {
  /** The identity's provider, without any instance suffix ("github", "gitlab", "slack"). */
  provider: string;
  login: string;
  who: Actor;
}

export async function hostMembers(control: ControlStore, tenant: string): Promise<HostMember[]> {
  return (await enterprise()?.hostMembers(control, tenant)) ?? [];
}
