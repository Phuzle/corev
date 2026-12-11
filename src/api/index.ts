import { agents } from "./agents";
import { connectors } from "./connectors";
import { governance } from "./governance";
import { integrations } from "./integrations";
import { repos } from "./repos";
import { reviews } from "./reviews";
import { skills } from "./skills";
import { system } from "./system";
import { triggers } from "./triggers";
import type { ApiArea } from "./types";

export const AREAS: ApiArea[] = [reviews, agents, skills, connectors, repos, governance, integrations, system, triggers];
