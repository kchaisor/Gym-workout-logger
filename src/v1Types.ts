/** The shapes v1 kept in browser storage and wrote to backup files. Only the importer reads them. */

type Program = {
  id: string;
  title: string;
  locked: boolean;
  updatedAt: string;
};

type Category = {
  id: string;
  programId: string;
  name: string;
  sortOrder: number;
};

type ProgramExercise = {
  id: string;
  categoryId: string;
  name: string;
  sortOrder: number;
  /** Swapped out of the program; kept so its history still has a name. */
  retired?: boolean;
};

type Session = {
  id: string;
  programId: string;
  /** Local calendar day (YYYY-MM-DD) the workout belongs to. */
  date: string;
  startedAt: string;
  endedAt?: string;
};

type SetEntry = {
  id: string;
  sessionId: string;
  programExerciseId: string;
  weight: number;
  reps: number;
  sortOrder: number;
  createdAt: string;
};

type ExerciseNote = {
  sessionId: string;
  programExerciseId: string;
  text: string;
};

export type GymState = {
  program: Program;
  categories: Category[];
  programExercises: ProgramExercise[];
  sessions: Session[];
  setEntries: SetEntry[];
  exerciseNotes: ExerciseNote[];
  /** Settings for one phone; not imported. */
  prefs: unknown;
  /** Unsaved screen state; never in backup files. */
  logDraft?: unknown;
};

export type BackupPayload = Omit<GymState, 'logDraft'> & {
  version: 1;
  exportedAt: string;
};
