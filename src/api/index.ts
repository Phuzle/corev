import { accounts } from "./accounts";
import { ci } from "../ci/api";
import { agents } from "./agents";
import { connectors } from "./connectors";
import { descriptions } from "./descriptions";
import { governance } from "./governance";
import { hosts } from "./hosts";
import { prs } from "./prs";
import { integrations } from "./integrations";
import { repos } from "./repos";
import { reviews } from "./reviews";
import { skillPublish } from "./skill-publish";
import { skillSources } from "./skill-sources";
import { skills } from "./skills";
import { system } from "./system";
import { triggers } from "./triggers";
import { enterprise } from "../edition-ext";
import { INTEGRATION_AREAS } from "../integrations/areas";
import type { ApiArea } from "./types";

export const AREAS: ApiArea[] = [reviews, agents, skills, skillSources, skillPublish, connectors, repos, governance, integrations, system, triggers, hosts, accounts, prs, descriptions, ci, ...INTEGRATION_AREAS];

/** AREAS plus, in Enterprise, its own areas (src/enterprise/ext.ts). */
export const apiAreas = (): ApiArea[] => [...AREAS, ...(enterprise()?.areas ?? [])];
