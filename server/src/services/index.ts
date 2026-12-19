import type { Db } from '../db/index.ts';
import DecisionModule from '../JobModules/decision.ts';
import SimilarImagesModule from '../JobModules/similarImages.ts';
import LlmModule from '../JobModules/llm.ts';
import JsonImportModule from '../JobModules/jsonImport.ts';
import LibraryScanModule from '../JobModules/libraryScan.ts';
import { JobManager } from './jobManager.ts';
import { createLlmClient, type FetchFn, type LlmClient } from './llmClient.ts';
import { PreviewService } from './previewService.ts';
import { ImagePreviews } from './previews/image.ts';
import { VideoPreviews } from './previews/video.ts';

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
  { fetch: fetchFn, ffmpegPath }: { fetch?: FetchFn; ffmpegPath?: string | null } = {},
): AppServices {
  const llmClient = createLlmClient(fetchFn);
  const previewService = new PreviewService(previewsDb, {
    generators: [new ImagePreviews(), new VideoPreviews(ffmpegPath)],
  });
  const jobManager = new JobManager(db);
  jobManager.registerModule(new LibraryScanModule());
  jobManager.registerModule(new JsonImportModule());
  jobManager.registerModule(new LlmModule({ llmClient }));
  jobManager.registerModule(new DecisionModule({ llmClient }));
  jobManager.registerModule(new SimilarImagesModule({ previewService }));
  return { jobManager, previewService, llmClient };
}
