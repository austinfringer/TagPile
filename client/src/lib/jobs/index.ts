// Registers the built-in job-type definitions. Import this module for its side effects
// anywhere the job registry is consumed (the Jobs pages / app shell).
import './libraryScan';
import './jsonImport';
import './llm';
import './decision';
import './similarImages';

export * from './registry';
export * from './present';
