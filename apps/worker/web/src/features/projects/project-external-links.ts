import { buildExternalLinksSummaryInWorker } from "../../lib/checkerWorkerClient";
import type {
  ExternalLinkHighestRisk,
  ProjectExternalLinksInput,
  ProjectExternalLinksSummary,
} from "../../lib/checkerWorkerProtocol";

export type { ExternalLinkHighestRisk, ProjectExternalLinksInput, ProjectExternalLinksSummary };

export interface BuildExternalLinksAsyncOptions {
  signal?: AbortSignal;
}

export function buildProjectExternalLinksSummaryAsync(
  input: ProjectExternalLinksInput,
  options?: BuildExternalLinksAsyncOptions,
): Promise<ProjectExternalLinksSummary> {
  return buildExternalLinksSummaryInWorker(input, options?.signal);
}
