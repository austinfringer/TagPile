import type { Db } from '../db/index.ts';
import AutoTagModule from '../JobModules/autoTag.ts';
import JsonImportModule from '../JobModules/jsonImport.ts';
import LibraryScanModule from '../JobModules/libraryScan.ts';
import { JobManager } from './jobManager.ts';
import { createLlmClient, type FetchFn, type LlmClient } from './llmClient.ts';
import { PreviewService } from './previewService.ts';

export interface AppServices {
  jobManager: JobManager;
  previewService: PreviewService;
  llmClient: LlmClient;
}

/** `previewsDb` is the preview cache's own database, kept separate from the core db so
 *  disposable thumbnail bytes never bloat or lock the main file. */
export function createServices(
  db: Db,
  previewsDb: Db,
  { fetch: fetchFn }: { fetch?: FetchFn } = {},
): AppServices {
  const llmClient = createLlmClient(fetchFn);
  const jobManager = new JobManager(db);
  jobManager.registerModule(new LibraryScanModule());
  jobManager.registerModule(new JsonImportModule());
  jobManager.registerModule(new AutoTagModule({ llmClient }));
  return { jobManager, previewService: new PreviewService(previewsDb), llmClient };
}
