import { ci } from "../ci/api";
import { agents } from "./agents";
import { connectors } from "./connectors";
import { governance } from "./governance";
import { hosts } from "./hosts";
import { prs } from "./prs";
import { integrations } from "./integrations";
import { repos } from "./repos";
import { reviews } from "./reviews";
import { skills } from "./skills";
import { system } from "./system";
import { triggers } from "./triggers";
import { signInAlerts } from "../enterprise/signin/alerts-area";
import { INTEGRATION_AREAS } from "../integrations/areas";
import type { ApiArea } from "./types";

export const AREAS: ApiArea[] = [reviews, agents, skills, connectors, repos, governance, integrations, system, triggers, hosts, prs, ci, signInAlerts, ...INTEGRATION_AREAS];
