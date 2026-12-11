import type { SavedSelection } from '../api';

export interface JobDraft {
  jobType: string;
  libraryId: number;
  options: Record<string, unknown>;
  selection: SavedSelection | null;
}
